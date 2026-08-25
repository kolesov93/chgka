import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import { chromium } from 'playwright';

import {
  frameMetrics,
  median,
  percentile,
  round,
  summarizeSamples,
} from './metrics.mjs';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const frontendDir = path.resolve(scriptDir, '..');
const repoDir = path.resolve(frontendDir, '..');
const backendDir = path.join(repoDir, 'backend');
const samplePackDir = path.join(repoDir, 'fixtures', 'sample_questions');
const backendDockerfile = path.join(backendDir, 'Dockerfile.production');
const frontendDockerfile = path.join(frontendDir, 'Dockerfile.production');
const viteBin = path.join(frontendDir, 'node_modules', 'vite', 'bin', 'vite.js');
const benchmarkRandomSeed = 20260825;
const backendRunner = [
  'import os, random, uvicorn',
  `random.seed(${benchmarkRandomSeed})`,
  "uvicorn.run('main:app', host='127.0.0.1', port=int(os.environ['CHGKA_BENCHMARK_BACKEND_PORT']))",
].join('; ');
const defaultPython = existsSync(path.join(repoDir, '.venv', 'bin', 'python'))
  ? path.join(repoDir, '.venv', 'bin', 'python')
  : 'python3';

const PROFILES = Object.freeze({
  baseline: {
    cpu_rate: 1,
    latency_ms: 0,
    download_bps: null,
    upload_bps: null,
    connection_type: 'wifi',
  },
  slow_cpu: {
    cpu_rate: 4,
    latency_ms: 0,
    download_bps: null,
    upload_bps: null,
    connection_type: 'wifi',
  },
  weak_network: {
    cpu_rate: 1,
    latency_ms: 180,
    download_bps: 1_000_000,
    upload_bps: 512_000,
    connection_type: 'cellular3g',
  },
  combined: {
    cpu_rate: 4,
    latency_ms: 180,
    download_bps: 1_000_000,
    upload_bps: 512_000,
    connection_type: 'cellular3g',
  },
});

const activeChildren = new Set();
const activeDockerServices = new Set();

function usage() {
  return `Usage: npm run benchmark:performance -- [options]

Options:
  --runtime <name>       production or preview (default: production)
  --profile <name|all>  baseline, slow_cpu, weak_network, combined (default: all)
  --runs <number>       samples per profile, 1..20 (default: 3)
  --output <file>       result JSON path (default: performance-results/<timestamp>.json)
  --device-scale-factor browser DPR, 1..4 (default: 1)
  --intro-dwell-ms <n>  wait on ready intro slide 00 before skip, 0..60000
  --audit <name>        none, long-game, av or all (default: none)
  --headed              show Chromium windows
  --skip-build          reuse existing production images or frontend/dist
  --help                show this message`;
}

function parseArgs(argv) {
  const options = {
    runtime: 'production',
    profile: 'all',
    runs: 3,
    output: null,
    deviceScaleFactor: 1,
    headed: false,
    skipBuild: false,
    introDwellMs: 0,
    audit: 'none',
  };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === '--runtime') options.runtime = argv[++index];
    else if (argument === '--profile') options.profile = argv[++index];
    else if (argument === '--runs') options.runs = Number(argv[++index]);
    else if (argument === '--output') options.output = argv[++index];
    else if (argument === '--device-scale-factor') {
      options.deviceScaleFactor = Number(argv[++index]);
    }
    else if (argument === '--headed') options.headed = true;
    else if (argument === '--skip-build') options.skipBuild = true;
    else if (argument === '--intro-dwell-ms') options.introDwellMs = Number(argv[++index]);
    else if (argument === '--audit') options.audit = argv[++index];
    else if (argument === '--help') {
      console.log(usage());
      process.exit(0);
    } else {
      throw new Error(`Неизвестный аргумент: ${argument}\n\n${usage()}`);
    }
  }
  if (!['production', 'preview'].includes(options.runtime)) {
    throw new Error('--runtime должен быть production или preview');
  }
  if (options.profile !== 'all' && !PROFILES[options.profile]) {
    throw new Error(`Неизвестный profile: ${options.profile}`);
  }
  if (!Number.isInteger(options.runs) || options.runs < 1 || options.runs > 20) {
    throw new Error('--runs должен быть целым числом от 1 до 20');
  }
  if (!Number.isFinite(options.deviceScaleFactor)
      || options.deviceScaleFactor < 1
      || options.deviceScaleFactor > 4) {
    throw new Error('--device-scale-factor должен быть числом от 1 до 4');
  }
  if (!Number.isInteger(options.introDwellMs)
      || options.introDwellMs < 0
      || options.introDwellMs > 60_000) {
    throw new Error('--intro-dwell-ms должен быть целым числом от 0 до 60000');
  }
  if (!['none', 'long-game', 'av', 'all'].includes(options.audit)) {
    throw new Error('--audit должен быть none, long-game, av или all');
  }
  return options;
}

function timestampName(date = new Date()) {
  return date.toISOString().replaceAll(':', '-').replaceAll('.', '-');
}

function checked(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: options.cwd,
    env: options.env || process.env,
    encoding: 'utf8',
    stdio: options.capture ? 'pipe' : 'inherit',
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    const detail = options.capture ? `\n${result.stderr || result.stdout}` : '';
    throw new Error(`${command} завершился с кодом ${result.status}${detail}`);
  }
  return options.capture ? result.stdout.trim() : '';
}

async function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      server.close(() => resolve(address.port));
    });
  });
}

function startProcess(command, args, { cwd, env, label }) {
  const child = spawn(command, args, {
    cwd,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.benchmarkLogs = '';
  const record = (chunk) => {
    child.benchmarkLogs = `${child.benchmarkLogs}${chunk}`.slice(-40_000);
    if (process.env.CHGKA_BENCHMARK_VERBOSE === '1') process.stderr.write(`[${label}] ${chunk}`);
  };
  child.stdout.on('data', record);
  child.stderr.on('data', record);
  activeChildren.add(child);
  child.once('exit', () => activeChildren.delete(child));
  return child;
}

async function stopProcess(child) {
  if (!child || child.exitCode !== null) return;
  const exited = new Promise((resolve) => child.once('exit', resolve));
  child.kill('SIGTERM');
  const graceful = await Promise.race([
    exited.then(() => true),
    new Promise((resolve) => setTimeout(() => resolve(false), 2_000)),
  ]);
  if (!graceful && child.exitCode === null) {
    child.kill('SIGKILL');
    await exited;
  }
}

async function waitForUrl(url, child, label) {
  const deadline = Date.now() + 30_000;
  let lastError = null;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`${label} завершился раньше времени:\n${child.benchmarkLogs}`);
    }
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(1_000) });
      if (response.ok) return;
      lastError = new Error(`HTTP ${response.status}`);
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  throw new Error(`${label} не открыл ${url}: ${lastError}\n${child.benchmarkLogs}`);
}

