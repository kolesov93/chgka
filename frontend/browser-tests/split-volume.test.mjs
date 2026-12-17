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

test('one-shot blitz and sector cues use versioned game sounds at the effects volume', async (t) => {
  const player = await openGame(t, '/play', 'Присоединиться');
  const { page } = player;
  player.send('join_success', { name: 'Игрок', group_id: 'player-test' });
  player.send('settings_update', { volume: 0.25, media_volume: 0, sound_control: { mode: 'normal' } });
  const cues = [
    ['applause1', 'applause-01.ogg'],
    ['applause2', 'applause-02.ogg'],
    ['applause4', 'applause-04.ogg'],
    ['gong2', 'gong2.ogg'],
    ['sector13', 'sector13.ogg'],
  ];
  for (const [sound, file] of cues) {
    player.send('play_sound', { sound });
    await page.waitForFunction((name) => window.playedEffects.some(
      (item) => item.file === name && item.element.currentTime > 0,
    ), file);
    player.send('stop_sound', null);
    await page.waitForFunction(() => window.playedEffects.at(-1).element.paused);
  }
  const played = await page.evaluate(() => window.playedEffects.map(({ file, element }) => ({
    file, volume: element.volume, version: new URL(element.src).searchParams.get('v'),
  })));
  assert.deepEqual(played.map(({ file }) => file), cues.map(([, file]) => file));
  assert.match(played[0].version, /^[a-f0-9]{16}$/);
  assert.ok(played.every(({ volume, version }) => volume === 0.25 && version === played[0].version));
});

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

async function openPlayer(t) {
  const { page, send } = await openGame(t, '/play', 'Присоединиться');
  send('join_success', { name: 'Игрок', group_id: 'player-test' });
  const publish = (shared_media, patch = {}) => send('state_update', {
    phase: 'QUESTION_READING', round: { sector: 1, kind: 'normal', part_index: 0 },
    score: { znatoki: 0, tv: 0 }, shared_media, ...patch,
  });
  return { page, send, publish };
}

test('audio leaves the player table in place and keeps playback unlock, sync and volume', { timeout: 15000 }, async (t) => {
  const { page, send, publish } = await openPlayer(t);
  const table = page.getByRole('img', { name: 'Игровой стол' });
  publish(null);
  await table.waitFor();
  const bounds = await table.boundingBox();
  await page.evaluate(() => {
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      return window.allowPlayback ? play.call(this) : Promise.reject(new Error('autoplay blocked'));
    };
  });
  send('settings_update', { volume: 0.9, media_volume: 0.37 });
  const audio = { type: 'audio', media_id: 'song', name: 'Скрытое название записи', playback_state: 'playing', position_ms: 5000 };
  publish(audio);
  const unlock = page.getByRole('button', { name: 'Разрешить воспроизведение' });
  await unlock.waitFor();
  await page.evaluate(() => { window.allowPlayback = true; });
  await unlock.click();
  await page.waitForFunction(() => {
    const audio = document.querySelector('audio');
    return audio?.currentTime > 5 && audio.volume === 0.37 && !audio.paused;
  });
  await unlock.waitFor({ state: 'hidden' });
  assert.deepEqual(await table.boundingBox(), bounds);
  assert.doesNotMatch(await page.locator('body').innerText(), /Скрытое название записи|Воспроизводится|🔊/);
  publish({ ...audio, playback_state: 'paused', position_ms: 12000 });
  await page.waitForFunction(() => {
    const audio = document.querySelector('audio');
    return audio?.paused && audio.currentTime === 12;
  });
  assert.deepEqual(await table.boundingBox(), bounds);
  publish(null);
  await page.locator('audio').waitFor({ state: 'detached' });
  assert.deepEqual(await table.boundingBox(), bounds);
});

