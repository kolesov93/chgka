import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const root = fileURLToPath(new URL('../', import.meta.url));
const sampleVideo = await readFile(new URL('../../fixtures/sample_questions/06/media/clip.mp4', import.meta.url));
const servers = new Map();
let cacheDirectory;
let browser;

before(async () => {
  cacheDirectory = await mkdtemp(join(tmpdir(), 'chgka-player-view-tests-'));
  for (const base of ['/', '/chgka/']) {
    const server = await createServer({
      root, base,
      cacheDir: join(cacheDirectory, base === '/' ? 'root' : 'prefixed'),
      server: { host: '127.0.0.1', port: 0 },
      logLevel: 'error',
    });
    servers.set(base, server);
    await server.listen();
  }
  browser = await chromium.launch();
});

after(async () => {
  await browser?.close();
  await Promise.all([...servers.values()].map((server) => server.close()));
  if (cacheDirectory) await rm(cacheDirectory, { recursive: true, force: true });
});

const originFor = (base) => `http://127.0.0.1:${servers.get(base).httpServer.address().port}`;
const exactButton = (page, name) => page.getByRole('button', { name, exact: true });
const baseState = {
  phase: 'LOGIN',
  score: { znatoki: 0, tv: 0 },
  used_questions: [],
  award: { mode: 'none' },
};

async function openContext(t) {
  const context = await browser.newContext();
  context.setDefaultTimeout(5000);
  const errors = [];
  context.on('page', (page) => page.on('pageerror', (error) => errors.push(error.message)));
  t.after(async () => {
    await context.close();
    assert.deepEqual(errors, []);
  });
  return context;
}

async function openHost(t, base) {
  const context = await openContext(t);
  const connected = Promise.withResolvers();
  const events = [];
  const socketUrls = [];
  const state = (patch = {}) => ({ ...baseState, ...patch });
  let connection;
  const send = (event, data) => connection.send(`42${JSON.stringify([event, data])}`);
  const publish = (patch) => send('state_update', state(patch));

  await context.routeWebSocket(/\/socket\.io\//, (socket) => {
    socketUrls.push(socket.url());
    if (connection) return socket.close();
    connection = socket;
    socket.send('0{"sid":"engine-test","upgrades":[],"pingInterval":60000,"pingTimeout":60000,"maxPayload":1000000}');
    socket.onMessage((frame) => {
      if (frame === '40') {
        socket.send('40{"sid":"host-socket"}');
        publish();
        connected.resolve();
        return;
      }
      const eventFrame = /^42(\d*)(\[.*\])$/.exec(frame);
      if (!eventFrame) return;
      const [, ack, payload] = eventFrame;
      const [event] = JSON.parse(payload);
      events.push(event);
      if (ack) socket.send(`43${ack}[{"ok":true,"mode":"debug"}]`);
      if (event === 'authenticate_admin') {
        send('players_update', {
          players: [{
            name: 'Тестовый игрок', group_id: 'player-group', role: 'player', online: true,
            participants: [{ id: 'test-player', name: 'Тестовый игрок' }],
          }],
        });
        send('auth_success', { token: 'test-host-only', expires_at_ms: Date.now() + 120000 });
        send('role_update', { role: 'admin' });
        // The live server sends the authoritative snapshot again on login.
        publish();
      }
      if (event === 'start_game') {
        send('pack_info', { pack: { intro_html: '<p>ЗАКРЫТЫЙ ТЕКСТ ИНТРО</p>' } });
        publish({ phase: 'INTRO', intro: { slide_index: 0, authors: [] } });
      }
      if (event === 'admin_skip_intro') publish({ phase: 'PRE_ROUND' });
    });
  });
  await context.route('**/media/**', (route) => route.fulfill({ contentType: 'video/mp4', body: sampleVideo }));
  await context.addInitScript(() => {
    window.playerViewPlayAttempts = [];
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      window.playerViewPlayAttempts.push({ name: this.tagName, muted: this.muted });
      return play.call(this);
    };
  });

  const host = await context.newPage();
  await host.goto(`${originFor(base)}${base}admin`);
  await connected.promise;
  assert.equal(await exactButton(host, 'Вид игрока').count(), 0, 'not available before host login');
  await host.getByLabel('Пароль ведущего').fill('local-test');
  await exactButton(host, 'Войти').click();
  await host.getByText('Ожидание игроков').waitFor();
  return { context, host, send, publish, events, socketUrls, disconnect: () => connection.send('41') };
}

async function openMirror(host) {
  const opened = host.waitForEvent('popup');
  await exactButton(host, 'Вид игрока').click();
  return opened;
}