async function startPreviewServices(python) {
  const [backendPort, frontendPort] = await Promise.all([getFreePort(), getFreePort()]);
  const tempDir = await mkdtemp(path.join(os.tmpdir(), 'chgka-performance-'));
  const frontendOrigin = `http://127.0.0.1:${frontendPort}`;
  const backendOrigin = `http://127.0.0.1:${backendPort}`;
  const backend = startProcess(
    python,
    ['-c', backendRunner],
    {
      cwd: backendDir,
      label: 'backend',
      env: {
        ...process.env,
        CHGKA_ENV: 'development',
        ADMIN_PASSWORD: 'benchmark-admin',
        ALLOWED_ORIGINS: frontendOrigin,
        CHGKA_DB_PATH: path.join(tempDir, 'game.sqlite3'),
        QUESTIONS_PACK_PATH: samplePackDir,
        CHGKA_BENCHMARK_BACKEND_PORT: String(backendPort),
      },
    },
  );
  let frontend = null;
  try {
    await waitForUrl(`${backendOrigin}/`, backend, 'backend');
    frontend = startProcess(
      process.execPath,
      [viteBin, 'preview', '--host', '127.0.0.1', '--port', String(frontendPort), '--strictPort'],
      {
        cwd: frontendDir,
        label: 'frontend',
        env: {
          ...process.env,
          VITE_PREVIEW_BACKEND_ORIGIN: backendOrigin,
        },
      },
    );
    await waitForUrl(`${frontendOrigin}/play`, frontend, 'frontend');
    return {
      runtime: 'preview',
      backend,
      frontend,
      frontendOrigin,
      tempDir,
    };
  } catch (error) {
    await Promise.all([stopProcess(frontend), stopProcess(backend)]);
    await rm(tempDir, { recursive: true, force: true });
    throw error;
  }
}

function dockerChecked(args, options = {}) {
  return checked('docker', args, { cwd: repoDir, ...options });
}

function productionImageNames(revision) {
  const suffix = revision.slice(0, 12);
  return {
    backend: `chgka-benchmark-backend:${suffix}`,
    frontend: `chgka-benchmark-frontend:${suffix}`,
  };
}

function buildProductionImages(images) {
  dockerChecked([
    'build',
    '--file', backendDockerfile,
    '--tag', images.backend,
    backendDir,
  ]);
  dockerChecked([
    'build',
    '--file', frontendDockerfile,
    '--tag', images.frontend,
    frontendDir,
  ]);
}

function dockerLogs(container) {
  const result = spawnSync('docker', ['logs', container], {
    cwd: repoDir,
    encoding: 'utf8',
    stdio: 'pipe',
  });
  return [result.stdout, result.stderr, result.error?.message]
    .filter(Boolean)
    .join('\n')
    .trim();
}

async function waitForDockerBackend(container) {
  const deadline = Date.now() + 30_000;
  let lastError = null;
  while (Date.now() < deadline) {
    try {
      dockerChecked([
        'exec', container, 'python', '-c',
        "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/', timeout=2).read()",
      ], { capture: true });
      return;
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  throw new Error(
    `production backend не запустился: ${lastError}\n${dockerLogs(container)}`,
  );
}

function removeDockerService(service) {
  if (!service) return;
  for (const container of [service.frontendContainer, service.backendContainer]) {
    try {
      dockerChecked(['rm', '--force', container], { capture: true });
    } catch {
      // Idempotent cleanup: a failed start may not have created every container.
    }
  }
  try {
    dockerChecked(['network', 'rm', service.network], { capture: true });
  } catch {
    // The network may already be gone after an interrupted run.
  }
  activeDockerServices.delete(service);
}

async function startProductionServices(images) {
  const frontendPort = await getFreePort();
  const runtimeRoot = path.join(repoDir, 'performance-results');
  await mkdir(runtimeRoot, { recursive: true });
  const tempDir = await mkdtemp(path.join(runtimeRoot, '.runtime-'));
  const dataDir = path.join(tempDir, 'data');
  await mkdir(dataDir);
  const origin = `http://127.0.0.1:${frontendPort}`;
  const frontendOrigin = `${origin}/chgka`;
  const unique = `${process.pid}-${randomBytes(5).toString('hex')}`;
  const service = {
    runtime: 'production',
    tempDir,
    frontendOrigin,
    network: `chgka-benchmark-${unique}`,
    backendContainer: `chgka-benchmark-backend-${unique}`,
    frontendContainer: `chgka-benchmark-frontend-${unique}`,
  };
  activeDockerServices.add(service);

  try {
    dockerChecked(['network', 'create', service.network], { capture: true });
    dockerChecked([
      'run', '--detach',
      '--name', service.backendContainer,
      '--network', service.network,
      '--network-alias', 'backend',
      '--read-only',
      '--tmpfs', '/tmp:size=32m,mode=1777',
      '--mount', `type=bind,src=${samplePackDir},dst=/questions,readonly`,
      '--mount', `type=bind,src=${dataDir},dst=/data`,
      '--env', 'CHGKA_ENV=development',
      '--env', 'QUESTIONS_PACK_PATH=/questions',
      '--env', 'ADMIN_PASSWORD=benchmark-admin',
      '--env', `ALLOWED_ORIGINS=${origin}`,
      '--env', 'CHGKA_DB_PATH=/data/game.sqlite3',
      images.backend,
    ], { capture: true });
    await waitForDockerBackend(service.backendContainer);
    dockerChecked([
      'run', '--detach',
      '--name', service.frontendContainer,
      '--network', service.network,
      '--read-only',
      '--tmpfs', '/tmp:size=32m,mode=1777',
      '--publish', `127.0.0.1:${frontendPort}:8080`,
      images.frontend,
    ], { capture: true });
    await waitForUrl(`${origin}/healthz`, { exitCode: null }, 'production frontend');
    await waitForUrl(`${frontendOrigin}/play`, { exitCode: null }, 'production frontend');
    return service;
  } catch (error) {
    const logs = [
      dockerLogs(service.backendContainer),
      dockerLogs(service.frontendContainer),
    ].filter(Boolean).join('\n');
    removeDockerService(service);
    await rm(tempDir, { recursive: true, force: true });
    throw new Error(`${error.message}\n${logs}`);
  }
}

async function startServices({ runtime, python, images }) {
  if (runtime === 'production') return startProductionServices(images);
  return startPreviewServices(python);
}

async function stopServices(services) {
  if (!services) return;
  if (services.runtime === 'production') {
    removeDockerService(services);
  } else {
    await Promise.all([stopProcess(services.frontend), stopProcess(services.backend)]);
  }
  await rm(services.tempDir, { recursive: true, force: true });
}

function pageProbe() {
  const state = {
    active: null,
    longTasks: [],
    prefetch: { author: null, table: null, round: null },
    latestState: null,
    stateUpdates: [],
  };
  window.addEventListener('chgka:media-prefetch', (event) => {
    const detail = event.detail;
    if (detail?.kind === 'author' || detail?.kind === 'table' || detail?.kind === 'round') {
      state.prefetch[detail.kind] = structuredClone(detail);
    }
  });
  try {
    const observer = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        state.longTasks.push({ startTime: entry.startTime, duration: entry.duration });
      }
    });
    observer.observe({ type: 'longtask', buffered: true });
  } catch {
    // Long Tasks API is optional; frame metrics remain available.
  }
  window.__chgkaBenchmark = {
    recordStateUpdate(payload) {
      const receivedAt = performance.now();
      const record = {
        received_at_ms: receivedAt,
        payload_bytes: new TextEncoder().encode(JSON.stringify(payload)).byteLength,
        paint_ms: null,
      };
      state.latestState = structuredClone(payload);
      state.stateUpdates.push(record);
      requestAnimationFrame(() => requestAnimationFrame(() => {
        record.paint_ms = performance.now() - receivedAt;
      }));
    },
    stateUpdateSnapshot() {
      return {
        count: state.stateUpdates.length,
        updates: structuredClone(state.stateUpdates),
        latest_state: structuredClone(state.latestState),
      };
    },
    startSpin() {
      const active = {
        running: true,
        start_ms: performance.now(),
        frame_timestamps: [],
      };
      state.active = active;
      const tick = (timestamp) => {
        if (!active.running) return;
        active.frame_timestamps.push(timestamp);
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    },
    stopSpin() {
      if (!state.active) return null;
      state.active.running = false;
      return {
        ...state.active,
        end_ms: performance.now(),
        long_tasks: state.longTasks.slice(),
        prefetch: structuredClone(state.prefetch),
      };
    },
    prefetchSnapshot() {
      return structuredClone(state.prefetch);
    },
  };
}