test('players can inspect the same illustration independently and changes dismiss stale details', { timeout: 20000 }, async (t) => {
  const clients = await Promise.all([openPlayer(t), openPlayer(t)]);
  const image = { type: 'image', media_id: 'diagram', name: 'Скрытое название схемы' };
  const publish = (media, patch) => clients.forEach((client) => client.publish(media, patch));
  for (const { page } of clients) {
    await page.route('**/media/**', (route) => route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="4409" height="2480"><rect width="100%" height="100%" fill="steelblue"/></svg>',
    }));
    await page.setViewportSize({ width: 1366, height: 768 });
  }
  publish(image);
  const [{ page }, { page: other }] = clients;
  const open = page.getByRole('button', { name: 'Открыть изображение на весь экран' });
  const dialog = page.getByRole('dialog');
  await page.waitForFunction(() => document.querySelector('img[alt="Медиа вопроса"]')?.naturalWidth > 0);
  const inline = await open.locator('img').boundingBox();
  assert.ok(inline.width > 1000 && inline.height > 560, JSON.stringify(inline));
  assert.ok((await open.boundingBox()).height + inline.y <= 768);
  assert.equal(await page.getByRole('img', { name: 'Счёт 0:0' }).isVisible(), true);
  await open.press('Enter');
  await dialog.waitFor();
  assert.deepEqual(await dialog.boundingBox(), { x: 0, y: 0, width: 1366, height: 768 });
  await page.waitForFunction(() => {
    const img = document.querySelector('dialog img');
    return img?.naturalWidth > 0 && img.clientHeight <= img.closest('[role="region"]').clientHeight;
  });
  const fit = await dialog.locator('img').boundingBox();
  t.diagnostic(`1366×768: inline ${Math.round(inline.width)}×${Math.round(inline.height)}, expanded ${Math.round(fit.width)}×${Math.round(fit.height)}`);
  assert.ok(fit.width > inline.width && fit.width <= 1366 && fit.height <= 768, JSON.stringify(fit));
  assert.equal(await other.getByRole('dialog').count(), 0);
  assert.equal(await dialog.getByText('Скрытое название схемы').count(), 0);
  await dialog.getByRole('button', { name: 'Увеличить масштаб' }).click();
  assert.ok((await dialog.locator('img').boundingBox()).width > 1.9 * fit.width);
  const area = dialog.getByRole('region');
  const start = await area.evaluate((element) => element.scrollLeft);
  assert.ok(start > 0);
  await page.mouse.move(600, 300);
  await page.mouse.down();
  await page.mouse.move(700, 300);
  await page.mouse.up();
  assert.ok(await area.evaluate((element) => element.scrollLeft) < start);
  publish(image, { phase: 'DISCUSSION', score: { znatoki: 1, tv: 0 } });
  await other.getByRole('img', { name: 'Счёт 1:0' }).waitFor();
  await dialog.getByText('200%').waitFor();
  await page.keyboard.press('=');
  await dialog.getByText('300%').waitFor();
  await page.keyboard.press('0');
  await dialog.getByText('100%').waitFor();
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' });
  assert.equal(await open.evaluate((element) => element === document.activeElement), true);
  await open.click();
  publish({ ...image, media_id: 'next', section: 'answer' });
  await dialog.waitFor({ state: 'detached' });
  assert.match(await open.locator('img').getAttribute('src'), /\/next$/);
  await page.setViewportSize({ width: 360, height: 640 });
  await open.click();
  assert.deepEqual(await dialog.boundingBox(), { x: 0, y: 0, width: 360, height: 640 });
  assert.equal(await dialog.evaluate((element) => element.scrollWidth), 360);
  await dialog.getByRole('button', { name: 'Увеличить масштаб' }).click();
  await page.waitForFunction(() => document.querySelector('dialog img')?.clientWidth === 720);
  const left = await area.evaluate((element) => element.scrollLeft);
  await area.press('ArrowRight');
  await page.waitForFunction((initial) => document.querySelector('dialog [role="region"]').scrollLeft > initial, left);
  await dialog.getByRole('button', { name: 'Закрыть изображение' }).click();
  assert.equal(await open.evaluate((element) => element === document.activeElement), true);
  await open.click();
  publish(null);
  await page.getByRole('img', { name: 'Игровой стол' }).waitFor();
  assert.equal(await dialog.count(), 0);
  publish({ ...image, presentation_kind: 'author', author_name: 'Тестовый автор', author_city: 'Минск' });
  await page.getByText('Тестовый автор (Минск)').waitFor();
  assert.equal(await open.count(), 0);
  publish({ ...image, presentation_kind: 'author', author_asset: 'sector13' });
  await page.getByRole('img', { name: '13-й сектор' }).waitFor();
  assert.equal(await open.count(), 0);
});
