import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setupBrowserHarness } from './helpers.mjs';

const openHarness = setupBrowserHarness('/browser-tests/history.html');

function session(id, mode = 'regular') {
  return {
    id, mode, created_at: '2026-10-31T10:00:00Z', status: 'completed',
    score: { znatoki: 6, tv: 4 }, opened_questions: 1,
  };
}

function history({ page = 1, total = 51, sessions = [session('oldest')] } = {}) {
  return {
    ok: true,
    history: {
      sessions, used_questions: [{ question_id: 'old-question', sector: 2, title: 'Ранее сыгранный' }],
      pagination: { page, page_size: 50, total, total_pages: Math.max(1, Math.ceil(total / 50)) },
    },
  };
}

async function reply(page, index, response) {
  await page.evaluate(({ index, response }) => window.componentTest.reply(index, response), { index, response });
}

async function request(page, index) {
  await page.waitForFunction((index) => window.componentTest.requests.length > index, index);
  return page.evaluate((index) => window.componentTest.requests[index], index);
}

test('history reaches the 51st filtered session, full detail and resets page on filter change', async (t) => {
  const page = await openHarness(t);
  assert.deepEqual(await request(page, 0), { event: 'admin_get_game_history', payload: { mode: 'regular', page: 1 } });
  await reply(page, 0, history({ sessions: Array.from({ length: 50 }, (_, i) => session(`newer-${i}`)) }));
  await page.getByText('Страница 1 из 2 · игр: 51', { exact: true }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Назад', exact: true }).isDisabled(), true);
  await page.getByRole('button', { name: 'Далее', exact: true }).click();
  assert.deepEqual((await request(page, 1)).payload, { mode: 'regular', page: 2 });
  await reply(page, 1, history({ page: 2 }));
  await page.getByText('Страница 2 из 2 · игр: 51', { exact: true }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Далее', exact: true }).isDisabled(), true);
  await page.getByRole('button', { name: /счёт 6:4/ }).click();
  assert.deepEqual(await request(page, 2), { event: 'admin_get_game_session', payload: { session_id: 'oldest' } });
  await reply(page, 2, {
    ok: true,
    detail: {
      session: session('oldest'), opened_questions: [],
      events: Array.from({ length: 61 }, (_, i) => ({ sequence_number: i + 1, occurred_at: '2026-10-31T10:00:00Z', display_message: `Событие ${i + 1}` })),
    },
  });
  await page.getByText('Событие 61', { exact: false }).waitFor();
  await page.getByRole('button', { name: 'Тестовые', exact: true }).click();
  assert.deepEqual((await request(page, 3)).payload, { mode: 'debug', page: 1 });
  await reply(page, 3, history({ total: 1, sessions: [session('debug', 'debug')] }));
  assert.equal(await page.getByText('Событие 61', { exact: false }).count(), 0);
  await page.getByText('В обычных играх сыграно уникальных вопросов: 1', { exact: true }).waitFor();
});

test('history ignores older list and detail replies after page navigation', async (t) => {
  const page = await openHarness(t);
  await request(page, 0);
  await page.getByRole('button', { name: 'Обновить', exact: true }).click();
  await request(page, 1);
  await reply(page, 1, history());
  await reply(page, 0, history({ total: 0, sessions: [] }));
  await page.getByText('Страница 1 из 2 · игр: 51', { exact: true }).waitFor();
  await page.getByRole('button', { name: /счёт 6:4/ }).click();
  await request(page, 2);
  await page.getByRole('button', { name: 'Далее', exact: true }).click();
  await request(page, 3);
  await reply(page, 3, history({ page: 2 }));
  await reply(page, 2, { ok: true, detail: { session: session('stale'), opened_questions: [], events: [{ sequence_number: 1, display_message: 'Устаревший журнал' }] } });
  assert.equal(await page.getByText('Устаревший журнал', { exact: false }).count(), 0);
  await page.getByText('Страница 2 из 2 · игр: 51', { exact: true }).waitFor();
});

test('reclassifying the last session follows the server-clamped page', async (t) => {
  const page = await openHarness(t);
  await request(page, 0);
  await reply(page, 0, history());
  await page.getByRole('button', { name: 'Далее', exact: true }).click();
  await request(page, 1);
  await reply(page, 1, history({ page: 2 }));
  await page.getByRole('button', { name: 'Сменить на тестовую', exact: true }).click();
  assert.deepEqual(await request(page, 2), { event: 'admin_set_game_session_mode', payload: { session_id: 'oldest', mode: 'debug' } });
  await reply(page, 2, { ok: true });
  assert.deepEqual((await request(page, 3)).payload, { mode: 'regular', page: 2 });
  await reply(page, 3, history({ page: 1, total: 50 }));
  await page.getByText('Страница 1 из 1 · игр: 50', { exact: true }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Назад', exact: true }).isDisabled(), true);
  await page.getByRole('button', { name: 'Обновить', exact: true }).click();
  assert.deepEqual((await request(page, 4)).payload, { mode: 'regular', page: 1 });
});

test('a late mode-change acknowledgement refreshes the currently selected filter', async (t) => {
  const page = await openHarness(t);
  await request(page, 0);
  await reply(page, 0, history());
  await page.getByRole('button', { name: 'Сменить на тестовую', exact: true }).click();
  await request(page, 1);
  await page.getByRole('button', { name: 'Все', exact: true }).click();
  await request(page, 2);
  await reply(page, 2, history({ total: 56 }));
  await reply(page, 1, { ok: true });
  assert.deepEqual((await request(page, 3)).payload, { mode: 'all', page: 1 });
});
