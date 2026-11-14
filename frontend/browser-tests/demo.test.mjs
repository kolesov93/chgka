import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { createServer, preview } from 'vite';
import { chromium } from 'playwright';

let browser;
let cacheDirectory;
const servers = [];
const origins = new Map();
const runFile = promisify(execFile);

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
    // createServer sets NODE_ENV in this process; build in a clean child so
    // import.meta.env.DEV is really false in the production chunks.
    await runFile(process.execPath, [
      join(root, 'node_modules/vite/bin/vite.js'), 'build', '--configLoader', 'runner',
      '--base', base, '--outDir', outDir, '--emptyOutDir', '--logLevel', 'error',
    ], { cwd: root, env: { ...process.env, NODE_ENV: 'production' } });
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
      window.demoPlays.push({ source: this.src, volume: this.volume, userGesture: navigator.userActivation.isActive, startedAt: Date.now() });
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
  await page.getByRole('button', { name: 'Вращать', exact: true }).waitFor();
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
    assert.equal(await page.locator('input, select, a, h1, h2, p').count(), 0);
    assert.equal(await page.getByRole('button').count(), 1);
    assert.equal(await page.locator('main').innerText(), 'Вращать');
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
    await page.evaluate(() => { Math.random = () => 0.5; });
    await page.getByRole('button', { name: 'Вращать', exact: true }).click();
    await page.waitForFunction(() => window.demoAudio.some((audio) => audio.loop && !audio.paused));
    assert.ok(await page.evaluate((base) => window.demoPlays.every(({ source, userGesture }) => new URL(source).pathname === `${base}sounds/volchok.ogg` && userGesture), base));
    const timing = await page.getByRole('img', { name: 'Стрелка', exact: true }).evaluate((image) => {
      const { duration, easing, iterations } = image.parentElement.getAnimations()[0].effect.getTiming();
      return { duration, easing, iterations };
    });
    assert.deepEqual(timing, { duration: 15000, easing: 'cubic-bezier(0, 0, 0.2, 1)', iterations: 1 });
    await page.getByRole('button', { name: 'Остановить', exact: true }).click();
    if (process.env.CHGKA_SCREENSHOT_DIR && base === '/chgka/') {
      await page.screenshot({ path: join(process.env.CHGKA_SCREENSHOT_DIR, 'demo-desktop.png') });
    }
  });
}

test('demo uses the live finite animation, fades the real sound, finishes and can spin again', async (t) => {
  const page = await openDemo(t);
  await page.evaluate(() => { Math.random = () => 0.25; });
  await page.getByRole('button', { name: 'Вращать', exact: true }).click();
  await page.waitForFunction(() => window.demoAudio.some((audio) => audio.loop && !audio.paused));
  const arrow = page.getByRole('img', { name: 'Стрелка', exact: true });
  const animation = await arrow.evaluate((image) => {
    const animation = image.parentElement.getAnimations()[0];
    const timing = animation.effect.getTiming();
    const frames = animation.effect.getKeyframes();
    const angle = (frame) => Number(frame.transform.split('rotate(')[1].split('deg)')[0]);
    return {
      duration: timing.duration, easing: timing.easing, iterations: timing.iterations,
      turns: (angle(frames[1]) - angle(frames[0])) / 360, state: animation.playState,
    };
  });
  assert.equal(animation.duration, 6250);
  assert.equal(animation.easing, 'cubic-bezier(0, 0, 0.2, 1)');
  assert.equal(animation.iterations, 1);
  assert.ok(animation.turns > 5 && animation.turns <= 6);
  assert.equal(animation.state, 'running');
  assert.equal(await page.evaluate(() => window.demoAudio.at(-1).volume), 0.5);
  await page.waitForFunction(() => {
    const audio = window.demoAudio.at(-1);
    return !audio.paused && audio.volume > 0 && audio.volume < 0.35;
  }, null, { timeout: 7000 });
  await page.getByRole('button', { name: 'Вращать', exact: true }).waitFor({ timeout: 5000 });
  assert.equal(await page.evaluate(() => window.demoAudio.every((audio) => audio.paused)), true);
  assert.equal(await arrow.evaluate((image) => image.parentElement.getAnimations().length), 0);
  const restingTransform = await arrow.evaluate((image) => image.parentElement.style.transform);
  await page.getByRole('button', { name: 'Вращать', exact: true }).click();
  await page.waitForFunction(() => window.demoAudio.some((audio) => audio.loop && !audio.paused));
  assert.equal(await arrow.evaluate((image) => image.parentElement.getAnimations()[0].effect.getKeyframes()[0].transform), restingTransform);
  assert.equal(await page.evaluate(() => window.demoAudio.filter((audio) => !audio.paused).length), 1);
  assert.equal(await page.evaluate(() => window.demoAudio.at(-1).volume), 0.5, 'a new spin restores initial volume');
  await page.getByRole('button', { name: 'Остановить', exact: true }).click();
  assert.equal(await page.evaluate(() => window.demoAudio.every((audio) => audio.paused)), true);
  assert.equal(await arrow.evaluate((image) => image.parentElement.getAnimations().length), 0);
});

