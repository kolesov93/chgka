import test from 'node:test';
import assert from 'node:assert/strict';

import {
  wheelAudioOffsetSeconds,
  wheelRestAngle,
  wheelSpinTimeline,
} from './wheelSpin.js';


function activeSpin(overrides = {}) {
  return {
    current_sector: 2,
    target_angle: 210,
    spin_duration: 10,
    spin_started_at_ms: 10_000,
    spin_server_now_ms: 13_000,
    spin_received_at_ms: 100_000,
    spin_start_angle: 30,
    spin_id: 4,
    is_spinning: true,
    ...overrides,
  };
}


test('reconnected wheel seeks animation to the server-authoritative elapsed time', () => {
  const timeline = wheelSpinTimeline(activeSpin(), 101_500);

  assert.equal(timeline.durationMs, 10_000);
  assert.equal(timeline.elapsedMs, 4_500);
  assert.equal(timeline.remainingMs, 5_500);
  assert.equal(timeline.startAngle, 30);
  assert.equal(timeline.finalAngle, 1_920);
  assert.equal(timeline.fadeLevel, 1);
});


test('reconnected wheel resumes the second-half sound fade instead of restarting loudly', () => {
  const timeline = wheelSpinTimeline(activeSpin({ spin_server_now_ms: 17_500 }), 100_000);

  assert.equal(timeline.elapsedMs, 7_500);
  assert.equal(timeline.remainingMs, 2_500);
  assert.equal(timeline.fadeLevel, 0.5);
  assert.equal(wheelAudioOffsetSeconds(timeline), 7.5);
  assert.equal(wheelAudioOffsetSeconds(timeline, 3), 1.5);
});


test('wheel timeline clamps late snapshots at the completed frame', () => {
  const timeline = wheelSpinTimeline(activeSpin({ spin_server_now_ms: 25_000 }), 101_000);

  assert.equal(timeline.elapsedMs, 10_000);
  assert.equal(timeline.remainingMs, 0);
  assert.equal(timeline.fadeLevel, 0);
});


test('wheel uses the last raw arrow angle as its static rest position', () => {
  assert.equal(wheelRestAngle({ target_angle: 210, current_sector: 2 }), 120);
  assert.ok(Math.abs(wheelRestAngle({ target_angle: null, current_sector: 1 }) - (360 / 13)) < 1e-9);
  assert.equal(wheelSpinTimeline({ is_spinning: true }), null);
});
