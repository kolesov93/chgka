import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { createServer } from 'vite';

let server;
let browser;
let origin;
let cacheDirectory;
const socketModule = fileURLToPath(new URL('../src/socket.js', import.meta.url));
const sessionModule = fileURLToPath(new URL('../src/hooks/useGameSession.js', import.meta.url));
const inertHooks = {
  useGameSound: '() => ({ playSound() {}, stopAllSounds() {} })',
  useSocketSoundEvents: '() => {}',
  useSoundFade: '() => 1',
  useDiscussionTimer: '() => ({ discussionRemaining: 42, markTenSecondsNotified() {} })',
};
const sidebarSelector = '[data-testid="host-question-sidebar"]';

before(async () => {
  cacheDirectory = await mkdtemp(join(tmpdir(), 'chgka-host-browser-cache-'));
  server = await createServer({
    root: fileURLToPath(new URL('../', import.meta.url)),
    configLoader: 'runner',
    base: '/',
    cacheDir: cacheDirectory,
    server: { host: '127.0.0.1', port: 0 },
    logLevel: 'error',
    plugins: [{
      name: 'host-layout-isolated-socket',
      enforce: 'pre',
      load(id) {
        const path = id.split('?')[0];
        if (path === sessionModule) return `
          import { useSyncExternalStore } from 'react';
          const subscribe = (listener) => {
            window.addEventListener('host-layout-session', listener);
            return () => window.removeEventListener('host-layout-session', listener);
          };
          export function useGameSession() {
            return useSyncExternalStore(subscribe, () => window.hostLayoutSession);
          }
        `;
        for (const [name, implementation] of Object.entries(inertHooks)) {
          if (path.endsWith('/src/hooks/' + name + '.js')) return `export const ${name} = ${implementation};`;
        }
        if (path !== socketModule) return null;
        // Replace the singleton before its module executes. These component
        // regressions must never create a connection to a live local game.
        return `export const socket = {
          connected: true,
          emit(event, payload, callback) {
            (window.hostLayoutEvents ||= []).push({ event, payload });
            if (typeof callback === 'function') callback({ ok: true });
          },
          on() {}, off() {}, disconnect() {},
        };
        export { authorPhotoAssetUrl, introAuthorPhotoUrl, mediaUrl } from '/src/mediaUrls.js';`;
      },
    }],
  });
  await server.listen();
  origin = `http://127.0.0.1:${server.httpServer.address().port}`;
  browser = await chromium.launch();
});

after(async () => {
  await browser?.close();
  await server?.close();
  if (cacheDirectory) await rm(cacheDirectory, { recursive: true, force: true });
});

async function openHarness(t, viewport, options = {}) {
  const context = await browser.newContext({ viewport });
  const errors = [];
  const backendAttempts = [];
  await context.route(/https?:\/\/(localhost|127\.0\.0\.1):8000\//, async (route) => {
    backendAttempts.push(route.request().url());
    await route.abort();
  });
  await context.routeWebSocket(/wss?:\/\/(localhost|127\.0\.0\.1):8000\//, (socket) => {
    backendAttempts.push(socket.url());
    socket.close();
  });
  const page = await context.newPage();
  page.on('pageerror', (error) => errors.push(error.message));
  t.after(async () => {
    await context.close();
    assert.deepEqual(errors, [], 'browser has no uncaught errors');
    assert.deepEqual(backendAttempts, [], 'component harness never contacts a live backend');
  });
  await page.goto(`${origin}/browser-tests/host-layout.html`);
  await page.waitForFunction(() => window.componentTest);
  await render(page, options);
  await page.getByRole('img', { name: 'Счёт 2:3', exact: true }).waitFor();
  await page.waitForFunction(() => {
    const image = document.querySelector('img[alt="Счёт 2:3"]');
    return image.complete && image.naturalWidth > 0;
  });
  return page;
}

async function render(page, options) {
  await page.evaluate((options) => window.componentTest.render(options), options);
}

async function waitForPosition(page, position) {
  await page.waitForFunction(({ selector, position }) => (
    getComputedStyle(document.querySelector(selector)).position === position
  ), { selector: sidebarSelector, position });
}

async function assertNoHorizontalOverflow(page) {
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
}

