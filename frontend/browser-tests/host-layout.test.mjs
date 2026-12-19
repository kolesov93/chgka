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

// Simulate the independent public and private snapshots, including duplicate
// admin_question packets and recovery that reopens the same sector.
async function updateHostQuestion(page, { state, round, question } = {}) {
  await page.evaluate(({ state, round, question }) => {
    const session = window.hostLayoutSession;
    window.hostLayoutSession = {
      ...session,
      gameState: {
        ...session.gameState, ...state,
        round: { ...session.gameState.round, ...round },
      },
      adminQuestion: { ...session.adminQuestion, ...question },
    };
    window.dispatchEvent(new Event('host-layout-session'));
  }, { state, round, question });
}

test('host intro scrolls the speech without moving controls or preview and keeps the reading position across slides', async (t) => {
  const page = await openHarness(t, { width: 1366, height: 768 });
  await page.evaluate(() => window.componentTest.renderApp({
    phase: 'INTRO', intro: { slide_index: 0, authors: [] },
    introHtml: '<p>Текст длинного вступления.</p>'.repeat(80) + '<p>Конец вступления</p>',
  }));
  const script = page.getByTestId('host-intro-script');
  const panel = page.getByTestId('host-intro-console');
  const preview = panel.getByTestId('host-intro-preview');
  const next = panel.getByRole('button', { name: 'Показать авторов сектора 1', exact: true });
  await preview.getByRole('img', { name: 'Стартовый слайд' }).waitFor();
  await preview.locator('img').evaluate((image) => image.decode());
  const left = await script.boundingBox();
  const control = await next.boundingBox();
  const slide = await preview.boundingBox();
  assert.ok(left.x + left.width <= control.x && left.x + left.width <= slide.x);
  assert.ok(control.y >= 0 && control.y + control.height <= slide.y);
  assert.ok(slide.y + slide.height <= 768, 'the entire preview fits below the controls');
  assert.match(await script.evaluate((node) => getComputedStyle(node).overflowY), /^(auto|scroll)$/);
  await script.getByText('Конец вступления').scrollIntoViewIfNeeded();
  const position = await script.evaluate((node) => node.scrollTop);
  assert.ok(position > 0);
  assert.equal(await page.evaluate(() => window.scrollY), 0);
  assert.deepEqual(await next.boundingBox(), control);
  assert.deepEqual(await preview.boundingBox(), slide);
  await next.click();
  assert.deepEqual(await page.evaluate(() => window.hostLayoutEvents.at(-1)), {
    event: 'admin_advance_intro', payload: { expected_slide: 0 },
  });
  for (const [sector, count] of [[1, 1], [2, 3]]) {
    const authors = Array.from({ length: count }, (_, i) => ({
      sector, slot: i + 1, name: `Автор ${i + 1}`, city: 'Город',
    }));
    await updateHostQuestion(page, { state: { intro: { slide_index: sector, authors } } });
    await preview.getByText(`Автор ${count} (Город)`, { exact: true }).waitFor();
    assert.equal(await preview.locator('img').count(), count);
    assert.deepEqual(await preview.boundingBox(), slide);
    assert.equal(await script.evaluate((node) => node.scrollTop), position);
  }
  await assertNoHorizontalOverflow(page);
  await screenshot(page, 'host-intro-1366');

  await page.setViewportSize({ width: 960, height: 640 });
  await assertNoHorizontalOverflow(page);
  await script.getByText('Конец вступления').scrollIntoViewIfNeeded();
  assert.equal(await page.evaluate(() => window.scrollY), 0);
  const currentLabel = panel.getByText('Авторы сектора 2 из 12', { exact: true });
  assert.ok(await currentLabel.evaluate((node) => node.scrollWidth <= node.clientWidth));
  const smallSlide = await preview.boundingBox();
  assert.ok(smallSlide.y + smallSlide.height <= 640);
  await screenshot(page, 'host-intro-960');
  await updateHostQuestion(page, { state: { phase: 'PRE_ROUND', intro: null } });
  await page.getByText('Управление Волчком', { exact: true }).waitFor();
  assert.equal(await script.count(), 0);
  assert.equal(await panel.count(), 0);
});

