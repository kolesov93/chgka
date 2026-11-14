import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, createServer, preview } from 'vite';
import { chromium } from 'playwright';

let browser;
let cacheDirectory;
const servers = [];
const origins = new Map();

before(async () => {
  cacheDirectory = await mkdtemp(join(tmpdir(), 'chgka-demo-browser-'));
  for (const base of ['/', '/chgka/']) {
    const server = await createServer({
      root: fileURLToPath(new URL('../', import.meta.url)),
      configLoader: 'runner', base,
      cacheDir: join(cacheDirectory, base === '/' ? 'root' : 'prefixed'),
      server: { host: '127.0.0.1', port: 0 }, logLevel: 'error',
    });
    await server.listen();
    servers.push(server);
    origins.set(base, `http://127.0.0.1:${server.httpServer.address().port}`);
  }
  // Exercise actual production chunks/SPA fallback too, not just a component
  // harness or the development loader. All servers/assets remain isolated.
  const root = fileURLToPath(new URL('../', import.meta.url));
  for (const base of ['/', '/chgka/']) {
    const outDir = join(cacheDirectory, base === '/' ? 'build-root' : 'build-prefixed');
    await build({ root, configLoader: 'runner', base, logLevel: 'error', build: { outDir, emptyOutDir: true } });
    const server = await preview({
      root, configLoader: 'runner', base, logLevel: 'error', build: { outDir },
      preview: { host: '127.0.0.1', port: 0, strictPort: false },
    });
    servers.push({ close: () => new Promise((resolve) => server.httpServer.close(resolve)) });
    origins.set(`production:${base}`, `http://127.0.0.1:${server.httpServer.address().port}`);
  }
  // Keep the normal browser autoplay policy: the UI must handle blocked sound.
  browser = await chromium.launch();
});

after(async () => {
  await browser?.close();
  await Promise.all(servers.map((server) => server.close()));
  if (cacheDirectory) await rm(cacheDirectory, { recursive: true, force: true });
});

async function openDemo(t, { base = '/', production = false, viewport = { width: 1366, height: 768 } } = {}) {
  const context = await browser.newContext({ viewport });
  const page = await context.newPage();
  const errors = [];
  const backend = [];
  const liveModules = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('request', (request) => {
    if (/\/src\/(App\.jsx|socket\.js|hooks\/useGameSession\.js)|\/assets\/App-/.test(request.url())) liveModules.push(request.url());
  });
  await context.route(/\/(socket\.io|media|intro|author-assets)(\/|\?)/, (route) => {
    backend.push(route.request().url());
    return route.abort();
  });
  await context.routeWebSocket(/\/socket\.io\//, (socket) => {
    backend.push(socket.url());
    socket.close();
  });
  await page.addInitScript(() => {
    // Seed fake existing host/player logins. Demo must never read or modify them.
    localStorage.setItem('chgka_admin_token', 'test-host-session');
    localStorage.setItem('chgka_player_token', 'test-player-session');
    window.demoAudio = [];
    window.demoPlays = [];
    const NativeAudio = window.Audio;
    window.Audio = class extends NativeAudio {
      constructor(...args) { super(...args); window.demoAudio.push(this); }
    };
    const nativePlay = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      window.demoPlays.push({ source: this.src, volume: this.volume });
      if (window.blockNextWheel && this.loop) {
        window.blockNextWheel = false;
        return Promise.reject(new DOMException('Test autoplay policy', 'NotAllowedError'));
      }
      return nativePlay.call(this);
    };
  });
  t.after(async () => {
    assert.deepEqual(errors, []);
    assert.deepEqual(backend, [], 'no live backend traffic');
    assert.deepEqual(liveModules, [], 'live App and socket module are not loaded');
    if (!page.isClosed()) {
      assert.deepEqual(await page.evaluate(() => [localStorage.getItem('chgka_admin_token'), localStorage.getItem('chgka_player_token')]), ['test-host-session', 'test-player-session']);
    }
    await context.close();
  });
  await page.goto(`${origins.get(production ? `production:${base}` : base)}${base}demo/?check=1#table`);
  await page.getByRole('button', { name: 'Крутить волчок', exact: true }).waitFor();
  await page.waitForFunction(() => [...document.images].every((image) => image.complete && image.naturalWidth > 0));
  return page;
}