test('cancelled spin timers cannot stop a later spin', async (t) => {
  const page = await openDemo(t);
  await page.clock.install();
  await page.evaluate(() => { Math.random = () => 0; });
  await page.getByRole('button', { name: 'Вращать', exact: true }).click();
  await page.getByRole('button', { name: 'Остановить', exact: true }).click();
  await page.evaluate(() => { Math.random = () => 0.8; });
  await page.getByRole('button', { name: 'Вращать', exact: true }).click();
  await page.clock.runFor(5100);
  assert.equal(await page.getByRole('button', { name: 'Остановить', exact: true }).count(), 1);
  assert.equal(await page.getByRole('alert').count(), 0);
  await page.clock.runFor(4000);
  await page.getByRole('button', { name: 'Вращать', exact: true }).waitFor();
  assert.equal(await page.evaluate(() => window.demoAudio.every((audio) => audio.paused)), true);
});

test('slow audio joins the elapsed spin and its current fade level', async (t) => {
  const page = await openDemo(t);
  await page.clock.install();
  await page.evaluate(() => { Math.random = () => 0; });
  let releaseDownload;
  const download = new Promise((resolve) => { releaseDownload = resolve; });
  t.after(() => releaseDownload());
  await page.route('**/sounds/volchok.ogg*', async (route) => {
    await download;
    await route.continue();
  });
  await page.getByRole('button', { name: 'Вращать', exact: true }).click();
  await page.clock.runFor(3500);
  releaseDownload();
  await page.waitForFunction(() => window.demoAudio.at(-1).readyState >= 3);
  const audio = await page.evaluate(() => {
    const audio = window.demoAudio.at(-1);
    const elapsed = (Date.now() - window.demoPlays.at(-1).startedAt) / 1000;
    return { position: audio.currentTime, expected: elapsed % audio.duration, volume: audio.volume };
  });
  assert.ok(Math.abs(audio.position - audio.expected) < 0.3, JSON.stringify(audio));
  assert.ok(audio.volume > 0 && audio.volume < 0.35, 'late audio is already fading');
  await page.clock.runFor(1600);
  await page.getByRole('button', { name: 'Вращать', exact: true }).waitFor();
  assert.equal(await page.evaluate(() => window.demoAudio.every((audio) => audio.paused)), true);
});

test('leaving the page stops both animation and sound', async (t) => {
  const page = await openDemo(t);
  await page.getByRole('button', { name: 'Вращать', exact: true }).click();
  await page.waitForFunction(() => window.demoAudio.some((audio) => audio.loop && !audio.paused));
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
  await page.getByRole('button', { name: 'Вращать', exact: true }).waitFor();
  assert.equal(await page.evaluate(() => window.demoAudio.every((audio) => audio.paused)), true);
  assert.equal(await page.getByRole('img', { name: 'Стрелка', exact: true }).evaluate((image) => image.parentElement.getAnimations().length), 0);
});

test('blocked audio stops the wheel and retries using the same single button', async (t) => {
  const page = await openDemo(t);
  await page.evaluate(() => { window.blockNextWheel = true; });
  await page.getByRole('button', { name: 'Вращать', exact: true }).click();
  await page.getByRole('alert').waitFor();
  assert.equal(await page.getByRole('button').count(), 1);
  assert.equal(await page.getByRole('img', { name: 'Стрелка', exact: true }).evaluate((image) => image.parentElement.getAnimations().length), 0);
  await page.getByRole('button', { name: 'Вращать', exact: true }).click();
  await page.waitForFunction(() => window.demoAudio.some((audio) => audio.loop && !audio.paused));
  assert.equal(await page.getByRole('alert').count(), 0);
});

