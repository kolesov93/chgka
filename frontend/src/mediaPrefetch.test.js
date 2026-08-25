import assert from 'node:assert/strict';
import test from 'node:test';

import {
  beginIntroAuthorMediaPrefetch,
  markIntroBoundaryReady,
  mediaPrefetchSnapshot,
  queueAuthorMediaPrefetch,
  resetMediaPrefetch,
  startAuthorMediaPrefetch,
  startRoundMediaPrefetch,
} from './mediaPrefetch.js';


function response(bytes = 4) {
  return {
    ok: true,
    status: 200,
    arrayBuffer: async () => new ArrayBuffer(bytes),
  };
}


test('author prefetch reads every body with bounded concurrency', async () => {
  resetMediaPrefetch();
  let active = 0;
  let maximum = 0;
  const fetchImpl = async () => {
    active += 1;
    maximum = Math.max(maximum, active);
    await new Promise((resolve) => setTimeout(resolve, 1));
    active -= 1;
    return response();
  };

  await startAuthorMediaPrefetch(
    [
      { asset_id: 'one', bytes: 10 },
      { asset_id: 'two', bytes: 20 },
      { asset_id: 'three', bytes: 30 },
    ],
    { fetchImpl, concurrency: 2 },
  );

  const snapshot = mediaPrefetchSnapshot().author;
  assert.equal(maximum, 2);
  assert.equal(snapshot.status, 'ready');
  assert.equal(snapshot.ready, 3);
  assert.equal(snapshot.ready_bytes, 60);
});


test('queued authors wait until the intro boundary image is ready', async () => {
  resetMediaPrefetch();
  beginIntroAuthorMediaPrefetch();
  let requests = 0;
  const fetchImpl = async () => {
    requests += 1;
    return response();
  };

  assert.equal(queueAuthorMediaPrefetch(
    [{ asset_id: 'one', bytes: 10 }],
    { fetchImpl },
  ), null);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(requests, 0);

  await markIntroBoundaryReady();
  assert.equal(requests, 1);
  assert.equal(mediaPrefetchSnapshot().author.status, 'ready');
});


test('round prefetch aborts unfinished low-priority author work', async () => {
  resetMediaPrefetch();
  const authorStarted = new Promise((resolve) => {
    startAuthorMediaPrefetch(
      [{ asset_id: 'slow-author', bytes: 10 }],
      {
        fetchImpl: (_url, options) => new Promise((_resolve, reject) => {
          resolve();
          options.signal.addEventListener('abort', () => {
            reject(new DOMException('Aborted', 'AbortError'));
          });
        }),
      },
    );
  });
  await authorStarted;

  await startRoundMediaPrefetch(
    7,
    [{ media_id: 'question-image', bytes: 25 }],
    { fetchImpl: async () => response() },
  );
  await new Promise((resolve) => setTimeout(resolve, 0));

  const snapshot = mediaPrefetchSnapshot();
  assert.equal(snapshot.author.status, 'aborted');
  assert.equal(snapshot.author.aborted, 1);
  assert.equal(snapshot.round.status, 'ready');
  assert.equal(snapshot.round.ready, 1);
});


test('prefetch failures remain diagnostics instead of rejecting the game flow', async () => {
  resetMediaPrefetch();
  await startRoundMediaPrefetch(
    8,
    [{ media_id: 'missing', bytes: 12 }],
    { fetchImpl: async () => ({ ...response(), ok: false, status: 404 }) },
  );

  const snapshot = mediaPrefetchSnapshot().round;
  assert.equal(snapshot.status, 'partial');
  assert.equal(snapshot.failed, 1);
  assert.equal(snapshot.ready, 0);
});
