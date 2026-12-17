import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setupBrowserHarness } from './helpers.mjs';

const openHarness = setupBrowserHarness('/browser-tests/host-media.html');
const image = '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600"><rect width="800" height="600" fill="steelblue"/></svg>';
const wav = Buffer.alloc(44 + 16000 * 30);
wav.write('RIFF', 0); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8);
wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(16000, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34);
wav.write('data', 36); wav.writeUInt32LE(wav.length - 44, 40);

async function open(t) {
  const page = await openHarness(t);
  await page.route('**/media/**', (route) => route.fulfill(route.request().url().includes('image')
    ? { contentType: 'image/svg+xml', body: image }
    : { contentType: 'audio/wav', body: wav }));
  await page.evaluate(() => {
    window.componentTest.autoResolve(true);
    window.componentTest.update({ questionKey: 'first:ready' });
  });
  return page;
}

test('inline thumbnails only select a compact private preview; enlarged dialog restores focus', async (t) => {
  const page = await open(t);
  await page.getByRole('button', { name: 'Выбрать изображение Схема вопроса', exact: true }).click();
  const preview = page.getByTestId('private-media-preview');
  await preview.getByText('Схема вопроса', { exact: false }).waitFor();
  assert.equal(await page.evaluate(() => window.componentTest.requests.some((item) => item.event === 'admin_share_media')), false);
  assert.ok((await preview.locator('img').boundingBox()).height <= 140);
  const enlarge = preview.getByRole('button', { name: 'Увеличить изображение Схема вопроса', exact: true });
  await enlarge.click();
  await page.getByRole('dialog').waitFor();
  await page.keyboard.press('Escape');
  assert.equal(await page.getByRole('dialog').count(), 0);
  assert.equal(await enlarge.evaluate((element) => element === document.activeElement), true);
  await enlarge.click();
  await page.getByRole('button', { name: 'Закрыть изображение', exact: true }).click();
  assert.equal(await enlarge.evaluate((element) => element === document.activeElement), true);
});

for (const type of ['audio', 'video']) {
  test(`broadcast ${type} survives preview changes, all question phases, volume and ended reporting`, async (t) => {
    const page = await open(t);
    await page.evaluate((mediaType) => window.componentTest.update({
      sharedMedia: { media_id: `broadcast-${mediaType}`, type: mediaType, name: 'Эфир', playback_state: 'playing', position_ms: 0, playback_generation: 7, has_next: true },
    }), type);
    await page.waitForFunction(() => document.querySelector('[data-testid="broadcast-media"] audio, [data-testid="broadcast-media"] video')?.readyState >= 2);
    await page.getByTestId('broadcast-media').locator(type).evaluate((element) => { element.dataset.instance = 'original'; });
    await page.getByRole('button', { name: 'Выбрать изображение Схема вопроса', exact: true }).click();
    await page.locator('[data-media-ref="question-video"]').click();
    await page.getByTestId('private-media-preview').getByText('Превью выбрано.', { exact: false }).waitFor();
    for (const phase of ['DISCUSSION', 'TEAM_ANSWER', 'POST_ROUND']) {
      await page.evaluate((nextPhase) => {
        window.componentTest.update({ phase: nextPhase });
        window.componentTest.updateQuestion({});
      }, phase);
      assert.equal(await page.locator('audio, video').count(), 1);
      assert.equal(await page.getByTestId('broadcast-media').locator(type).getAttribute('data-instance'), 'original');
      assert.equal(await page.getByTestId('broadcast-media').locator(type).evaluate((element) => element.volume), 0.23);
      assert.equal(await page.evaluate(() => window.componentTest.snapshot().selected.media_ref), 'question-video');
    }
    await page.evaluate(() => window.componentTest.update({ volume: 0 }));
    assert.equal(await page.locator(type).evaluate((element) => element.volume), 0);
    await page.locator(type).dispatchEvent('ended');
    const ended = await page.evaluate(() => window.componentTest.requests.filter((item) => item.event === 'admin_media_ended'));
    assert.deepEqual(ended.at(-1).payload, { media_id: `broadcast-${type}`, playback_generation: 7 });
    assert.ok((await page.evaluate(() => window.componentTest.playVolumes)).every((value) => value === 0.23));
    await page.getByRole('button', { name: 'Следующее медиа', exact: true }).click();
    const next = await page.evaluate(() => window.componentTest.requests.at(-1));
    assert.deepEqual(next, { event: 'admin_share_next_media', payload: { expected_media_id: `broadcast-${type}` } });
    await page.getByRole('button', { name: 'Скрыть', exact: true }).click();
    assert.equal(await page.evaluate(() => window.componentTest.requests.at(-1).event), 'admin_hide_media');
  });
}