test('failed wheel download is visible and retry recovers', async (t) => {
  const page = await openDemo(t);
  await page.route('**/sounds/volchok.ogg*', (route) => route.fulfill({ status: 503, body: '' }));
  await page.getByRole('button', { name: 'Вращать', exact: true }).click();
  await page.getByRole('alert').waitFor();
  await page.unroute('**/sounds/volchok.ogg*');
  await page.getByRole('button', { name: 'Вращать', exact: true }).click();
  await page.waitForFunction(() => window.demoAudio.some((audio) => audio.loop && !audio.paused));
  assert.equal(await page.getByRole('alert').count(), 0);
});

test('a hidden tab stops the wheel and returning never autoplays', async (t) => {
  const page = await openDemo(t);
  await page.getByRole('button', { name: 'Вращать', exact: true }).click();
  await page.waitForFunction(() => window.demoAudio.some((audio) => audio.loop && !audio.paused));
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.getByRole('button', { name: 'Вращать', exact: true }).waitFor();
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
  await page.getByRole('button', { name: 'Вращать', exact: true }).click();
  await page.getByRole('button', { name: 'Остановить', exact: true }).click();
  await page.evaluate(async () => { window.completeDemoPlay(); await Promise.resolve(); });
  await page.getByRole('button', { name: 'Вращать', exact: true }).waitFor();
  assert.equal(await page.getByRole('button').count(), 1);
  assert.equal(await page.evaluate(() => window.demoAudio.every((audio) => audio.paused)), true);
});

test('a late rejection from a stopped attempt cannot interrupt a new spin', async (t) => {
  const page = await openDemo(t);
  await page.evaluate(() => {
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      HTMLMediaElement.prototype.play = play;
      return new Promise((resolve, reject) => { window.failDemoPlay = reject; });
    };
  });
  await page.getByRole('button', { name: 'Вращать', exact: true }).click();
  await page.getByRole('button', { name: 'Остановить', exact: true }).click();
  await page.getByRole('button', { name: 'Вращать', exact: true }).click();
  await page.waitForFunction(() => window.demoAudio.some((audio) => audio.loop && !audio.paused));
  await page.evaluate(async () => { window.failDemoPlay(new Error('Old attempt failed')); await Promise.resolve(); });
  assert.equal(await page.getByRole('button', { name: 'Остановить', exact: true }).count(), 1);
  assert.equal(await page.getByRole('alert').count(), 0);
  assert.equal(await page.evaluate(() => window.demoAudio.filter((audio) => !audio.paused).length), 1);
});

test('ordinary game wheel still uses a finite server timeline and reconnect offset', async (t) => {
  const page = await browser.newPage();
  t.after(() => page.close());
  await page.goto(`${origins.get('/')}/browser-tests/index.html`);
  await page.waitForFunction(() => window.componentTest);
  await page.evaluate(() => {
    const now = Date.now();
    window.componentTest.renderWheel({
      is_spinning: true, spin_id: 1, spin_duration: 10,
      spin_started_at_ms: now - 3000, spin_server_now_ms: now, spin_received_at_ms: now,
      spin_start_angle: 20, target_angle: 200,
    });
  });
  const timeline = await page.getByRole('img', { name: 'Стрелка', exact: true }).evaluate((image) => {
    const animation = image.parentElement.getAnimations()[0];
    const { duration, iterations, easing } = animation.effect.getTiming();
    const elapsed = animation.currentTime;
    animation.finish();
    return { duration, iterations, easing, elapsed, finished: animation.playState === 'finished' };
  });
  assert.equal(timeline.duration, 10000);
  assert.equal(timeline.iterations, 1);
  assert.equal(timeline.easing, 'cubic-bezier(0, 0, 0.2, 1)');
  assert.ok(timeline.elapsed >= 3000 && timeline.elapsed < 4000);
  assert.equal(timeline.finished, true);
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
    assert.equal(await page.getByRole('region', { name: 'Демонстрационный игровой стол' }).count(), 0);
  }
  assert.deepEqual(errors, []);
});

for (const viewport of [{ width: 390, height: 844 }, { width: 667, height: 375 }]) {
test(`phone ${viewport.width}x${viewport.height}: table and button fit without scrolling`, async (t) => {
  const page = await openDemo(t, { base: '/chgka/', viewport });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  assert.equal(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight), true);
  await page.getByRole('button', { name: 'Вращать', exact: true }).click();
  await page.getByRole('button', { name: 'Остановить', exact: true }).click();
  await page.getByRole('button', { name: 'Вращать', exact: true }).waitFor();
  if (process.env.CHGKA_SCREENSHOT_DIR) {
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({ path: join(process.env.CHGKA_SCREENSHOT_DIR, `demo-phone-${viewport.width}.png`), fullPage: true });
  }
});
}