async function assertUnscaledText(paragraph, fontSize) {
  assert.equal(await paragraph.evaluate((node) => getComputedStyle(node).fontSize), fontSize);
  assert.deepEqual(await paragraph.evaluate((node) => {
    const scaling = [];
    for (let current = node; current; current = current.parentElement) {
      const style = getComputedStyle(current);
      if (style.transform !== 'none' || Number(style.zoom) !== 1) {
        scaling.push({ tag: current.tagName, transform: style.transform, zoom: style.zoom });
      }
    }
    return scaling;
  }), [], 'question copy and its ancestors are not scaled');
}

async function assertNoPanelScrollContainer(page) {
  const styles = await page.locator(sidebarSelector).evaluate((sidebar) => {
    const nodes = [sidebar, sidebar.querySelector('[data-testid="admin-controls"]')];
    return nodes.map((node) => ({
      overflowY: getComputedStyle(node).overflowY,
      maxHeight: getComputedStyle(node).maxHeight,
      scrollHeight: node.scrollHeight,
      clientHeight: node.clientHeight,
    }));
  });
  for (const style of styles) {
    assert.ok(!['auto', 'scroll', 'hidden', 'clip'].includes(style.overflowY), 'whole panel is not clipped or internally scrolled');
    assert.equal(style.maxHeight, 'none');
    assert.ok(style.scrollHeight <= style.clientHeight + 1);
  }
}

async function screenshot(page, name) {
  if (process.env.CHGKA_SCREENSHOT_DIR) {
    await page.screenshot({ path: join(process.env.CHGKA_SCREENSHOT_DIR, `${name}.png`) });
  }
}

for (const viewport of [{ width: 1366, height: 768 }, { width: 1440, height: 900 }]) {
  test(`desktop ${viewport.width}×${viewport.height}: compact controls fit, stay pinned and preserve question type size`, async (t) => {
    const page = await openHarness(t, viewport);
    const sidebar = page.locator(sidebarSelector);
    await waitForPosition(page, 'sticky');
    const panel = await sidebar.boundingBox();
    const question = await page.getByRole('article', { name: 'Текст вопроса' }).boundingBox();
    assert.ok(panel.width >= 400 && panel.width <= 440, `sidebar width ${panel.width}`);
    assert.ok(question.x + question.width < panel.x, 'question and controls occupy separate columns');
    assert.ok(panel.height <= viewport.height - 32, `panel height ${panel.height} fits the viewport`);
    assert.equal(await page.getByRole('img', { name: 'Счёт 2:3', exact: true }).count(), 1);
    const score = sidebar.getByRole('img', { name: 'Счёт 2:3', exact: true });
    assert.ok((await score.boundingBox()).width <= 140, 'graphical score is compact and inside the right column');
    assert.equal(await page.getByText('Управление Волчком', { exact: true }).count(), 0);
    assert.equal(await page.getByRole('region', { name: 'Журнал игры', exact: true }).count(), 0);
    assert.equal(await page.getByRole('button', { name: /^Игроки/ }).getAttribute('aria-expanded'), 'false');
    assert.match(await page.getByRole('button', { name: /^Игроки/ }).textContent(), /\+ 2 ожидают/);
    const paragraph = page.getByTestId('question-paragraph').first();
    await assertUnscaledText(paragraph, '20px');
    await page.evaluate(() => window.scrollTo(0, 500));
    await page.waitForFunction((selector) => Math.abs(document.querySelector(selector).getBoundingClientRect().top - 16) < 1, sidebarSelector);
    await assertUnscaledText(paragraph, '20px');
    await assertNoHorizontalOverflow(page);
    await assertNoPanelScrollContainer(page);
    await screenshot(page, `host-desktop-${viewport.width}`);
  });
}

test('expanded recovery returns the entire sidebar to normal page flow and collapsing restores sticky', async (t) => {
  const page = await openHarness(t, { width: 1440, height: 900 });
  await waitForPosition(page, 'sticky');
  const recovery = page.getByRole('button', { name: /Восстановление игры/ });
  const personal = page.getByRole('button', { name: /Личные вопросы/ });
  assert.ok((await personal.boundingBox()).y < (await recovery.boundingBox()).y);
  await recovery.click();
  await waitForPosition(page, 'static');
  assert.equal(await recovery.getAttribute('aria-expanded'), 'true');
  assert.ok((await page.locator(sidebarSelector).boundingBox()).height > 900 - 32);
  await assertNoPanelScrollContainer(page);
  const log = page.getByRole('region', { name: 'Журнал игры', exact: true });
  await log.scrollIntoViewIfNeeded();
  const logBox = await log.boundingBox();
  assert.ok(logBox.y >= 0 && logBox.y + logBox.height <= 900, 'lower recovery content is reachable by page scrolling');
  assert.ok(await page.evaluate(() => window.scrollY > 0));
  assert.ok((await page.locator(sidebarSelector).boundingBox()).y < 0, 'long sidebar scrolls with the page');
  await page.getByRole('button', { name: 'Скрыть медиа', exact: true }).click();
  assert.deepEqual(await page.evaluate(() => window.hostLayoutEvents.at(-1)), { event: 'admin_hide_media', payload: undefined });
  await screenshot(page, 'host-recovery-expanded');
  await recovery.click();
  await waitForPosition(page, 'sticky');
  assert.equal(await log.count(), 0);
  await page.evaluate(() => window.scrollTo(0, 500));
  await page.waitForFunction((selector) => Math.abs(document.querySelector(selector).getBoundingClientRect().top - 16) < 1, sidebarSelector);
});

