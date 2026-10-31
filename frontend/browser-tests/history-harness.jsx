import React from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { GameHistoryPanel } from '../src/components/GameHistoryPanel';

const root = createRoot(document.getElementById('root'));
const pending = [];
const requests = [];
const notifications = [];
const socket = {
  emit(event, payload, callback) {
    requests.push({ event, payload });
    pending.push(callback);
  },
};

window.componentTest = {
  requests,
  notifications,
  reply(index, response) {
    flushSync(() => pending[index](response));
  },
  unmount() { flushSync(() => root.unmount()); },
};

flushSync(() => root.render(
  <GameHistoryPanel socket={socket} addNotification={(value) => notifications.push(value)} initiallyOpen />,
));