test('answer publication requires inline confirmation and changing part clears previews and stale responses', async (t) => {
  const page = await open(t);
  await page.getByRole('button', { name: 'Выбрать изображение Схема ответа', exact: true }).click();
  await page.getByRole('button', { name: 'Показать игрокам', exact: true }).click();
  await page.getByRole('alert').waitFor();
  assert.equal(await page.evaluate(() => window.componentTest.requests.some((item) => item.event === 'admin_share_media')), false);
  await page.getByRole('button', { name: 'Всё равно показать', exact: true }).click();
  assert.deepEqual(await page.evaluate(() => window.componentTest.requests.at(-1)), { event: 'admin_share_media', payload: { media_id: 'answer-image-token' } });
  await page.evaluate(() => window.componentTest.autoResolve(false));
  await page.locator('[data-media-ref="question-audio"]').click();
  const stale = await page.evaluate(() => window.componentTest.pendingCount() - 1);
  await page.evaluate(() => {
    window.componentTest.update({ questionKey: 'first:1' });
    window.componentTest.replyLast('admin_resolve_media', window.componentTest.responseFor('answer-image', { media_id: 'new-part-answer-image' }));
  });
  await page.evaluate((index) => window.componentTest.reply(index, window.componentTest.responseFor('question-audio', { media_id: 'old-audio' })), stale);
  const snapshot = await page.evaluate(() => window.componentTest.snapshot());
  assert.equal(snapshot.selected, null);
  assert.equal(snapshot.pending, null);
  assert.equal(snapshot.resolved['question-image'], undefined);
  assert.equal(snapshot.resolved['answer-image'].preview.media_id, 'new-part-answer-image');
});

test('out-of-order private resolves cannot replace the most recent selection', async (t) => {
  const page = await open(t);
  await page.evaluate(() => window.componentTest.autoResolve(false));
  await page.locator('[data-media-ref="question-audio"]').click();
  const oldRequest = await page.evaluate(() => window.componentTest.pendingCount() - 1);
  await page.getByRole('button', { name: 'Выбрать изображение Схема вопроса', exact: true }).click();
  await page.evaluate((index) => window.componentTest.reply(index, window.componentTest.responseFor('question-audio')), oldRequest);
  assert.equal(await page.evaluate(() => window.componentTest.snapshot().selected.media_ref), 'question-image');
  await page.evaluate(() => window.componentTest.update({ adminQuestion: null }));
  assert.deepEqual(await page.evaluate(() => window.componentTest.snapshot()), { selected: null, resolved: {}, pending: null });
});

test('reopening the same question refreshes revoked image tokens and ignores prior resolves', async (t) => {
  const page = await open(t);
  await page.getByRole('button', { name: 'Выбрать изображение Схема вопроса', exact: true }).click();
  await page.evaluate(() => window.componentTest.autoResolve(false));
  await page.locator('[data-media-ref="question-audio"]').click();
  const stale = await page.evaluate(() => window.componentTest.pendingCount() - 1);
  await page.evaluate(() => window.componentTest.updateQuestion({}));
  assert.equal(await page.getByRole('button', { name: 'Обновление медиа…', exact: true }).isDisabled(), true);
  await page.evaluate((index) => {
    window.componentTest.reply(index, window.componentTest.responseFor('question-audio'));
    window.componentTest.tokenSuffix('recovered-token');
    window.componentTest.replyMedia('question-image');
    window.componentTest.replyMedia('answer-image');
  }, stale);
  await page.waitForFunction(() => window.componentTest.snapshot().selected?.media_id === 'question-image-recovered-token');
  assert.match(await page.getByTestId('private-media-preview').locator('img').getAttribute('src'), /question-image-recovered-token$/);
  assert.match(await page.getByRole('button', { name: 'Выбрать изображение Схема ответа', exact: true }).locator('img').getAttribute('src'), /answer-image-recovered-token$/);
  await page.getByRole('button', { name: 'Показать игрокам', exact: true }).click();
  assert.deepEqual(await page.evaluate(() => window.componentTest.requests.at(-1)), { event: 'admin_share_media', payload: { media_id: 'question-image-recovered-token' } });
});

