import test from 'node:test';
import assert from 'node:assert/strict';

import { createCachedAudioObjectUrl } from './audioCache.js';


test('audio preload uses the HTTP cache and returns an object URL', async () => {
  const calls = [];
  const blob = { type: 'audio/mpeg' };
  const result = await createCachedAudioObjectUrl(
    '/sounds/wheel.mp3?v=release',
    async (...args) => {
      calls.push(args);
      return { ok: true, blob: async () => blob };
    },
    value => {
      assert.equal(value, blob);
      return 'blob:wheel';
    },
  );

  assert.equal(result, 'blob:wheel');
  assert.deepEqual(calls, [[
    '/sounds/wheel.mp3?v=release',
    { cache: 'force-cache' },
  ]]);
});


test('audio preload rejects an unsuccessful response', async () => {
  await assert.rejects(
    () => createCachedAudioObjectUrl(
      '/sounds/missing.mp3',
      async () => ({ ok: false, status: 404 }),
      () => 'blob:unused',
    ),
    /HTTP 404/,
  );
});