function emptyNetworkCounters() {
  return {
    http_encoded_bytes: 0,
    http_request_count: 0,
    http_cached_requests: 0,
    http_revalidated_requests: 0,
    ws_received_bytes: 0,
    ws_sent_bytes: 0,
    ws_received_frames: 0,
    ws_sent_frames: 0,
    by_resource_type: {},
    by_url: {},
    response_metadata: {},
    response_events: [],
  };
}

function payloadBytes(frame) {
  if (frame.opcode === 2) return Buffer.from(frame.payloadData || '', 'base64').length;
  return Buffer.byteLength(frame.payloadData || '', 'utf8');
}

function normalizedResourcePath(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    if (/^\/(?:[^/]+\/)?media\/[^/]+$/.test(parsed.pathname)) return '/media/<token>';
    if (/^\/(?:[^/]+\/)?author-assets\/[^/]+$/.test(parsed.pathname)) {
      return '/author-assets/<hash>';
    }
    return `${parsed.pathname}${parsed.search}`;
  } catch {
    return rawUrl;
  }
}

function attachNetworkRecorder(cdp) {
  const counters = emptyNetworkCounters();
  const requests = new Map();
  cdp.on('Network.requestWillBeSent', (event) => {
    requests.set(event.requestId, {
      type: event.type || 'Other',
      url: event.request.url,
      cached: false,
      status: null,
      range: Object.entries(event.request.headers || {}).find(
        ([name]) => name.toLowerCase() === 'range',
      )?.[1] || null,
    });
  });
  cdp.on('Network.requestServedFromCache', (event) => {
    const request = requests.get(event.requestId);
    if (request) request.cached = true;
  });
  cdp.on('Network.responseReceived', (event) => {
    const request = requests.get(event.requestId);
    if (request) {
      request.type = event.type || request.type;
      request.cached = request.cached
        || Boolean(event.response.fromDiskCache)
        || Boolean(event.response.fromPrefetchCache)
        || Boolean(event.response.fromServiceWorker);
      request.status = event.response.status;
      const resourcePath = normalizedResourcePath(request.url);
      const headers = Object.fromEntries(
        Object.entries(event.response.headers || {}).map(([name, value]) => [
          name.toLowerCase(),
          String(value),
        ]),
      );
      counters.response_metadata[resourcePath] ||= {
        protocols: [],
        statuses: [],
        content_encodings: [],
        cache_controls: [],
        content_types: [],
        accept_ranges: [],
        content_ranges: [],
        request_ranges: [],
      };
      const metadata = counters.response_metadata[resourcePath];
      const responseEvent = {
        url: resourcePath,
        protocol: event.response.protocol || null,
        status: event.response.status || null,
        content_encoding: headers['content-encoding'] || null,
        cache_control: headers['cache-control'] || null,
        content_type: headers['content-type'] || null,
        accept_ranges: headers['accept-ranges'] || null,
        content_range: headers['content-range'] || null,
        request_range: request.range,
      };
      counters.response_events.push(responseEvent);
      for (const [key, value] of [
        ['protocols', event.response.protocol],
        ['statuses', event.response.status],
        ['content_encodings', headers['content-encoding']],
        ['cache_controls', headers['cache-control']],
        ['content_types', headers['content-type']],
        ['accept_ranges', headers['accept-ranges']],
        ['content_ranges', headers['content-range']],
        ['request_ranges', request.range],
      ]) {
        if (value && !metadata[key].includes(value)) metadata[key].push(value);
      }
    }
  });
  cdp.on('Network.dataReceived', (event) => {
    const request = requests.get(event.requestId);
    if (!request) return;
    const bytes = Number(event.encodedDataLength) || 0;
    counters.http_encoded_bytes += bytes;
    counters.by_resource_type[request.type] ||= { requests: 0, encoded_bytes: 0 };
    counters.by_resource_type[request.type].encoded_bytes += bytes;
    const resourcePath = normalizedResourcePath(request.url);
    counters.by_url[resourcePath] ||= { requests: 0, encoded_bytes: 0 };
    counters.by_url[resourcePath].encoded_bytes += bytes;
  });
  cdp.on('Network.loadingFinished', (event) => {
    const request = requests.get(event.requestId);
    if (!request) return;
    counters.http_request_count += 1;
    counters.http_cached_requests += request.cached ? 1 : 0;
    counters.http_revalidated_requests += request.status === 304 ? 1 : 0;
    counters.by_resource_type[request.type] ||= { requests: 0, encoded_bytes: 0 };
    counters.by_resource_type[request.type].requests += 1;
    const resourcePath = normalizedResourcePath(request.url);
    counters.by_url[resourcePath] ||= { requests: 0, encoded_bytes: 0 };
    counters.by_url[resourcePath].requests += 1;
    requests.delete(event.requestId);
  });
  cdp.on('Network.webSocketFrameReceived', (event) => {
    counters.ws_received_frames += 1;
    counters.ws_received_bytes += payloadBytes(event.response);
  });
  cdp.on('Network.webSocketFrameSent', (event) => {
    counters.ws_sent_frames += 1;
    counters.ws_sent_bytes += payloadBytes(event.response);
  });
  return { snapshot: () => structuredClone(counters) };
}