test('same-question recovery refreshes selected private AV without creating a broadcast player', async (t) => {
  const page = await open(t);
  await page.locator('[data-media-ref="question-audio"]').click();
  await page.evaluate(() => {
    window.componentTest.tokenSuffix('recovered-token');
    window.componentTest.updateQuestion({});
  });
  await page.waitForFunction(() => window.componentTest.snapshot().selected?.media_id === 'question-audio-recovered-token');
  assert.equal(await page.locator('audio').count(), 1);
  assert.equal(await page.getByTestId('broadcast-media').locator('audio').count(), 0);
  await page.getByRole('button', { name: 'Показать игрокам', exact: true }).click();
  assert.equal(await page.evaluate(() => window.componentTest.requests.at(-1).payload.media_id), 'question-audio-recovered-token');
});

test('next-media acknowledgement cannot restore a preview after the broadcast was hidden', async (t) => {
  const page = await open(t);
  await page.evaluate(() => window.componentTest.update({
    sharedMedia: { media_id: 'broadcast-audio', type: 'audio', playback_state: 'paused', position_ms: 0, playback_generation: 1, has_next: true },
  }));
  await page.getByRole('button', { name: 'Следующее медиа', exact: true }).click();
  await page.evaluate(() => {
    window.componentTest.update({ sharedMedia: null });
    window.componentTest.replyLast('admin_share_next_media', window.componentTest.responseFor('question-image', { media_id: 'revoked-next-image' }));
  });
  assert.equal(await page.evaluate(() => window.componentTest.snapshot().selected), null);
});

test('default reading author console remains compact', async (t) => {
  const page = await open(t);
  await page.evaluate(() => window.componentTest.updateQuestion({
    author_media: { media_id: 'author', type: 'image', name: 'Автор', presentation_kind: 'author', author_name: 'Автор примера', author_city: 'Москва', has_photo: false },
  }));
  await page.getByRole('button', { name: 'Показать автора', exact: true }).waitFor();
  const panel = await page.getByRole('region', { name: 'Медиапульт', exact: true }).boundingBox();
  assert.ok(panel.height <= 220, `Author panel height ${panel.height}`);
});

test('author stays reading-only, sector 13 uses its special image, and blackbox stays in media controls', async (t) => {
  const page = await open(t);
  await page.evaluate(() => window.componentTest.updateQuestion({
    sector: 13, blackbox: true,
    author_media: { media_id: 'author', type: 'image', name: 'Автор', presentation_kind: 'author', author_asset: 'sector13', author_name: 'Не выводить подпись' },
  }));
  assert.match(await page.getByTestId('private-media-preview').locator('img').getAttribute('src'), /images\/intro\/13\.png/);
  assert.equal(await page.getByTestId('private-media-preview').getByText('Не выводить подпись', { exact: true }).count(), 0);
  await page.getByRole('button', { name: 'Показать автора', exact: true }).click();
  assert.equal(await page.evaluate(() => window.componentTest.requests.at(-1).payload.media_id), 'author');
  assert.equal(await page.getByRole('region', { name: 'Текст вопроса', exact: true }).getByRole('button', { name: 'Запустить музыку' }).count(), 0);
  await page.getByRole('button', { name: 'Запустить музыку', exact: true }).click();
  assert.equal(await page.evaluate(() => window.componentTest.requests.at(-1).event), 'admin_start_blackbox');
  await page.evaluate(() => window.componentTest.update({ blackbox: { started_at_ms: Date.now(), server_now_ms: Date.now(), playback_generation: 8 } }));
  assert.equal(await page.getByRole('button', { name: 'Сначала завершите чёрный ящик', exact: true }).isDisabled(), true);
  await page.getByRole('button', { name: 'Остановить чёрный ящик', exact: true }).click();
  assert.deepEqual(await page.evaluate(() => window.componentTest.requests.at(-1)), { event: 'admin_stop_blackbox', payload: { playback_generation: 8 } });
  await page.evaluate(() => window.componentTest.update({ phase: 'DISCUSSION', blackbox: null }));
  assert.equal(await page.getByRole('button', { name: 'Автор', exact: true }).count(), 0);
  assert.equal(await page.evaluate(() => window.componentTest.snapshot().selected), null);
  assert.equal(await page.getByRole('button', { name: 'Запустить музыку', exact: true }).isDisabled(), true);
});

