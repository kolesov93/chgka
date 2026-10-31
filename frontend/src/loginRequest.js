export const LOGIN_RESPONSE_TIMEOUT_MS = 15_000;

const REQUESTS = {
  player: {
    requestEvent: 'join_game',
    successEvents: ['join_pending', 'join_success'],
    failureEvent: 'join_failed',
    failureMessage: 'Ошибка подключения',
  },
  admin: {
    requestEvent: 'authenticate_admin',
    successEvents: ['auth_success'],
    failureEvent: 'auth_failed',
    failureMessage: 'Неверный пароль',
  },
};

// Login responses use named Socket.IO events rather than acknowledgement
// callbacks. Keep one bounded attempt and never automatically repeat a join:
// the server may have accepted it before its response was lost.
export function createLoginRequest({ socket, kind, onPending, onError, onSuccess }) {
  const request = REQUESTS[kind];
  let pending = false;
  let timeoutId = null;
  let disposed = false;

  function clearTimer() {
    clearTimeout(timeoutId);
    timeoutId = null;
  }

  function finish(error = '') {
    clearTimer();
    pending = false;
    onPending(false);
    onError(error);
  }

  function handleSuccess(data) {
    finish();
    onSuccess?.(data);
  }

  function handleFailure(data) {
    finish(data?.message || request.failureMessage);
  }

  function handleDisconnect() {
    if (pending) finish('Соединение прервано. После подключения повторите вход.');
  }

  const listeners = [
    ...request.successEvents.map((event) => [event, handleSuccess]),
    [request.failureEvent, handleFailure],
    ['disconnect', handleDisconnect],
    ['connect_error', handleDisconnect],
  ];
  for (const [event, listener] of listeners) socket.on(event, listener);

  return {
    submit(payload) {
      if (disposed || pending) return false;
      // Socket.IO normally buffers an offline emit and replays it later.
      // A login form should explicitly retry instead of creating a stale join.
      if (!socket.connected) {
        onError('Нет соединения с сервером. Дождитесь подключения и повторите вход.');
        return false;
      }
      pending = true;
      onPending(true);
      onError('');
      timeoutId = setTimeout(() => {
        finish('Сервер не ответил. Попробуйте войти ещё раз.');
      }, LOGIN_RESPONSE_TIMEOUT_MS);
      socket.emit(request.requestEvent, payload);
      return true;
    },
    dispose() {
      disposed = true;
      clearTimer();
      for (const [event, listener] of listeners) socket.off(event, listener);
    },
  };
}