function subtractNetwork(after, before) {
  const difference = emptyNetworkCounters();
  for (const key of Object.keys(difference).filter((key) => (
    !['by_resource_type', 'by_url', 'response_metadata', 'response_events'].includes(key)
  ))) {
    difference[key] = Math.max(0, (after[key] || 0) - (before[key] || 0));
  }
  for (const mapName of ['by_resource_type', 'by_url']) {
    for (const [name, values] of Object.entries(after[mapName] || {})) {
      const previous = before[mapName]?.[name] || {};
      const requests = Math.max(0, (values.requests || 0) - (previous.requests || 0));
      const encodedBytes = Math.max(
        0,
        (values.encoded_bytes || 0) - (previous.encoded_bytes || 0),
      );
      if (requests > 0 || encodedBytes > 0) {
        difference[mapName][name] = {
          requests,
          encoded_bytes: encodedBytes,
        };
      }
    }
  }
  const previousEvents = new Map();
  for (const event of before.response_events || []) {
    const key = JSON.stringify(event);
    previousEvents.set(key, (previousEvents.get(key) || 0) + 1);
  }
  for (const event of after.response_events || []) {
    const key = JSON.stringify(event);
    const remaining = previousEvents.get(key) || 0;
    if (remaining > 0) {
      previousEvents.set(key, remaining - 1);
      continue;
    }
    difference.response_events.push(structuredClone(event));
    difference.response_metadata[event.url] ||= {
      protocols: [],
      statuses: [],
      content_encodings: [],
      cache_controls: [],
      content_types: [],
      accept_ranges: [],
      content_ranges: [],
      request_ranges: [],
    };
    const metadata = difference.response_metadata[event.url];
    for (const [field, value] of [
      ['protocols', event.protocol],
      ['statuses', event.status],
      ['content_encodings', event.content_encoding],
      ['cache_controls', event.cache_control],
      ['content_types', event.content_type],
      ['accept_ranges', event.accept_ranges],
      ['content_ranges', event.content_range],
      ['request_ranges', event.request_range],
    ]) {
      if (value !== null && !metadata[field].includes(value)) metadata[field].push(value);
    }
  }
  difference.largest_resources = Object.entries(difference.by_url)
    .map(([url, values]) => ({ url, ...values }))
    .sort((leftValue, rightValue) => rightValue.encoded_bytes - leftValue.encoded_bytes)
    .slice(0, 12);
  return difference;
}

function addNetwork(left, right) {
  const combined = emptyNetworkCounters();
  for (const key of Object.keys(combined).filter((key) => (
    !['by_resource_type', 'by_url', 'response_metadata', 'response_events'].includes(key)
  ))) {
    combined[key] = (left[key] || 0) + (right[key] || 0);
  }
  for (const source of [left.by_resource_type || {}, right.by_resource_type || {}]) {
    for (const [type, values] of Object.entries(source)) {
      combined.by_resource_type[type] ||= { requests: 0, encoded_bytes: 0 };
      combined.by_resource_type[type].requests += values.requests;
      combined.by_resource_type[type].encoded_bytes += values.encoded_bytes;
    }
  }
  for (const source of [left.by_url || {}, right.by_url || {}]) {
    for (const [url, values] of Object.entries(source)) {
      combined.by_url[url] ||= { requests: 0, encoded_bytes: 0 };
      combined.by_url[url].requests += values.requests;
      combined.by_url[url].encoded_bytes += values.encoded_bytes;
    }
  }
  for (const source of [left.response_metadata || {}, right.response_metadata || {}]) {
    for (const [url, values] of Object.entries(source)) {
      combined.response_metadata[url] ||= {
        protocols: [],
        statuses: [],
        content_encodings: [],
        cache_controls: [],
        content_types: [],
        accept_ranges: [],
        content_ranges: [],
        request_ranges: [],
      };
      for (const key of Object.keys(combined.response_metadata[url])) {
        for (const value of values[key] || []) {
          if (!combined.response_metadata[url][key].includes(value)) {
            combined.response_metadata[url][key].push(value);
          }
        }
      }
    }
  }
  combined.response_events = [
    ...(left.response_events || []),
    ...(right.response_events || []),
  ].map((event) => structuredClone(event));
  combined.largest_resources = Object.entries(combined.by_url)
    .map(([url, values]) => ({ url, ...values }))
    .sort((leftValue, rightValue) => rightValue.encoded_bytes - leftValue.encoded_bytes)
    .slice(0, 12);
  return combined;
}

async function configurePage(context, page, profile) {
  const cdp = await context.newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: profile.latency_ms,
    downloadThroughput: profile.download_bps === null ? -1 : profile.download_bps / 8,
    uploadThroughput: profile.upload_bps === null ? -1 : profile.upload_bps / 8,
    connectionType: profile.connection_type,
  });
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: profile.cpu_rate });
  return attachNetworkRecorder(cdp);
}

async function measure(action, ready) {
  const started = performance.now();
  await action();
  await ready();
  return round(performance.now() - started);
}

async function waitForLoadedImage(page, alt) {
  const image = page.getByAltText(alt).first();
  await image.waitFor({ state: 'visible' });
  await image.evaluate((node) => {
    if (node.complete && node.naturalWidth > 0) return;
    return new Promise((resolve, reject) => {
      node.addEventListener('load', resolve, { once: true });
      node.addEventListener('error', () => reject(new Error(`Не загрузилось изображение ${node.alt}`)), { once: true });
    });
  });
}

async function waitForVisibleImages(page, minimumCount = 1) {
  await page.waitForFunction((minimum) => {
    const images = [...document.images].filter((image) => {
      const style = getComputedStyle(image);
      return style.display !== 'none' && style.visibility !== 'hidden' && image.getClientRects().length > 0;
    });
    return images.length >= minimum && images.every((image) => image.complete && image.naturalWidth > 0);
  }, minimumCount);
}

async function waitForTable(page) {
  await waitForLoadedImage(page, 'Игровой стол');
  await waitForVisibleImages(page);
}