for (const base of ['/', '/chgka/']) {
  test(`demo ${base}: opens without login/backend, canonicalizes route, no autoplay`, async (t) => {
    const page = await openDemo(t, { base });
    assert.equal(new URL(page.url()).pathname, `${base}demo`);
    assert.equal(new URL(page.url()).search, '?check=1');
    assert.equal(new URL(page.url()).hash, '#table');
    assert.equal(await page.title(), 'Что? Где? Когда? — Демо');
    assert.equal(await page.locator('input[type="password"], input[type="text"]').count(), 0);
    assert.equal(await page.getByRole('link', { name: 'Перейти ко входу в игру' }).getAttribute('href'), `${base}play`);
    assert.equal(await page.evaluate(() => window.demoPlays.length), 0);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    const table = await page.getByRole('img', { name: 'Игровой стол', exact: true }).getAttribute('src');
    assert.ok(table.startsWith(`${base}images/`));
  });
}

for (const base of ['/', '/chgka/']) {
  test(`production ${base}: demo loads only its chunks and shipped images/audio`, async (t) => {
    const page = await openDemo(t, { base, production: true });
    assert.equal(new URL(page.url()).pathname, `${base}demo`);
    await page.getByRole('button', { name: 'Крутить волчок', exact: true }).click();
    await page.waitForFunction(() => window.demoAudio.some((audio) => audio.loop && !audio.paused));
    await page.getByRole('button', { name: 'Остановить всё', exact: true }).click();
    await page.getByRole('button', { name: 'Включить музыку', exact: true }).click();
    await page.waitForFunction(() => window.demoAudio.some((audio) => audio.src.includes('/sounds/meeting.ogg') && !audio.paused));
    assert.ok(await page.evaluate((base) => window.demoAudio.filter((audio) => audio.src.includes('/sounds/')).every((audio) => new URL(audio.src).pathname.startsWith(`${base}sounds/`)), base));
    await page.getByRole('button', { name: 'Остановить всё', exact: true }).click();
    if (process.env.CHGKA_SCREENSHOT_DIR && base === '/chgka/') {
      await page.screenshot({ path: join(process.env.CHGKA_SCREENSHOT_DIR, 'demo-desktop.png') });
    }
  });
}

test('real wheel animation and sound complete, fade, repeat and stop', async (t) => {
  const page = await openDemo(t);
  await page.getByRole('button', { name: 'Крутить волчок', exact: true }).click();
  await page.waitForFunction(() => window.demoAudio.some((audio) => audio.loop && !audio.paused));
  const animation = await page.getByRole('img', { name: 'Стрелка', exact: true }).evaluate((image) => {
    const animation = image.parentElement.getAnimations()[0];
    const timing = animation.effect.getTiming();
    return { duration: timing.duration, easing: timing.easing, state: animation.playState };
  });
  assert.equal(animation.duration, 15000);
  assert.equal(animation.easing, 'cubic-bezier(0, 0, 0.2, 1)');
  assert.equal(animation.state, 'running');
  assert.equal(await page.getByRole('button', { name: 'Волчок вращается…', exact: true }).isDisabled(), true);
  await page.waitForFunction(() => window.demoAudio.some((audio) => audio.loop && !audio.paused && audio.volume < 0.35), null, { timeout: 13000 });
  await page.getByRole('button', { name: 'Крутить волчок', exact: true }).waitFor({ timeout: 17000 });
  assert.equal(await page.evaluate(() => window.demoAudio.every((audio) => audio.paused)), true);
  await page.getByRole('button', { name: 'Крутить волчок', exact: true }).click();
  await page.waitForFunction(() => window.demoAudio.some((audio) => audio.loop && !audio.paused));
  await page.getByRole('button', { name: 'Остановить всё', exact: true }).click();
  assert.equal(await page.evaluate(() => window.demoAudio.every((audio) => audio.paused)), true);
  assert.equal(await page.getByRole('img', { name: 'Стрелка', exact: true }).evaluate((image) => image.parentElement.getAnimations().length), 0);
});

test('music uses shipped files, honours zero volume, replaces wheel and stops on page hide', async (t) => {
  const page = await openDemo(t);
  await page.getByRole('slider', { name: 'Громкость' }).fill('0');
  await page.getByRole('button', { name: 'Включить музыку', exact: true }).click();
  await page.waitForFunction(() => window.demoAudio.some((audio) => audio.src.includes('/sounds/meeting.ogg') && !audio.paused));
  assert.equal(await page.evaluate(() => window.demoPlays.at(-1).volume), 0);
  await page.getByRole('slider', { name: 'Громкость' }).fill('0.25');
  await page.waitForFunction(() => window.demoAudio.some((audio) => !audio.paused && audio.volume === 0.25));
  await page.getByRole('button', { name: 'Крутить волчок', exact: true }).click();
  await page.waitForFunction(() => window.demoAudio.some((audio) => audio.loop && !audio.paused));
  assert.equal(await page.evaluate(() => window.demoAudio.filter((audio) => !audio.paused).length), 1);
  await page.getByRole('combobox', { name: 'Музыка', exact: true }).selectOption('tea');
  await page.getByRole('button', { name: 'Включить музыку', exact: true }).click();
  await page.waitForFunction(() => window.demoAudio.some((audio) => audio.src.includes('/sounds/tea.ogg') && !audio.paused));
  assert.equal(await page.evaluate(() => window.demoAudio.filter((audio) => !audio.paused).length), 1);
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
  await page.getByText('Готово к проверке', { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => window.demoAudio.every((audio) => audio.paused)), true);
});

