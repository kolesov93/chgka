import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before } from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { createServer } from 'vite';

export function setupBrowserHarness(pagePath = '/browser-tests/index.html') {
  let server;
  let browser;
  let origin;
  let cacheDirectory;

  before(async () => {
    cacheDirectory = await mkdtemp(join(tmpdir(), 'chgka-browser-cache-'));
    server = await createServer({
      root: fileURLToPath(new URL('../', import.meta.url)),
      base: '/',
      cacheDir: cacheDirectory,
      server: { host: '127.0.0.1', port: 0 },
      logLevel: 'error',
    });
    await server.listen();
    origin = `http://127.0.0.1:${server.httpServer.address().port}`;
    browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  });

  after(async () => {
    await browser?.close();
    await server?.close();
    if (cacheDirectory) await rm(cacheDirectory, { recursive: true, force: true });
  });

  return async function openHarness(t) {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    t.after(async () => {
      await page.close();
      assert.deepEqual(errors, []);
    });
    await page.goto(`${origin}${pagePath}`);
    await page.waitForFunction(() => window.componentTest);
    return page;
  };
}