async function tableImageDiagnostics(page) {
  return page.getByAltText('Игровой стол').first().evaluate((image) => {
    const rect = image.getBoundingClientRect();
    const normalizeUrl = (rawUrl) => {
      const parsed = new URL(rawUrl, window.location.href);
      return `${parsed.pathname}${parsed.search}`;
    };
    const renderedWidth = Math.round(rect.width * 100) / 100;
    const dpr = window.devicePixelRatio;
    const requiredDevicePixels = Math.round(renderedWidth * dpr * 100) / 100;
    const currentSrc = normalizeUrl(image.currentSrc);
    const selectedCandidate = image.srcset
      .split(',')
      .map((value) => value.trim().split(/\s+/))
      .find(([url]) => normalizeUrl(url) === currentSrc);
    const selectedCandidateWidth = selectedCandidate?.[1]?.endsWith('w')
      ? Number(selectedCandidate[1].slice(0, -1))
      : null;
    return {
      current_src: currentSrc,
      declared_src: normalizeUrl(image.src),
      selected_candidate_width: selectedCandidateWidth,
      density_corrected_natural_width: image.naturalWidth,
      rendered_width: renderedWidth,
      device_pixel_ratio: dpr,
      required_device_pixels: requiredDevicePixels,
      candidate_covers_slot: selectedCandidateWidth >= Math.min(2000, requiredDevicePixels),
    };
  });
}

async function resourceTiming(page) {
  return page.evaluate(() => {
    const entries = performance.getEntriesByType('resource');
    const transferBytes = entries.reduce((total, entry) => total + entry.transferSize, 0);
    const encodedBytes = entries.reduce((total, entry) => total + entry.encodedBodySize, 0);
    const reused = entries.filter((entry) => entry.transferSize === 0 && entry.decodedBodySize > 0).length;
    const resources = entries
      .map((entry) => {
        let resourcePath = entry.name;
        try {
          const parsed = new URL(entry.name);
          resourcePath = /^\/media\/[^/]+$/.test(parsed.pathname)
            ? '/media/<token>'
            : /^\/author-assets\/[^/]+$/.test(parsed.pathname)
              ? '/author-assets/<hash>'
              : `${parsed.pathname}${parsed.search}`;
        } catch {
          // Keep the original name in diagnostics.
        }
        return {
          url: resourcePath,
          initiator_type: entry.initiatorType,
          transfer_bytes: entry.transferSize,
          encoded_body_bytes: entry.encodedBodySize,
          decoded_body_bytes: entry.decodedBodySize,
        };
      })
      .sort((left, right) => right.transfer_bytes - left.transfer_bytes);
    return {
      warm_resource_count: entries.length,
      warm_transfer_bytes: transferBytes,
      warm_encoded_body_bytes: encodedBytes,
      reused_resource_count: reused,
      timing_zero_transfer_ratio: entries.length > 0 ? reused / entries.length : 0,
      largest_warm_resources: resources.slice(0, 12),
    };
  });
}

async function stateUpdateSnapshot(page) {
  return page.evaluate(() => window.__chgkaBenchmark.stateUpdateSnapshot());
}

async function waitForStateUpdateCount(page, minimum) {
  await page.waitForFunction(
    (target) => window.__chgkaBenchmark.stateUpdateSnapshot().count >= target,
    minimum,
  );
}

async function settleTwoPaints(page) {
  await page.evaluate(() => new Promise((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(resolve));
  }));
}

function clientStateAudit(snapshot, baselineCount) {
  const updates = snapshot.updates.slice(baselineCount);
  const payloadBytes = updates.map((entry) => entry.payload_bytes);
  const paintMs = updates.map((entry) => entry.paint_ms).filter(Number.isFinite);
  return {
    update_count: updates.length,
    first_payload_bytes: payloadBytes[0] ?? null,
    final_payload_bytes: payloadBytes.at(-1) ?? null,
    max_payload_bytes: payloadBytes.length ? Math.max(...payloadBytes) : null,
    payload_growth_bytes: payloadBytes.length
      ? payloadBytes.at(-1) - payloadBytes[0]
      : null,
    median_update_to_paint_ms: round(median(paintMs)),
    p95_update_to_paint_ms: round(percentile(paintMs, 0.95)),
    max_update_to_paint_ms: round(paintMs.length ? Math.max(...paintMs) : null),
  };
}

async function runLongGameAudit(admin, player, adminNetwork, playerNetwork) {
  const [adminBefore, playerBefore] = await Promise.all([
    stateUpdateSnapshot(admin),
    stateUpdateSnapshot(player),
  ]);
  const networkBefore = addNetwork(adminNetwork.snapshot(), playerNetwork.snapshot());
  let adminTarget = adminBefore.count;
  let playerTarget = playerBefore.count;
  const applyAndWait = async (action) => {
    adminTarget += 1;
    playerTarget += 1;
    await action();
    await Promise.all([
      waitForStateUpdateCount(admin, adminTarget),
      waitForStateUpdateCount(player, playerTarget),
    ]);
  };

  const recoveryToggle = admin.getByRole('button', {
    name: /Восстановление игры/,
  });
  await recoveryToggle.click();
  const recoveryPanel = recoveryToggle.locator('..');
  const sectorSection = recoveryPanel
    .getByText('Сыгранные / доступные', { exact: true })
    .locator('..');

  const startingUsed = new Set(playerBefore.latest_state?.used_questions || []);
  for (let sector = 1; sector <= 11; sector += 1) {
    if (startingUsed.has(sector)) continue;
    await applyAndWait(() => sectorSection.getByRole('button', {
      name: String(sector),
      exact: true,
    }).click());
  }

  const scoreSection = recoveryPanel.getByText('Точный счёт', { exact: true }).locator('..');
  const znatokiInput = scoreSection.getByLabel('Знатоки', { exact: true });
  const tvInput = scoreSection.getByLabel('Телезрители', { exact: true });
  const applyScore = scoreSection.getByRole('button', { name: 'Применить', exact: true });
  const afterSectors = await stateUpdateSnapshot(player);
  const logsNeeded = Math.max(1, 50 - (afterSectors.latest_state?.logs?.length || 0));
  for (let index = 0; index < logsNeeded; index += 1) {
    const isFinal = index === logsNeeded - 1;
    await znatokiInput.fill(isFinal ? '6' : String(4 + (index % 2)));
    await tvInput.fill(isFinal ? '5' : String(3 + (index % 2)));
    await applyAndWait(() => applyScore.click());
  }

  await Promise.all([settleTwoPaints(admin), settleTwoPaints(player)]);
  const [adminAfter, playerAfter] = await Promise.all([
    stateUpdateSnapshot(admin),
    stateUpdateSnapshot(player),
  ]);
  const finalState = playerAfter.latest_state;
  if (finalState?.logs?.length !== 50) {
    throw new Error(`long-game audit ожидал 50 live-log entries, получил ${finalState?.logs?.length}`);
  }
  if (finalState?.used_questions?.length !== 11) {
    throw new Error(
      `long-game audit ожидал 11 сыгранных секторов, получил ${finalState?.used_questions?.length}`,
    );
  }
  if (finalState?.score?.znatoki !== 6 || finalState?.score?.tv !== 5) {
    throw new Error('long-game audit не достиг финальной формы счёта 6:5');
  }

  const networkAfter = addNetwork(adminNetwork.snapshot(), playerNetwork.snapshot());
  const network = subtractNetwork(networkAfter, networkBefore);
  return {
    state_shape: {
      score: finalState.score,
      used_question_count: finalState.used_questions.length,
      live_log_count: finalState.logs.length,
    },
    admin: clientStateAudit(adminAfter, adminBefore.count),
    player: clientStateAudit(playerAfter, playerBefore.count),
    websocket: {
      received_bytes: network.ws_received_bytes,
      sent_bytes: network.ws_sent_bytes,
      received_frames: network.ws_received_frames,
      sent_frames: network.ws_sent_frames,
    },
  };
}