test('host opens a separate live, silent player view without adding a player or another connection', { timeout: 23000 }, async (t) => {
  const { context, host, send, publish, events, socketUrls, disconnect } = await openHost(t, '/');
  const mirror = await openMirror(host);
  try {
    await mirror.getByText('Ожидание начала игры').waitFor();
  } catch (error) {
    t.diagnostic(JSON.stringify({ url: mirror.url(), mirror: await mirror.locator('body').innerText(), host: await host.locator('body').innerText() }));
    throw error;
  }
  assert.equal(new URL(mirror.url()).pathname, '/admin/player-view');
  assert.equal(await mirror.title(), 'Что? Где? Когда? — Вид игрока');
  assert.equal(await host.getByText('Участников: 1 · подключений: 1').count(), 1);
  await exactButton(host, 'Вид игрока').click();

  await exactButton(host, 'Начать игру').click();
  await mirror.getByRole('img', { name: 'Стартовый слайд' }).waitFor();
  await host.getByText('ЗАКРЫТЫЙ ТЕКСТ ИНТРО').waitFor();
  assert.equal(await mirror.getByText('ЗАКРЫТЫЙ ТЕКСТ ИНТРО').count(), 0);
  assert.equal(await mirror.getByText('Управление вступлением').count(), 0);
  await exactButton(host, 'Перейти к игре').click();
  await mirror.getByRole('img', { name: 'Игровой стол' }).waitFor();
  assert.equal(context.pages().length, 2, 'repeat click focuses the same window');

  const now = Date.now();
  publish({
    phase: 'PRE_ROUND', is_spinning: true, spin_id: 1, spin_duration: 10,
    spin_started_at_ms: now - 3000, spin_server_now_ms: now,
    spin_start_angle: 20, target_angle: 200,
  });
  await mirror.waitForFunction(() => {
    const arrow = document.querySelector('img[alt="Стрелка"]');
    return arrow?.parentElement.getAnimations()[0]?.currentTime >= 3000;
  });
  assert.deepEqual(await mirror.evaluate(() => window.playerViewPlayAttempts), [], 'no wheel audio in the mirror');

  const round = { sector: 6, part_index: 0, kind: 'normal', respondent: { name: 'Тестовый игрок' } };
  const media = { type: 'video', media_id: 'broadcast-test', playback_state: 'playing', playback_generation: 1 };
  send('admin_question', { ...round, title: 'ЗАКРЫТЫЙ ЗАГОЛОВОК ВОПРОСА', media: [] });
  publish({ phase: 'QUESTION_READING', round, shared_media: media, score: { znatoki: 2, tv: 1 } });
  await host.getByText('ЗАКРЫТЫЙ ЗАГОЛОВОК ВОПРОСА').waitFor();
  await mirror.getByRole('img', { name: 'Счёт 2:1' }).waitFor();
  await mirror.getByText('Тестовый игрок').waitFor();
  await mirror.waitForFunction(() => {
    const video = document.querySelector('video');
    return video?.muted && video.currentTime > 0;
  });
  assert.equal(await mirror.getByText('ЗАКРЫТЫЙ ЗАГОЛОВОК ВОПРОСА').count(), 0);
  assert.equal(await mirror.getByText('Управление капитана').count(), 0);
  assert.deepEqual(await mirror.evaluate(() => [...new Set(window.playerViewPlayAttempts.map(({ name, muted }) => `${name}:${muted}`))]), ['VIDEO:true']);

  publish({ phase: 'DISCUSSION', round });
  await mirror.getByRole('img', { name: 'Игровой стол' }).waitFor();
  assert.equal(await mirror.locator('video').count(), 0, 'hiding the broadcast removes video in the mirror');
  publish({
    phase: 'POST_ROUND', round, score: { znatoki: 3, tv: 1 },
    shared_media: { ...media, type: 'audio', media_id: 'answer-audio', name: 'Скрытое название записи' },
  });
  await mirror.getByRole('img', { name: 'Счёт 3:1' }).waitFor();
  assert.equal(await mirror.getByRole('img', { name: 'Игровой стол' }).isVisible(), true);
  assert.equal(await mirror.locator('audio').count(), 0);
  assert.equal(await mirror.getByText('Скрытое название записи').count(), 0);
  assert.equal(await mirror.evaluate(() => window.playerViewPlayAttempts.some(({ name }) => name === 'AUDIO')), false);
  publish({ phase: 'GAME_OVER', score: { znatoki: 6, tv: 1 } });
  await mirror.getByText('Игра окончена').waitFor();
  await mirror.reload();
  await mirror.getByText('Игра окончена').waitFor();
  await mirror.close();
  const reopened = await openMirror(host);
  await reopened.getByText('Игра окончена').waitFor();
  assert.equal(socketUrls.length, 1);
  assert.equal(events.filter((event) => event === 'authenticate_admin').length, 1);
  assert.equal(events.includes('join_game') || events.includes('restore_session'), false);

  // Namespace disconnect invokes the real client's disconnect listener but,
  // unlike a transport drop, does not race this assertion with a reconnect.
  disconnect();
  await reopened.getByText(/Нет связи с игрой/).waitFor();
  assert.equal(await reopened.getByText('Игра окончена').count(), 0);
});

test('player view under /chgka/ opens with the application base and a direct URL stays unattached', { timeout: 15000 }, async (t) => {
  const base = '/chgka/';
  const { context, host, socketUrls } = await openHost(t, base);
  const mirror = await openMirror(host);
  await mirror.getByText('Ожидание начала игры').waitFor();
  assert.equal(new URL(mirror.url()).pathname, `${base}admin/player-view`);

  const direct = await context.newPage();
  const liveModules = [];
  direct.on('request', (request) => {
    if (/\/src\/(App\.jsx|socket\.js|hooks\/useGameSession\.js)/.test(request.url())) liveModules.push(request.url());
  });
  await direct.goto(`${originFor(base)}${base}admin/player-view/`);
  await direct.getByText(/Откройте вид игрока из окна ведущего/).waitFor();
  assert.equal(new URL(direct.url()).pathname, `${base}admin/player-view`);
  assert.equal(await direct.locator('input').count(), 0);
  assert.deepEqual(liveModules, []);
  assert.equal(socketUrls.length, 1);

  const closed = mirror.waitForEvent('close');
  await exactButton(host, 'Выход').click();
  await closed;
  await exactButton(host, 'Войти').waitFor();
});