test('blocked wheel audio can be enabled with an explicit user gesture', async (t) => {
  const page = await openDemo(t);
  await page.evaluate(() => { window.blockNextWheel = true; });
  await page.getByRole('button', { name: 'Крутить волчок', exact: true }).click();
  await page.getByRole('button', { name: 'Включить звук волчка', exact: true }).click();
  await page.waitForFunction(() => window.demoAudio.some((audio) => audio.loop && !audio.paused));
  assert.equal(await page.getByRole('alert').count(), 0);
});

test('failed music download is visible and retry recovers', async (t) => {
  const page = await openDemo(t);
  await page.route('**/sounds/meeting.ogg*', (route) => route.fulfill({ status: 503, body: '' }));
  await page.getByRole('button', { name: 'Включить музыку', exact: true }).click();
  await page.getByRole('alert').waitFor();
  await page.unroute('**/sounds/meeting.ogg*');
  await page.getByRole('button', { name: 'Включить музыку', exact: true }).click();
  await page.waitForFunction(() => window.demoAudio.some((audio) => audio.src.includes('/sounds/meeting.ogg') && !audio.paused));
  assert.equal(await page.getByRole('alert').count(), 0);
});

test('a hidden tab stops the wheel and returning never autoplays', async (t) => {
  const page = await openDemo(t);
  await page.getByRole('button', { name: 'Крутить волчок', exact: true }).click();
  await page.waitForFunction(() => window.demoAudio.some((audio) => audio.loop && !audio.paused));
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.getByText('Готово к проверке', { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => window.demoAudio.every((audio) => audio.paused)), true);
  const playCount = await page.evaluate(() => window.demoPlays.length);
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: false });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  assert.equal(await page.evaluate(() => window.demoPlays.length), playCount);
});

test('a stopped pending audio attempt cannot restore the playing status', async (t) => {
  const page = await openDemo(t);
  await page.evaluate(() => {
    HTMLMediaElement.prototype.play = () => new Promise((resolve) => { window.completeDemoPlay = resolve; });
  });
  await page.getByRole('button', { name: 'Включить музыку', exact: true }).click();
  await page.getByText('Загружаем музыку…', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Остановить всё', exact: true }).click();
  await page.evaluate(async () => { window.completeDemoPlay(); await Promise.resolve(); });
  await page.getByText('Готово к проверке', { exact: true }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Остановить всё', exact: true }).isDisabled(), true);
});

test('production player, host and history routes still load their original login forms', async (t) => {
  const context = await browser.newContext();
  t.after(() => context.close());
  // The live App is expected here, but never connect it to an actual game.
  await context.routeWebSocket(/\/socket\.io\//, (socket) => socket.close());
  await context.route(/\/socket\.io\//, (route) => route.abort());
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  for (const [path, placeholder, title] of [
    ['play', 'Введите имя', 'Что? Где? Когда?'],
    ['admin', 'Введите пароль', 'Что? Где? Когда? — Ведущий'],
    ['admin/history', 'Введите пароль', 'Что? Где? Когда? — История игр'],
  ]) {
    await page.goto(`${origins.get('production:/chgka/')}/chgka/${path}`);
    await page.getByPlaceholder(placeholder, { exact: true }).waitFor();
    assert.equal(await page.title(), title);
    assert.equal(await page.getByRole('region', { name: 'Управление демо' }).count(), 0);
  }
  assert.deepEqual(errors, []);
});

test('phone layout keeps the table and controls reachable without horizontal overflow', async (t) => {
  const page = await openDemo(t, { base: '/chgka/', viewport: { width: 390, height: 844 } });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.getByRole('button', { name: 'Крутить волчок', exact: true }).click();
  await page.getByRole('button', { name: 'Остановить всё', exact: true }).click();
  await page.getByRole('button', { name: 'Крутить волчок', exact: true }).waitFor();
  if (process.env.CHGKA_SCREENSHOT_DIR) {
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({ path: join(process.env.CHGKA_SCREENSHOT_DIR, 'demo-phone.png'), fullPage: true });
  }
});