async function resetToPlayableTable(admin, player) {
  const recoveryToggle = admin.getByRole('button', { name: /Восстановление игры/ });
  const recoveryPanel = recoveryToggle.locator('..');
  const resetButton = recoveryPanel.getByRole('button', {
    name: 'Сбросить до интро',
    exact: true,
  });
  if (!await resetButton.isVisible()) await recoveryToggle.click();
  await resetButton.click();
  await Promise.all([
    admin.getByRole('button', { name: 'Перейти к игре', exact: true }).waitFor(),
    waitForLoadedImage(player, 'Стартовый слайд'),
  ]);
  await admin.getByRole('button', { name: 'Перейти к игре', exact: true }).click();
  await Promise.all([waitForTable(admin), waitForTable(player)]);
}

function mediaTransfer(network) {
  const media = network.by_url['/media/<token>'] || { requests: 0, encoded_bytes: 0 };
  return {
    requests: media.requests,
    encoded_bytes: media.encoded_bytes,
    metadata: network.response_metadata['/media/<token>'] || null,
  };
}

async function runOneMediaAudit({
  admin,
  player,
  adminNetwork,
  playerNetwork,
  sector,
  type,
}) {
  await resetToPlayableTable(admin, player);
  const networkBeforeSpin = addNetwork(adminNetwork.snapshot(), playerNetwork.snapshot());
  await admin.getByRole('button', { name: String(sector), exact: true }).first().click();
  await admin.getByText('Фаза: Чтение вопроса', { exact: true }).waitFor({ timeout: 45_000 });
  const [adminPrefetch, playerPrefetch] = await Promise.all([
    admin.evaluate(() => window.__chgkaBenchmark.prefetchSnapshot()),
    player.evaluate(() => window.__chgkaBenchmark.prefetchSnapshot()),
  ]);

  const mediaPlaceholder = admin.locator('.media-placeholder[data-media-ref]').first();
  await mediaPlaceholder.click();
  const adminPreview = admin.locator(`${type}[controls]`).first();
  await adminPreview.waitFor({ state: 'visible' });
  await adminPreview.evaluate((element) => {
    if (element.readyState >= 1) return;
    return new Promise((resolve, reject) => {
      element.addEventListener('loadedmetadata', resolve, { once: true });
      element.addEventListener('error', () => reject(new Error('Не загрузились metadata')), {
        once: true,
      });
    });
  });
  const afterPreview = addNetwork(adminNetwork.snapshot(), playerNetwork.snapshot());
  const spinAndPreviewNetwork = subtractNetwork(afterPreview, networkBeforeSpin);

  const beforeShare = afterPreview;
  await admin.getByRole('button', { name: 'Показать игрокам', exact: true }).click();
  const playerMedia = player.locator(type).first();
  await playerMedia.waitFor({ state: type === 'audio' ? 'attached' : 'visible' });
  await playerMedia.evaluate((element) => {
    if (element.readyState >= 1) return;
    return new Promise((resolve, reject) => {
      element.addEventListener('loadedmetadata', resolve, { once: true });
      element.addEventListener('error', () => reject(new Error('Не загрузились shared metadata')), {
        once: true,
      });
    });
  });
  const afterShare = addNetwork(adminNetwork.snapshot(), playerNetwork.snapshot());
  const shareNetwork = subtractNetwork(afterShare, beforeShare);

  // A user gesture makes the remote play command deterministic under the same
  // autoplay policy a real player faces after interacting with the page.
  await player.locator('body').click({ position: { x: 4, y: 4 } });
  const playStartedAt = performance.now();
  await admin.getByRole('button', { name: 'Воспроизвести', exact: true }).click();
  await player.waitForFunction((selector) => {
    const element = document.querySelector(selector);
    return element && !element.paused && element.readyState >= 2;
  }, type);
  const playToPlayingMs = round(performance.now() - playStartedAt);
  const afterPlaying = addNetwork(adminNetwork.snapshot(), playerNetwork.snapshot());
  const playbackNetwork = subtractNetwork(afterPlaying, afterShare);

  return {
    sector,
    type,
    bytes: Number(adminPrefetch?.round?.total_bytes) || null,
    prefetch_ready_at_spin_end: {
      admin: adminPrefetch?.round?.ready ?? 0,
      admin_total: adminPrefetch?.round?.total ?? 0,
      player: playerPrefetch?.round?.ready ?? 0,
      player_total: playerPrefetch?.round?.total ?? 0,
    },
    spin_and_admin_preview: mediaTransfer(spinAndPreviewNetwork),
    share: mediaTransfer(shareNetwork),
    playback: mediaTransfer(playbackNetwork),
    repeated_body_bytes: (
      mediaTransfer(shareNetwork).encoded_bytes
      + mediaTransfer(playbackNetwork).encoded_bytes
    ),
    play_to_playing_ms: playToPlayingMs,
  };
}

async function runAvAudit(admin, player, adminNetwork, playerNetwork) {
  const audio = await runOneMediaAudit({
    admin,
    player,
    adminNetwork,
    playerNetwork,
    sector: 3,
    type: 'audio',
  });
  const video = await runOneMediaAudit({
    admin,
    player,
    adminNetwork,
    playerNetwork,
    sector: 6,
    type: 'video',
  });
  return { audio, video };
}