test('superblitz reading waits for the selected player, keeps the text still and never repeats the introduction', async (t) => {
  const page = await openHarness(t, { width: 1366, height: 768 });
  await page.evaluate(() => window.componentTest.renderApp({ questionParagraphs: 1 }));
  const common = { kind: 'superblitz', part_index: 0 };
  await updateHostQuestion(page, {
    round: common,
    question: {
      ...common, round_lead_in_html: '<p>Общий текст</p>', intro_html: '<p>Начало</p>',
      lead_in_html: '<p>Текст части</p>', comment_html: '<p>Разбор</p>',
    },
  });
  const current = page.locator('[aria-current="step"]');
  const advance = page.getByRole('button', { name: 'Прочитал →', exact: true });
  const text = page.getByTestId('actual-question-paragraph');
  assert.match(await current.textContent(), /Участник суперблица/);
  await current.getByRole('button', { name: 'Анна', exact: true }).click();
  assert.equal(await advance.count(), 0, 'a socket request alone is not a selection');
  await updateHostQuestion(page, { round: { respondent: { participant_id: 'anna', name: 'Анна' } } });
  const y = await text.evaluate((node) => node.offsetTop);
  for (const title of ['Подводка к суперблицу', 'Вступление', 'Подводка', 'Вопрос']) {
    assert.equal(await current.locator('h3').textContent(), title);
    await advance.click();
    await updateHostQuestion(page);
    assert.equal(await text.evaluate((node) => node.offsetTop), y);
  }
  assert.equal(await page.getByText('✓ Прочитано', { exact: true }).count(), 4);
  await updateHostQuestion(page, { state: { phase: 'TEAM_ANSWER' } });
  assert.equal(await current.locator('h3').textContent(), 'Ответ');
  assert.equal(await advance.count(), 0, 'team answer is not yet a review');
  await updateHostQuestion(page, { state: { phase: 'POST_ROUND' } });
  assert.equal(await current.locator('h3').textContent(), 'Ответ');
  await advance.click();
  assert.equal(await current.locator('h3').textContent(), 'Комментарий');
  for (const part_index of [1, 2]) {
    await updateHostQuestion(page, { state: { phase: 'QUESTION_READING' }, round: { part_index } });
    assert.equal(await advance.count(), 0, 'old private content is hidden until it matches the new part');
    await updateHostQuestion(page, { question: { part_index } });
    assert.equal(await current.locator('h3').textContent(), 'Подводка');
    assert.equal(await page.getByText('Общий текст').count(), 0);
    assert.equal(await page.getByText('Начало', { exact: true }).count(), 0);
    await advance.click();
  }
  await assertNoHorizontalOverflow(page);
});

test('unread lead-ins are advisory and reopening the same question resets local progress', async (t) => {
  const page = await openHarness(t, { width: 1366, height: 768 });
  await page.evaluate(() => window.componentTest.renderApp({ questionParagraphs: 1 }));
  await updateHostQuestion(page, { question: { lead_in_html: '<p>Перед вопросом</p>' } });
  const controls = page.getByTestId('host-phase-controls');
  assert.match(await controls.getByRole('status').textContent(), /Подводка, Вопрос/);
  await controls.getByRole('button', { name: 'Всё равно начать' }).click();
  assert.equal(await page.evaluate(() => window.hostLayoutEvents.at(-1).event), 'admin_start_discussion');
  assert.equal(await page.getByRole('dialog').count(), 0);
  await page.getByRole('button', { name: 'Прочитал →' }).click();
  const current = page.locator('[aria-current="step"] h3');
  assert.equal(await current.textContent(), 'Вопрос');
  await updateHostQuestion(page, { state: { timer: { generation: 2 } } });
  assert.equal(await current.textContent(), 'Подводка');
});

test('host selects spin duration in lobby or before a round independently of journal mode', async (t) => {
  const page = await openHarness(t, { width: 1366, height: 768 });
  const show = (phase, spinMode, spinning = false) => page.evaluate(
    (options) => window.componentTest.renderApp(options), { phase, spinMode, spinning },
  );
  const control = page.getByRole('combobox', { name: /Время вращения/ });
  await show('LOGIN', 'tv');
  assert.equal(await control.inputValue({ timeout: 5000 }), 'tv');
  await control.selectOption('short');
  await show('PRE_ROUND', 'short');
  assert.equal(await control.inputValue({ timeout: 5000 }), 'short');
  await control.selectOption('tv');
  assert.deepEqual(await page.evaluate(() => window.hostLayoutEvents.filter(({event}) => event === 'admin_set_spin_mode')), [
    { event: 'admin_set_spin_mode', payload: { mode: 'short' } },
    { event: 'admin_set_spin_mode', payload: { mode: 'tv' } },
  ]);
  await show('PRE_ROUND', 'tv', true);
  assert.equal(await control.isDisabled(), true);
  await show('QUESTION_READING', 'tv');
  assert.equal(await control.count(), 0);
});
