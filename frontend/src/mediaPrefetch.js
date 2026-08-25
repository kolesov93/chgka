import { authorPhotoAssetUrl, mediaUrl } from './mediaUrls.js';


const DEFAULT_AUTHOR_CONCURRENCY = 2;
const DEFAULT_ROUND_CONCURRENCY = 3;
const snapshots = { author: null, round: null };
let authorRun = null;
let roundRun = null;
let queuedAuthorRequest = null;
let introBoundaryReady = false;


function nowMs() {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}


function cloneSnapshot(value) {
  return value ? { ...value } : null;
}


function publish(kind) {
  const detail = cloneSnapshot(snapshots[kind]);
  if (
    detail
    && typeof globalThis.dispatchEvent === 'function'
    && typeof globalThis.CustomEvent === 'function'
  ) {
    globalThis.dispatchEvent(new CustomEvent('chgka:media-prefetch', { detail }));
  }
}


function resourceWasCached(url) {
  if (
    typeof performance === 'undefined'
    || typeof performance.getEntriesByName !== 'function'
  ) return false;
  const entries = performance.getEntriesByName(url);
  const latest = entries.at(-1);
  return Boolean(
    latest
    && latest.transferSize === 0
    && latest.decodedBodySize > 0,
  );
}


function initialSnapshot(kind, key, assets) {
  return {
    kind,
    key,
    total: assets.length,
    ready: 0,
    failed: 0,
    aborted: 0,
    cache_hits: 0,
    total_bytes: assets.reduce((total, asset) => total + (Number(asset.bytes) || 0), 0),
    ready_bytes: 0,
    started_at_ms: nowMs(),
    completed_at_ms: null,
    elapsed_ms: null,
    status: assets.length ? 'loading' : 'ready',
  };
}


function finishIfComplete(kind) {
  const snapshot = snapshots[kind];
  if (!snapshot || snapshot.ready + snapshot.failed + snapshot.aborted < snapshot.total) return;
  snapshot.completed_at_ms = nowMs();
  snapshot.elapsed_ms = snapshot.completed_at_ms - snapshot.started_at_ms;
  snapshot.status = snapshot.failed > 0
    ? 'partial'
    : snapshot.aborted > 0 ? 'aborted' : 'ready';
  publish(kind);
}


async function runQueue({
  kind,
  key,
  assets,
  concurrency,
  fetchImpl,
  controller,
}) {
  snapshots[kind] = initialSnapshot(kind, key, assets);
  publish(kind);
  if (assets.length === 0) {
    finishIfComplete(kind);
    return;
  }

  let cursor = 0;
  const worker = async () => {
    while (cursor < assets.length) {
      const asset = assets[cursor];
      cursor += 1;
      try {
        const response = await fetchImpl(asset.url, {
          cache: 'force-cache',
          signal: controller.signal,
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        await response.arrayBuffer();
        if (controller.signal.aborted) throw new DOMException('Aborted', 'AbortError');
        const snapshot = snapshots[kind];
        if (!snapshot || snapshot.key !== key) return;
        snapshot.ready += 1;
        snapshot.ready_bytes += Number(asset.bytes) || 0;
        if (resourceWasCached(asset.url)) snapshot.cache_hits += 1;
      } catch (error) {
        const snapshot = snapshots[kind];
        if (!snapshot || snapshot.key !== key) return;
        if (controller.signal.aborted || error?.name === 'AbortError') {
          snapshot.aborted += 1;
        } else {
          snapshot.failed += 1;
        }
      }
      publish(kind);
      finishIfComplete(kind);
    }
  };

  const workers = Array.from(
    { length: Math.min(Math.max(1, concurrency), assets.length) },
    () => worker(),
  );
  await Promise.all(workers);
}


function abortRun(run) {
  if (run && !run.controller.signal.aborted) run.controller.abort();
}


export function stopAuthorMediaPrefetch() {
  abortRun(authorRun);
  queuedAuthorRequest = null;
  introBoundaryReady = false;
}


export function beginIntroAuthorMediaPrefetch() {
  stopAuthorMediaPrefetch();
}


export function queueAuthorMediaPrefetch(descriptors, options = {}) {
  queuedAuthorRequest = {
    descriptors: Array.isArray(descriptors) ? descriptors : [],
    options,
  };
  if (!introBoundaryReady) return null;
  const queued = queuedAuthorRequest;
  queuedAuthorRequest = null;
  return startAuthorMediaPrefetch(queued.descriptors, queued.options);
}


export function markIntroBoundaryReady() {
  introBoundaryReady = true;
  if (queuedAuthorRequest === null) return null;
  const queued = queuedAuthorRequest;
  queuedAuthorRequest = null;
  return startAuthorMediaPrefetch(queued.descriptors, queued.options);
}


export function startAuthorMediaPrefetch(
  descriptors,
  {
    fetchImpl = fetch,
    concurrency = DEFAULT_AUTHOR_CONCURRENCY,
  } = {},
) {
  abortRun(authorRun);
  const controller = new AbortController();
  const assets = (Array.isArray(descriptors) ? descriptors : [])
    .filter((asset) => typeof asset?.asset_id === 'string' && asset.asset_id)
    .map((asset) => ({
      ...asset,
      url: authorPhotoAssetUrl(asset.asset_id),
    }));
  const key = assets.map((asset) => asset.asset_id).join(':');
  const promise = runQueue({
    kind: 'author',
    key,
    assets,
    concurrency,
    fetchImpl,
    controller,
  });
  authorRun = { controller, promise, key };
  return promise;
}


export function startRoundMediaPrefetch(
  spinId,
  descriptors,
  {
    fetchImpl = fetch,
    concurrency = DEFAULT_ROUND_CONCURRENCY,
  } = {},
) {
  stopAuthorMediaPrefetch();
  abortRun(roundRun);
  const controller = new AbortController();
  const assets = (Array.isArray(descriptors) ? descriptors : [])
    .filter((asset) => typeof asset?.media_id === 'string' && asset.media_id)
    .map((asset) => ({
      ...asset,
      url: mediaUrl(asset.media_id),
    }));
  const key = String(spinId ?? '');
  const promise = runQueue({
    kind: 'round',
    key,
    assets,
    concurrency,
    fetchImpl,
    controller,
  });
  roundRun = { controller, promise, key };
  return promise;
}


export function resetMediaPrefetch() {
  abortRun(authorRun);
  abortRun(roundRun);
  authorRun = null;
  roundRun = null;
  queuedAuthorRequest = null;
  introBoundaryReady = false;
  snapshots.author = null;
  snapshots.round = null;
}


export function mediaPrefetchSnapshot() {
  return {
    author: cloneSnapshot(snapshots.author),
    round: cloneSnapshot(snapshots.round),
  };
}