async function runScenario(
  browser,
  services,
  profile,
  sampleIndex,
  deviceScaleFactor,
  introDwellMs,
  audit,
) {
  const browserErrors = [];
  const contextOptions = {
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor,
  };
  const adminContext = await browser.newContext(contextOptions);
  const playerContext = await browser.newContext(contextOptions);
  await Promise.all([
    adminContext.addInitScript(pageProbe),
    playerContext.addInitScript(pageProbe),
  ]);
  const admin = await adminContext.newPage();
  const player = await playerContext.newPage();
  admin.setDefaultTimeout(60_000);
  player.setDefaultTimeout(60_000);
  admin.setDefaultNavigationTimeout(60_000);
  player.setDefaultNavigationTimeout(60_000);
  for (const [label, page] of [['admin', admin], ['player', player]]) {
    page.on('pageerror', (error) => browserErrors.push(`${label}: ${error.message}`));
    page.on('console', (message) => {
      if (message.type() === 'error') browserErrors.push(`${label}: console: ${message.text()}`);
    });
  }
  const [adminNetwork, playerNetwork] = await Promise.all([
    configurePage(adminContext, admin, profile),
    configurePage(playerContext, player, profile),
  ]);

  try {
    await Promise.all([
      admin.goto(`${services.frontendOrigin}/admin`, { waitUntil: 'domcontentloaded' }),
      player.goto(`${services.frontendOrigin}/play`, { waitUntil: 'domcontentloaded' }),
    ]);
    await Promise.all([
      admin.locator('#admin-password').waitFor(),
      player.locator('#participant-name-0').waitFor(),
    ]);

    await admin.locator('#admin-password').fill('benchmark-admin');
    const adminLoginMs = await measure(
      () => admin.getByRole('button', { name: 'Войти', exact: true }).click(),
      () => admin.getByRole('heading', { name: 'Ожидание игроков' }).waitFor(),
    );

    await player.locator('#participant-name-0').fill(`Benchmark Player ${sampleIndex}`);
    const playerJoinMs = await measure(
      () => player.getByRole('button', { name: 'Присоединиться', exact: true }).click(),
      () => player.getByRole('heading', { name: 'Ожидание начала игры' }).waitFor(),
    );
    await admin.getByText(`Benchmark Player ${sampleIndex}`, { exact: false }).first().waitFor();

    const gameStartMs = await measure(
      () => admin.getByRole('button', { name: 'Начать игру', exact: true }).click(),
      async () => {
        await Promise.all([
          admin.getByRole('button', { name: 'Перейти к игре', exact: true }).waitFor(),
          waitForLoadedImage(player, 'Стартовый слайд'),
        ]);
      },
    );
    if (introDwellMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, introDwellMs));
    }
    const prefetchBeforeSkip = await player.evaluate(
      () => window.__chgkaBenchmark.prefetchSnapshot(),
    );

    const tableReadyMs = await measure(
      () => admin.getByRole('button', { name: 'Перейти к игре', exact: true }).click(),
      () => Promise.all([
        waitForTable(admin),
        waitForTable(player),
      ]),
    );
    const [adminTableImage, playerTableImage] = await Promise.all([
      tableImageDiagnostics(admin),
      tableImageDiagnostics(player),
    ]);

    await player.evaluate(() => window.__chgkaBenchmark.startSpin());
    const spinStartedAt = performance.now();
    await admin.getByRole('button', { name: '2', exact: true }).click();
    await admin.getByText('Фаза: Чтение вопроса', { exact: true }).waitFor({ timeout: 45_000 });
    const spinWindow = await player.evaluate(() => window.__chgkaBenchmark.stopSpin());
    const spin = frameMetrics(
      spinWindow?.frame_timestamps || [],
      spinWindow?.long_tasks || [],
      spinWindow || {},
    );

    // Sample sector 02 has an author preview plus two inline question images.
    // Waiting for all three prevents a fast phase transition from hiding slow
    // media delivery in the constrained-network profile.
    await waitForVisibleImages(admin, 3);
    const questionReadyMs = round(performance.now() - spinStartedAt);
    const finalPrefetch = await player.evaluate(
      () => window.__chgkaBenchmark.prefetchSnapshot(),
    );
    const roundAtSpinEnd = spinWindow?.prefetch?.round;
    const roundFinal = finalPrefetch?.round;
    const readyRatio = (snapshot) => (
      snapshot?.total > 0 ? snapshot.ready / snapshot.total : 1
    );

    const beforeReload = playerNetwork.snapshot();
    const reconnectMs = await measure(
      () => player.reload({ waitUntil: 'domcontentloaded' }),
      () => waitForLoadedImage(player, 'Игровой стол'),
    );
    await waitForVisibleImages(player);
    const reconnectedPlayerTableImage = await tableImageDiagnostics(player);
    const timingCache = await resourceTiming(player);
    const warmNetwork = subtractNetwork(playerNetwork.snapshot(), beforeReload);
    const reusedWarmRequests = warmNetwork.http_cached_requests + warmNetwork.http_revalidated_requests;
    const cache = {
      ...timingCache,
      warm_http_request_count: warmNetwork.http_request_count,
      warm_http_cached_requests: warmNetwork.http_cached_requests,
      warm_http_revalidated_requests: warmNetwork.http_revalidated_requests,
      reuse_ratio: warmNetwork.http_request_count > 0
        ? reusedWarmRequests / warmNetwork.http_request_count
        : 0,
    };
    const network = addNetwork(adminNetwork.snapshot(), playerNetwork.snapshot());
    const longGame = audit === 'long-game' || audit === 'all'
      ? await runLongGameAudit(admin, player, adminNetwork, playerNetwork)
      : null;
    const av = audit === 'av' || audit === 'all'
      ? await runAvAudit(admin, player, adminNetwork, playerNetwork)
      : null;

    if (browserErrors.some((message) => !message.includes('net::ERR_ABORTED'))) {
      throw new Error(`Ошибки browser runtime:\n${browserErrors.join('\n')}`);
    }

    return {
      journey: {
        admin_login_ms: adminLoginMs,
        player_join_ms: playerJoinMs,
        game_start_ms: gameStartMs,
        table_ready_ms: tableReadyMs,
        question_ready_ms: questionReadyMs,
        reconnect_ms: reconnectMs,
      },
      network,
      cache: {
        ...cache,
        reuse_ratio: round(cache.reuse_ratio, 4),
      },
      prefetch: {
        table_status_before_skip: prefetchBeforeSkip?.table?.status ?? null,
        table_ready_before_skip: prefetchBeforeSkip?.table?.ready ?? 0,
        table_status: finalPrefetch?.table?.status ?? null,
        table_elapsed_ms: round(finalPrefetch?.table?.elapsed_ms ?? null),
        table_selected_url: finalPrefetch?.table?.selected_url ?? null,
        author_total: finalPrefetch?.author?.total ?? 0,
        author_ready: finalPrefetch?.author?.ready ?? 0,
        author_status: finalPrefetch?.author?.status ?? null,
        round_total: roundFinal?.total ?? 0,
        round_ready_at_spin_end: roundAtSpinEnd?.ready ?? 0,
        round_ready: roundFinal?.ready ?? 0,
        round_failed: roundFinal?.failed ?? 0,
        round_ready_ratio_at_spin_end: round(readyRatio(roundAtSpinEnd), 4),
        round_ready_ratio: round(readyRatio(roundFinal), 4),
        round_elapsed_ms: round(roundFinal?.elapsed_ms ?? null),
      },
      spin,
      table_images: {
        admin: adminTableImage,
        player: playerTableImage,
        reconnected_player: reconnectedPlayerTableImage,
      },
      browser_errors: browserErrors,
      ...(longGame ? { long_game: longGame } : {}),
      ...(av ? { av } : {}),
    };
  } finally {
    await Promise.all([adminContext.close(), playerContext.close()]);
  }
}