test('media growth and viewport resizing recompute whether the full panel can stick', async (t) => {
  const page = await openHarness(t, { width: 1440, height: 900 });
  await waitForPosition(page, 'sticky');
  await render(page, { mediaHeight: 680 });
  await waitForPosition(page, 'static');
  await assertNoPanelScrollContainer(page);
  await page.evaluate(() => window.scrollTo(0, 500));
  assert.ok((await page.locator(sidebarSelector).boundingBox()).y < 0);
  await page.getByRole('button', { name: /Восстановление игры/ }).scrollIntoViewIfNeeded();
  const lowerControl = await page.getByRole('button', { name: /Восстановление игры/ }).boundingBox();
  assert.ok(lowerControl.y >= 0 && lowerControl.y + lowerControl.height <= 900);
  await render(page, { mediaHeight: 120 });
  await waitForPosition(page, 'sticky');
  await page.setViewportSize({ width: 1440, height: 480 });
  await waitForPosition(page, 'static');
  await page.setViewportSize({ width: 1440, height: 900 });
  await waitForPosition(page, 'sticky');
  await page.setViewportSize({ width: 1920, height: 1080 });
  assert.equal(await page.locator(sidebarSelector).evaluate((node) => node.parentElement.getBoundingClientRect().width), 1440);
});

test('narrow 960×720 layout has no horizontal overflow, no sticky panel and unchanged question font', async (t) => {
  const page = await openHarness(t, { width: 960, height: 720 });
  await waitForPosition(page, 'static');
  const question = await page.getByRole('article', { name: 'Текст вопроса' }).boundingBox();
  const sidebar = await page.locator(sidebarSelector).boundingBox();
  assert.ok(sidebar.y >= question.y + question.height, 'narrow layout stacks the sidebar after the question');
  await assertUnscaledText(page.getByTestId('question-paragraph').first(), '20px');
  await assertNoHorizontalOverflow(page);
  await assertNoPanelScrollContainer(page);
  await page.getByRole('button', { name: /Восстановление игры/ }).scrollIntoViewIfNeeded();
  const lowerControl = await page.getByRole('button', { name: /Восстановление игры/ }).boundingBox();
  assert.ok(lowerControl.y >= 0 && lowerControl.y + lowerControl.height <= 720);
  await screenshot(page, 'host-narrow-960');
  await page.setViewportSize({ width: 1440, height: 900 });
  await waitForPosition(page, 'sticky');
});

test('roster starts collapsed with its pending count while respondent buttons remain in the main controls', async (t) => {
  const page = await openHarness(t, { width: 1440, height: 900 }, { phase: 'TEAM_ANSWER' });
  const roster = page.getByRole('button', { name: /^Игроки/ });
  assert.equal(await roster.getAttribute('aria-expanded'), 'false');
  assert.match(await roster.textContent(), /Игроки \(2\).*\+ 2 ожидают/s);
  assert.equal(await page.getByRole('button', { name: 'Пустить', exact: true }).count(), 0);
  const phaseControls = page.getByTestId('host-phase-controls');
  assert.equal(await phaseControls.getByRole('button', { name: 'Анна', exact: true }).isVisible(), true);
  await phaseControls.getByRole('button', { name: 'Анна', exact: true }).click();
  assert.deepEqual(await page.evaluate(() => window.hostLayoutEvents.at(-1)), {
    event: 'admin_select_respondent', payload: { participant_id: 'anna' },
  });
  await roster.click();
  assert.equal(await roster.getAttribute('aria-expanded'), 'true');
  await page.getByRole('button', { name: 'Пустить', exact: true }).click();
  assert.deepEqual(await page.evaluate(() => window.hostLayoutEvents.at(-1)), {
    event: 'admin_approve', payload: { group_id: 'pending' },
  });
  await roster.click();
  assert.equal(await phaseControls.getByRole('button', { name: 'Анна', exact: true }).isVisible(), true);
  for (const phase of ['QUESTION_READING', 'DISCUSSION', 'TEAM_ANSWER', 'POST_ROUND']) {
    await render(page, { phase });
    assert.equal(await page.getByText('Управление Волчком', { exact: true }).count(), 0, `wheel hidden during ${phase}`);
  }
  await render(page, { phase: 'PRE_ROUND' });
  assert.equal(await page.getByText('Управление Волчком', { exact: true }).isVisible(), true);
  assert.equal(await page.getByRole('button', { name: /Случайный выбор/ }).isEnabled(), true);
});

