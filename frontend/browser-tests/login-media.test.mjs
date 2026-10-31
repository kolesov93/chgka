import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LOGIN_RESPONSE_TIMEOUT_MS } from '../src/loginRequest.js';
import { setupBrowserHarness } from './helpers.mjs';

const openHarness = setupBrowserHarness();

for (const volume of [0, 0.23]) {
  test(`mounted audio/video replacements keep volume ${volume} before play`, async (t) => {
    const page = await openHarness(t);
    for (const [id, type] of [['first', 'audio'], ['second', 'audio'], ['second', 'video'], ['third', 'video']]) {
      await page.evaluate((options) => window.componentTest.renderMedia(options), { id, type, volume });
      await page.waitForFunction(() => document.querySelector('audio, video')?.readyState >= 2);
      assert.equal(await page.locator(type).evaluate((element) => element.volume), volume);
      const playVolumes = await page.evaluate(() => window.componentTest.playVolumes);
      assert.ok(playVolumes.length > 0);
      assert.ok(playVolumes.every((value) => value === volume), JSON.stringify(playVolumes));
    }
    await page.evaluate(() => window.componentTest.renderMedia({ id: 'third', type: 'video', volume: 0.61 }));
    assert.equal(await page.locator('video').evaluate((element) => element.volume), 0.61);
  });
}

for (const [entrypoint, input, button, requestEvent, successEvent] of [
  ['player', '#participant-name-0', 'Присоединиться', 'join_game', 'join_pending'],
  ['admin', '#admin-password', 'Войти', 'authenticate_admin', 'auth_success'],
  ['admin-history', '#admin-password', 'Войти', 'authenticate_admin', 'auth_success'],
]) {
  test(`${entrypoint} form recovers from a lost response and disconnect without replay`, async (t) => {
    const page = await openHarness(t);
    await page.clock.install();
    await page.evaluate((kind) => window.componentTest.renderLogin(kind), entrypoint);
    await page.locator(input).fill('Test input');
    await page.getByRole('button', { name: button, exact: true }).click();
    assert.equal(await page.locator(input).isDisabled(), true);
    await page.clock.fastForward(LOGIN_RESPONSE_TIMEOUT_MS);
    await page.getByText('Сервер не ответил. Попробуйте войти ещё раз.', { exact: true }).waitFor();
    assert.equal(await page.locator(input).isEnabled(), true);
    assert.equal(await page.locator(input).inputValue(), 'Test input');
    await page.getByRole('button', { name: button, exact: true }).click();
    await page.evaluate(() => window.componentTest.receive('disconnect'));
    await page.getByText('Соединение прервано. После подключения повторите вход.', { exact: true }).waitFor();
    assert.equal(await page.locator(input).isEnabled(), true);
    await page.getByRole('button', { name: button, exact: true }).click();
    await page.getByText('Нет соединения с сервером. Дождитесь подключения и повторите вход.', { exact: true }).waitFor();
    await page.evaluate(() => window.componentTest.receive('connect'));
    const requests = await page.evaluate(() => window.componentTest.outgoing);
    assert.equal(requests.length, 2);
    assert.ok(requests.every((request) => request.event === requestEvent));
    if (entrypoint === 'admin-history') assert.equal(requests[0].payload.client_kind, 'history');
    await page.getByRole('button', { name: button, exact: true }).click();
    await page.evaluate((event) => window.componentTest.receive(event, { token: 'late-test-token' }), successEvent);
    await page.clock.fastForward(LOGIN_RESPONSE_TIMEOUT_MS);
    assert.equal(await page.getByText('Сервер не ответил. Попробуйте войти ещё раз.', { exact: true }).count(), 0);
    assert.equal(await page.locator(input).isEnabled(), true);
    if (entrypoint !== 'player') assert.equal(await page.locator(input).inputValue(), '');
    await page.evaluate(() => window.componentTest.unmount());
    assert.equal(await page.evaluate(() => window.componentTest.listenerCount()), 0);
    await page.clock.fastForward(LOGIN_RESPONSE_TIMEOUT_MS);
  });
}

test('host form displays server cooldown text without a reload', async (t) => {
  const page = await openHarness(t);
  await page.evaluate(() => window.componentTest.renderLogin('admin'));
  await page.locator('#admin-password').fill('wrong');
  await page.getByRole('button', { name: 'Войти', exact: true }).click();
  await page.evaluate(() => window.componentTest.receive('auth_failed', { message: 'Повторите вход через 30 секунд.' }));
  await page.getByText('Повторите вход через 30 секунд.', { exact: true }).waitFor();
  assert.equal(await page.locator('#admin-password').isEnabled(), true);
});
