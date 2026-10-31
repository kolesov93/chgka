import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { createLoginRequest, LOGIN_RESPONSE_TIMEOUT_MS } from './loginRequest.js';

function setup(t, kind = 'player') {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const incoming = new EventEmitter();
  const emitted = [];
  const states = [];
  const successes = [];
  const state = { pending: false, error: '' };
  const socket = {
    connected: true,
    on: (event, listener) => incoming.on(event, listener),
    off: (event, listener) => incoming.off(event, listener),
    emit: (event, payload) => emitted.push({ event, payload }),
  };
  const request = createLoginRequest({
    socket,
    kind,
    onPending: (pending) => { state.pending = pending; states.push({ ...state }); },
    onError: (error) => { state.error = error; states.push({ ...state }); },
    onSuccess: (data) => successes.push(data),
  });
  t.after(() => request.dispose());
  return { socket, incoming, request, emitted, state, states, successes };
}

test('a lost login response times out and permits one explicit retry', (t) => {
  const { request, emitted, state } = setup(t);
  assert.equal(request.submit({ participants: ['Маша'] }), true);
  assert.equal(request.submit({ participants: ['Дубликат'] }), false);
  assert.equal(state.pending, true);
  t.mock.timers.tick(LOGIN_RESPONSE_TIMEOUT_MS - 1);
  assert.equal(state.pending, true);
  t.mock.timers.tick(1);
  assert.equal(state.pending, false);
  assert.match(state.error, /Сервер не ответил/);
  assert.equal(emitted.length, 1, 'timeout never replays a potentially accepted join');
  assert.equal(request.submit({ participants: ['Маша'] }), true);
  assert.equal(state.error, '');
  assert.equal(emitted.length, 2);
});

for (const kind of ['player', 'admin']) {
  test(`${kind} disconnect releases the form and never sends an offline login`, (t) => {
    const { request, socket, incoming, state, emitted } = setup(t, kind);
    request.submit({});
    socket.connected = false;
    incoming.emit('disconnect');
    assert.equal(state.pending, false);
    assert.match(state.error, /Соединение прервано/);
    assert.equal(request.submit({}), false);
    assert.match(state.error, /Нет соединения/);
    t.mock.timers.tick(LOGIN_RESPONSE_TIMEOUT_MS);
    assert.match(state.error, /Нет соединения/, 'the old timeout has been cleared');
    socket.connected = true;
    incoming.emit('connect');
    assert.equal(emitted.length, 1, 'reconnect never repeats the request automatically');
    assert.equal(request.submit({}), true);
    assert.equal(emitted.at(-1).event, kind === 'player' ? 'join_game' : 'authenticate_admin');
  });
}

test('transport connection errors release a pending form', (t) => {
  const { request, incoming, state } = setup(t);
  request.submit({});
  incoming.emit('connect_error');
  assert.equal(state.pending, false);
  assert.match(state.error, /Соединение прервано/);
});

for (const [kind, event] of [
  ['player', 'join_pending'],
  ['player', 'join_success'],
  ['admin', 'auth_success'],
]) {
  test(`${event} clears pending state, errors and its timeout`, (t) => {
    const { request, incoming, state, states, successes } = setup(t, kind);
    request.submit({});
    const response = { token: 'test-token' };
    incoming.emit(event, response);
    assert.deepEqual(state, { pending: false, error: '' });
    assert.deepEqual(successes, [response]);
    const changeCount = states.length;
    t.mock.timers.tick(LOGIN_RESPONSE_TIMEOUT_MS);
    assert.equal(states.length, changeCount);
  });
}

test('server validation and throttling messages remain visible', (t) => {
  const { request, incoming, state } = setup(t, 'admin');
  request.submit({ password: 'wrong' });
  incoming.emit('auth_failed', { message: 'Повторите вход через 30 секунд.' });
  assert.deepEqual(state, { pending: false, error: 'Повторите вход через 30 секунд.' });
  t.mock.timers.tick(LOGIN_RESPONSE_TIMEOUT_MS);
  assert.equal(state.error, 'Повторите вход через 30 секунд.');
});

test('late successful response is still accepted after a timeout', (t) => {
  const { request, incoming, state, successes } = setup(t);
  request.submit({ participants: ['Маша'] });
  t.mock.timers.tick(LOGIN_RESPONSE_TIMEOUT_MS);
  incoming.emit('join_pending', { token: 'late-token' });
  assert.deepEqual(state, { pending: false, error: '' });
  assert.deepEqual(successes, [{ token: 'late-token' }]);
});

test('dispose removes only owned listeners and cancels pending timeout', (t) => {
  const { request, incoming, states } = setup(t);
  const foreignListener = () => {};
  incoming.on('disconnect', foreignListener);
  request.submit({});
  const changeCount = states.length;
  request.dispose();
  assert.deepEqual(incoming.eventNames(), ['disconnect']);
  assert.deepEqual(incoming.listeners('disconnect'), [foreignListener]);
  incoming.emit('join_pending', { token: 'late-token' });
  t.mock.timers.tick(LOGIN_RESPONSE_TIMEOUT_MS);
  assert.equal(states.length, changeCount);
  assert.equal(request.submit({}), false);
});