for (const viewport of [{ width: 1366, height: 768 }, { width: 1440, height: 900 }]) {
  test(`real App ${viewport.width}×${viewport.height}: author preview, score and phase controls compose in the right column`, async (t) => {
    const page = await openHarness(t, viewport);
    await page.evaluate(() => window.componentTest.renderApp());
    const sidebar = page.locator(sidebarSelector);
    const mediaPanel = sidebar.getByRole('region', { name: 'Медиапульт', exact: true });
    await mediaPanel.getByRole('button', { name: 'Показать автора', exact: true }).waitFor();
    await page.waitForFunction(() => {
      const images = [...document.querySelectorAll('[data-testid="host-question-sidebar"] img')];
      return images.length >= 2 && images.every((image) => image.complete && image.naturalWidth > 0);
    });
    const height = (await sidebar.boundingBox()).height;
    t.diagnostic(`Real App sidebar: ${Math.round(height)}px, viewport available: ${viewport.height - 32}px`);
    assert.ok(height <= viewport.height - 32, `default author preview, resources and controls fit without scaling: ${height}px`);
    await waitForPosition(page, 'sticky');
    assert.equal(await page.getByRole('img', { name: 'Счёт 2:3', exact: true }).count(), 1);
    assert.equal(await sidebar.getByRole('img', { name: 'Счёт 2:3', exact: true }).count(), 1);
    assert.equal(await mediaPanel.count(), 1);
    assert.equal(await page.getByRole('main', { name: 'Текст вопроса', exact: true }).getByRole('region', { name: 'Медиапульт', exact: true }).count(), 0);
    assert.equal(await sidebar.getByRole('button', { name: 'Начать обсуждение', exact: true }).isVisible(), true);
    assert.match(await sidebar.getByRole('button', { name: /^Игроки/ }).textContent(), /Игроки \(6\).*\+ 2 ожидают/s);
    await sidebar.getByText('Доп. минуты: 2', { exact: true }).waitFor();
    const paragraph = page.getByTestId('actual-question-paragraph').first();
    await assertUnscaledText(paragraph, '14px');
    assert.equal(await page.getByText('Управление Волчком', { exact: true }).count(), 0);
    await assertNoHorizontalOverflow(page);
    await assertNoPanelScrollContainer(page);
    await screenshot(page, `host-real-app-${viewport.width}`);
    await page.evaluate(() => window.scrollTo(0, 500));
    await page.waitForFunction((selector) => Math.abs(document.querySelector(selector).getBoundingClientRect().top - 16) < 1, sidebarSelector);
    const pinned = await sidebar.boundingBox();
    assert.ok(pinned.y + pinned.height <= viewport.height - 16, 'entire pinned control panel remains inside the viewport');
    await screenshot(page, `host-real-app-${viewport.width}-pinned`);
    await page.getByRole('button', { name: /Восстановление игры/ }).scrollIntoViewIfNeeded();
    await screenshot(page, `host-real-app-${viewport.width}-lower-controls`);
    await page.evaluate(() => window.componentTest.renderApp({ phase: 'DISCUSSION' }));
    await sidebar.getByRole('button', { name: 'Ответ команды', exact: true }).waitFor();
    assert.equal(await mediaPanel.getByRole('button', { name: 'Показать автора', exact: true }).count(), 0);
    await assertUnscaledText(paragraph, '14px');
    await page.setViewportSize({ width: 960, height: 720 });
    await waitForPosition(page, 'static');
    await assertNoHorizontalOverflow(page);
    await assertUnscaledText(paragraph, '14px');
    await page.getByRole('button', { name: /Восстановление игры/ }).scrollIntoViewIfNeeded();
    if (viewport.width === 1440) await screenshot(page, 'host-real-app-narrow-960');
  });
}
