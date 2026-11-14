import React, { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { LoginScreen } from '../src/components/LoginScreen';
import { SynchronizedMedia } from '../src/components/SynchronizedMedia';
import { GameTable } from '../src/components/GameTable';

const root = createRoot(document.getElementById('root'));
const listeners = new Map();
const outgoing = [];
const playVolumes = [];
const socket = {
  connected: true,
  on(event, listener) {
    if (!listeners.has(event)) listeners.set(event, new Set());
    listeners.get(event).add(listener);
  },
  off(event, listener) {
    listeners.get(event)?.delete(listener);
  },
  emit(event, payload) {
    outgoing.push({ event, payload });
  },
};

// Real HTMLMediaElements play a small local silent WAV. Observe volume at
// play(), since a later effect could hide an initial full-volume burst.
const pcm = new ArrayBuffer(44 + 16_000);
const wav = new DataView(pcm);
const ascii = (at, value) => [...value].forEach((char, i) => wav.setUint8(at + i, char.charCodeAt(0)));
ascii(0, 'RIFF');
wav.setUint32(4, pcm.byteLength - 8, true);
ascii(8, 'WAVEfmt ');
wav.setUint32(16, 16, true);
wav.setUint16(20, 1, true);
wav.setUint16(22, 1, true);
wav.setUint32(24, 8_000, true);
wav.setUint32(28, 16_000, true);
wav.setUint16(32, 2, true);
wav.setUint16(34, 16, true);
ascii(36, 'data');
wav.setUint32(40, 16_000, true);
const source = URL.createObjectURL(new Blob([pcm], { type: 'audio/wav' }));
const nativePlay = HTMLMediaElement.prototype.play;
HTMLMediaElement.prototype.play = function play() {
  playVolumes.push(this.volume);
  return nativePlay.call(this);
};

function render(component) {
  flushSync(() => root.render(<StrictMode>{component}</StrictMode>));
}

window.componentTest = {
  outgoing,
  playVolumes,
  renderLogin(entrypoint) {
    render(<LoginScreen socket={socket} entrypoint={entrypoint} />);
  },
  renderWheel(gameState) {
    render(<GameTable gameState={gameState} />);
  },
  renderMedia({ id, type = 'audio', volume, playing = true }) {
    render(<SynchronizedMedia
      media={{ media_id: id, type, playback_state: playing ? 'playing' : 'paused', position_ms: 0 }}
      volume={volume}
      source={source}
    />);
  },
  receive(event, data) {
    if (event === 'disconnect') socket.connected = false;
    if (event === 'connect') socket.connected = true;
    flushSync(() => {
      for (const listener of listeners.get(event) || []) listener(data);
    });
  },
  listenerCount() {
    return [...listeners.values()].reduce((sum, items) => sum + items.size, 0);
  },
  unmount() {
    render(null);
  },
};