function gitRevision() {
  return checked('git', ['rev-parse', 'HEAD'], { cwd: repoDir, capture: true });
}

function gitWorkingTreeDirty() {
  return checked('git', ['status', '--porcelain'], { cwd: repoDir, capture: true }).length > 0;
}

function printSummary(profileName, summary) {
  console.log(
    `${profileName}: login ${summary.journey.admin_login_ms} ms; `
    + `reconnect ${summary.journey.reconnect_ms} ms; `
    + `HTTP ${(summary.network.http_encoded_bytes / 1024 / 1024).toFixed(2)} MiB; `
    + `WS rx ${(summary.network.ws_received_bytes / 1024).toFixed(1)} KiB; `
    + `spin ${summary.spin.fps} FPS, p95 ${summary.spin.p95_frame_gap_ms} ms`,
  );
  if (summary.long_game) {
    console.log(
      `  long-game: ${summary.long_game.final_payload_bytes} B state; `
      + `admin p95 ${summary.long_game.admin_p95_update_to_paint_ms} ms; `
      + `player p95 ${summary.long_game.player_p95_update_to_paint_ms} ms`,
    );
  }
  if (summary.av) {
    console.log(
      `  AV: audio ${summary.av.audio_play_to_playing_ms} ms; `
      + `video ${summary.av.video_play_to_playing_ms} ms; `
      + `repeated body ${summary.av.repeated_body_bytes} B`,
    );
  }
}

function addAuditSummary(summary, samples) {
  const longGames = samples.map((sample) => sample.long_game).filter(Boolean);
  if (longGames.length > 0) {
    summary.long_game = {
      final_payload_bytes: round(median(
        longGames.map((audit) => audit.player.final_payload_bytes),
      )),
      admin_p95_update_to_paint_ms: round(median(
        longGames.map((audit) => audit.admin.p95_update_to_paint_ms),
      )),
      player_p95_update_to_paint_ms: round(median(
        longGames.map((audit) => audit.player.p95_update_to_paint_ms),
      )),
      websocket_received_bytes: round(median(
        longGames.map((audit) => audit.websocket.received_bytes),
      )),
    };
  }
  const avAudits = samples.map((sample) => sample.av).filter(Boolean);
  if (avAudits.length > 0) {
    summary.av = {
      audio_play_to_playing_ms: round(median(
        avAudits.map((audit) => audit.audio.play_to_playing_ms),
      )),
      video_play_to_playing_ms: round(median(
        avAudits.map((audit) => audit.video.play_to_playing_ms),
      )),
      repeated_body_bytes: round(median(
        avAudits.map((audit) => (
          audit.audio.repeated_body_bytes + audit.video.repeated_body_bytes
        )),
      )),
    };
  }
  return summary;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const python = process.env.CHGKA_BENCHMARK_PYTHON || defaultPython;
  const revision = gitRevision();
  const images = productionImageNames(revision);
  if (options.runtime === 'preview') {
    try {
      checked(python, ['-c', 'import fastapi, socketio, uvicorn'], { cwd: backendDir, capture: true });
    } catch (error) {
      throw new Error(
        `Backend-зависимости недоступны через ${python}. Создайте корневую .venv `
        + `и выполните python -m pip install -r backend/requirements-tools.txt.\n${error.message}`,
      );
    }
    if (!options.skipBuild) checked(process.execPath, [viteBin, 'build'], { cwd: frontendDir });
    if (!existsSync(path.join(frontendDir, 'dist', 'index.html'))) {
      throw new Error('frontend/dist не найден; уберите --skip-build или выполните npm run build');
    }
  } else {
    dockerChecked(['version', '--format', '{{.Server.Version}}'], { capture: true });
    if (!options.skipBuild) buildProductionImages(images);
  }

  let browser;
  try {
    browser = await chromium.launch({ headless: !options.headed });
  } catch (error) {
    throw new Error(
      `Chromium не установлен для Playwright. Выполните npm run benchmark:install.\n${error.message}`,
    );
  }

  const selectedProfiles = options.profile === 'all'
    ? Object.keys(PROFILES)
    : [options.profile];
  const result = {
    schema_version: 1,
    created_at: new Date().toISOString(),
    revision,
    working_tree_dirty: gitWorkingTreeDirty(),
    environment: {
      platform: process.platform,
      architecture: process.arch,
      node: process.version,
      browser: browser.version(),
      cpu_model: os.cpus()[0]?.model || 'unknown',
      logical_cpu_count: os.cpus().length,
      total_memory_bytes: os.totalmem(),
      headless: !options.headed,
      samples_per_profile: options.runs,
      backend_random_seed: benchmarkRandomSeed,
      device_scale_factor: options.deviceScaleFactor,
      runtime: options.runtime,
      intro_dwell_ms: options.introDwellMs,
      audit: options.audit,
    },
    profiles: {},
  };

  try {
    for (const profileName of selectedProfiles) {
      const settings = PROFILES[profileName];
      const samples = [];
      console.log(`\n[${profileName}] ${options.runs} sample(s)`);
      for (let sampleIndex = 1; sampleIndex <= options.runs; sampleIndex += 1) {
        const services = await startServices({
          runtime: options.runtime,
          python,
          images,
        });
        try {
          const sample = await runScenario(
            browser,
            services,
            settings,
            sampleIndex,
            options.deviceScaleFactor,
            options.introDwellMs,
            options.audit,
          );
          samples.push(sample);
          console.log(
            `  ${sampleIndex}/${options.runs}: ${sample.spin.fps} FPS, `
            + `reconnect ${sample.journey.reconnect_ms} ms`,
          );
        } finally {
          await stopServices(services);
        }
      }
      const summary = addAuditSummary(summarizeSamples(samples), samples);
      result.profiles[profileName] = { settings, samples, median: summary };
      printSummary(profileName, summary);
    }
  } finally {
    await browser.close();
  }

  const defaultOutput = path.join(repoDir, 'performance-results', `${timestampName()}.json`);
  const outputPath = path.resolve(process.cwd(), options.output || defaultOutput);
  await mkdir(path.dirname(outputPath), { recursive: true });
  await writeFile(outputPath, `${JSON.stringify(result, null, 2)}\n`, 'utf8');
  console.log(`\nОтчёт: ${outputPath}`);
}

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    for (const child of activeChildren) child.kill('SIGTERM');
    for (const service of [...activeDockerServices]) removeDockerService(service);
  });
}

main().catch(async (error) => {
  for (const child of [...activeChildren]) await stopProcess(child);
  for (const service of [...activeDockerServices]) removeDockerService(service);
  console.error(`Performance benchmark failed: ${error.message}`);
  process.exitCode = 1;
});