test('reading reminders require public image and AV playback confirmation and isolate the answer', async (t) => {
  const page = await open(t);
  const reminder = page.locator('aside').getByRole('status');
  const action = (name) => page.getByRole('button', { name, exact: true });
  const last = () => page.evaluate(() => window.componentTest.requests.at(-1));
  const broadcast = (sharedMedia) => page.evaluate((value) => window.componentTest.update({ sharedMedia: value }), sharedMedia);
  await action('Выбрать изображение Схема ответа').click();
  await action('Показать изображение').click();
  assert.deepEqual(await last(), { event: 'admin_share_media', payload: { media_id: 'question-image-token' } });
  assert.match(await reminder.textContent(), /изображение/, 'even the share request is not a public state update');
  await broadcast({ type: 'image', media_id: 'question-image-token' });
  assert.doesNotMatch(await reminder.textContent(), /изображение/);
  await broadcast(null);
  await action('Открыть аудио').click();
  await action('Показать аудио').click();
  const audio = { type: 'audio', media_id: 'question-audio-token', playback_state: 'stopped', playback_generation: 0 };
  await broadcast(audio);
  await action('Запустить аудио').click();
  assert.equal((await last()).event, 'admin_play_media');
  assert.match(await reminder.textContent(), /аудио/);
  await broadcast({ ...audio, playback_state: 'playing', playback_generation: 1, started_at_ms: Date.now() });
  await broadcast(null);
  assert.doesNotMatch(await reminder.textContent(), /аудио|изображение/);
  await page.evaluate(() => window.componentTest.update({ phase: 'DISCUSSION' }));
  assert.equal(await reminder.count(), 0);
  await page.evaluate(() => window.componentTest.update({ phase: 'TEAM_ANSWER' }));
  assert.equal(await reminder.count(), 0, 'no early suggestion to publish an answer');
  await page.evaluate(() => window.componentTest.update({ phase: 'POST_ROUND' }));
  assert.match(await reminder.textContent(), /Ответ, изображение/);
  await action('Показать изображение').click();
  assert.deepEqual(await last(), { event: 'admin_share_media', payload: { media_id: 'answer-image-token' } });
});

test('rejoining an active recording restores its reading check without selecting or replaying it', async (t) => {
  const page = await open(t);
  await page.evaluate(() => {
    // Simulate the real reconnect order. Public state arrives before the
    // private question, with an opaque media_id and no filename or media_ref.
    window.componentTest.update({ questionKey: 'reconnected' });
    window.componentTest.update({
      sharedMedia: {
        type: 'audio', media_id: 'question-audio-token', playback_state: 'playing',
        playback_generation: 1, started_at_ms: Date.now(), server_now_ms: Date.now(),
      },
    });
    window.componentTest.updateQuestion({});
  });
  const reminder = page.locator('aside').getByRole('status');
  assert.doesNotMatch(await reminder.textContent(), /аудио/);
  assert.match(await reminder.textContent(), /изображение.*видео/);
  assert.equal(await page.evaluate(() => window.componentTest.snapshot().selected), null);
  assert.equal(await page.locator('audio,video').count(), 1);
  assert.equal(await page.evaluate(() => window.componentTest.requests.some(
    ({ event }) => event === 'admin_share_media' || event === 'admin_play_media',
  )), false);
});
