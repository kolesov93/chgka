import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { setupBrowserHarness } from './helpers.mjs';

const openHarness = setupBrowserHarness();
const sampleAudio = await readFile(new URL('../public/sounds/meeting.ogg', import.meta.url));

async function openGame(t, path, loginButton) {
  const page = await openHarness(t);
  const connected = Promise.withResolvers();
  const pendingRequests = new Map();
  let connection;
  // Run the real App/client in each browser; emulate server messages at the socket boundary.
  await page.routeWebSocket(/\/socket\.io\//, (socket) => {
    connection = socket;
    socket.send('0{"sid":"engine-test","upgrades":[],"pingInterval":60000,"pingTimeout":60000,"maxPayload":1000000}');
    socket.onMessage((frame) => {
      if (frame === '40') {
        socket.send('40{"sid":"game-test"}');
        connected.resolve();
      }
      const eventFrame = /^42(\d*)(\[.*\])$/.exec(frame);
      if (!eventFrame) return;
      const [, ack, payload] = eventFrame;
      const [event, data] = JSON.parse(payload);
      if (ack) socket.send(`43${ack}[{"ok":true,"mode":"debug"}]`);
      pendingRequests.get(event)?.resolve(data);
      pendingRequests.delete(event);
    });
  });
  await page.route('**/media/**', (route) => route.fulfill({ contentType: 'audio/ogg', body: sampleAudio }));
  await page.addInitScript(() => {
    window.playedEffects = [];
    const nativePlay = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function play() {
      if (this.src.includes('/sounds/')) {
        const file = new URL(this.src).pathname.split('/').at(-1);
        window.playedEffects.push({ file, volume: this.volume, element: this });
      }
      return nativePlay.call(this);
    };
  });
  await page.goto(new URL(path, page.url()).href);
  await page.getByRole('button', { name: loginButton, exact: true }).waitFor();
  await connected.promise;
  return {
    page,
    send(event, data) { connection.send(`42${JSON.stringify([event, data])}`); },
    nextRequest(event) {
      const pending = Promise.withResolvers();
      pendingRequests.set(event, pending);
      return pending.promise;
    },
  };
}

test('host and player keep independent game and question volume through media changes and fade', { timeout: 20000 }, async (t) => {
  const [host, player] = await Promise.all([
    openGame(t, '/admin', 'Войти'),
    openGame(t, '/play', 'Присоединиться'),
  ]);
  const clients = [host, player];
  const broadcast = (event, data) => clients.forEach((client) => client.send(event, data));
  const state = {
    phase: 'QUESTION_READING', round: { sector: 1, kind: 'normal', part_index: 0 },
    score: { znatoki: 0, tv: 0 },
  };
  const media = (type, section, playback_state = 'paused') => ({
    media_id: `${section}-${type}`, type, section, playback_state, position_ms: 0,
  });
  host.send('role_update', { role: 'admin' });
  host.send('admin_question', { ...state.round, title: 'Тестовый вопрос', media: [] });
  player.send('join_success', { name: 'Игрок', group_id: 'player-test' });
  broadcast('state_update', { ...state, shared_media: media('video', 'question') });

  const gameSlider = host.page.getByRole('slider', { name: 'Звуки игры', exact: true });
  const mediaSlider = host.page.getByRole('slider', { name: 'Медиа вопроса', exact: true });
  assert.equal(await gameSlider.inputValue(), '1');
  assert.equal(await mediaSlider.inputValue(), '1');
  const effectsRequest = host.nextRequest('admin_volume');
  await gameSlider.fill('0.05');
  assert.deepEqual(await effectsRequest, { volume: 0.05 });
  broadcast('settings_update', { volume: 0.05, media_volume: 1, sound_control: { mode: 'normal' } });

  for (const { page } of clients) {
    assert.equal(await page.locator('video').evaluate((element) => element.volume), 1);
  }
  broadcast('play_sound', { sound: 'sig1' });
  for (const { page } of clients) {
    await page.waitForFunction(() => window.playedEffects.some(({ file, element }) => file === 'sig1.mp3' && element.currentTime > 0));
    assert.equal(await page.evaluate(() => window.playedEffects.find(({ file }) => file === 'sig1.mp3').volume), 0.05);
  }

  const mediaRequest = host.nextRequest('admin_media_volume');
  await mediaSlider.fill('0.6');
  assert.deepEqual(await mediaRequest, { volume: 0.6 });
  broadcast('settings_update', { volume: 0.05, media_volume: 0.6, sound_control: { mode: 'normal' } });
  for (const { page } of clients) {
    await page.waitForFunction(() => document.querySelector('video')?.volume === 0.6);
  }
  assert.equal(await gameSlider.inputValue(), '0.05');
  broadcast('state_update', { ...state, phase: 'POST_ROUND', shared_media: media('audio', 'answer', 'playing') });
  for (const { page } of clients) {
    await page.waitForFunction(() => {
      const audio = document.querySelector('audio');
      return audio?.volume === 0.6 && audio.currentTime > 0;
    });
  }
  broadcast('play_sound', { sound: 'yes1' });
  for (const { page } of clients) {
    await page.waitForFunction(() => window.playedEffects.some(({ file, element }) => file === 'yes1.ogg' && element.currentTime > 0));
    assert.equal(await page.evaluate(() => window.playedEffects.find(({ file }) => file === 'yes1.ogg').volume), 0.05);
  }

  const fadeRequest = host.nextRequest('admin_fade_sounds');
  await host.page.getByRole('button', { name: 'Затухание 3 с', exact: true }).click();
  await fadeRequest;
  const now = Date.now();
  broadcast('settings_update', {
    volume: 0.05, media_volume: 0.6,
    sound_control: { mode: 'fading', fade_from: 1, fade_started_at_ms: now, server_now_ms: now, fade_duration_ms: 3000 },
  });
  for (const { page } of clients) {
    await page.waitForFunction(() => {
      const mediaVolume = document.querySelector('audio')?.volume;
      const gameVolume = window.playedEffects.find(({ file }) => file === 'yes1.ogg')?.element.volume;
      return mediaVolume > 0 && mediaVolume < 0.6 && gameVolume > 0 && gameVolume < 0.05;
    });
  }

  const stopRequest = host.nextRequest('admin_stop_sounds');
  await host.page.getByRole('button', { name: 'Выключить звук', exact: true }).click();
  await stopRequest;
  broadcast('settings_update', { volume: 0.05, media_volume: 0.6, sound_control: { mode: 'stopped' } });
  broadcast('stop_sound', null);
  broadcast('state_update', { ...state, phase: 'POST_ROUND', shared_media: media('audio', 'answer', 'stopped') });
  for (const { page } of clients) {
    await page.waitForFunction(() => document.querySelector('audio')?.paused
      && window.playedEffects.find(({ file }) => file === 'yes1.ogg')?.element.paused);
  }
  assert.equal(await gameSlider.inputValue(), '0.05');
  assert.equal(await mediaSlider.inputValue(), '0.6');
});
