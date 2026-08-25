import assert from 'node:assert/strict';
import test from 'node:test';

import {
  compareSummaries,
  frameMetrics,
  median,
  percentile,
  summarizeSamples,
} from './metrics.mjs';

test('median handles odd, even, invalid and empty values', () => {
  assert.equal(median([9, 1, 5]), 5);
  assert.equal(median([4, 2]), 3);
  assert.equal(median([Number.NaN, 7]), 7);
  assert.equal(median([]), null);
});

test('percentile uses the nearest-rank definition', () => {
  assert.equal(percentile([40, 10, 30, 20], 0.5), 20);
  assert.equal(percentile([40, 10, 30, 20], 0.95), 40);
});

test('frame metrics report gaps, dropped frames and relevant long tasks', () => {
  const result = frameMetrics(
    [100, 116.67, 150, 166.67],
    [
      { startTime: 90, duration: 20 },
      { startTime: 120, duration: 60 },
      { startTime: 220, duration: 80 },
    ],
    { start_ms: 100, end_ms: 200 },
  );

  assert.equal(result.duration_ms, 100);
  assert.equal(result.frame_count, 4);
  assert.equal(result.estimated_dropped_frames, 1);
  assert.equal(result.slow_frame_count, 1);
  assert.equal(result.long_task_count, 2);
  assert.equal(result.long_task_total_ms, 80);
});

function sample(value) {
  return {
    journey: {
      admin_login_ms: value,
      player_join_ms: value,
      game_start_ms: value,
      table_ready_ms: value,
      question_ready_ms: value,
      reconnect_ms: value,
    },
    network: {
      http_encoded_bytes: value,
      ws_received_bytes: value,
      ws_sent_bytes: value,
    },
    cache: { warm_transfer_bytes: value, reuse_ratio: value / 100 },
    prefetch: {
      round_ready_ratio_at_spin_end: value / 100,
      round_ready_ratio: value / 100,
      round_elapsed_ms: value,
    },
    spin: {
      fps: value,
      p95_frame_gap_ms: value,
      max_frame_gap_ms: value,
      estimated_dropped_ratio: value / 100,
      long_task_total_ms: value,
    },
  };
}

test('sample summaries use medians for every comparison metric', () => {
  const summary = summarizeSamples([sample(10), sample(30), sample(20)]);

  assert.equal(summary.journey.admin_login_ms, 20);
  assert.equal(summary.network.http_encoded_bytes, 20);
  assert.equal(summary.spin.fps, 20);
  assert.equal(summary.cache.reuse_ratio, 0.2);
});

test('comparison normalizes improvement direction', () => {
  const before = summarizeSamples([sample(100)]);
  const after = structuredClone(before);
  before.spin.fps = 40;
  after.journey.admin_login_ms = 80;
  after.spin.fps = 50;

  const compared = compareSummaries(before, after);
  assert.equal(compared.find((item) => item.metric === 'journey.admin_login_ms').improvement_percent, 20);
  assert.equal(compared.find((item) => item.metric === 'spin.fps').improvement_percent, 25);
});
