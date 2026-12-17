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


test('short and TV spins scale whole turns while landing at the same raw angle', () => {
  for (const [seconds, turns] of [
    [5, 5], [7.5, 5], [10, 5],
    [34, 17], [35.5, 18], [38, 19], [40, 20], [42, 21],
  ]) {
    const spin = activeSpin({ spin_duration: seconds, spin_start_angle: 350, target_angle: 100 });
    const timeline = wheelSpinTimeline(spin, 100_000);
    assert.equal(timeline.finalAngle - timeline.startAngle, turns * 360 + 20);
    assert.equal(timeline.finalAngle % 360, wheelRestAngle(spin));
  }
});


test('a late TV reconnect seeks the same rotation, music offset and fade as continuous play', () => {
  const spin = activeSpin({ spin_duration: 38, spin_server_now_ms: 10_000 });
  const continuous = wheelSpinTimeline(spin, 128_500);
  const resumed = wheelSpinTimeline({
    ...spin, spin_server_now_ms: 38_000, spin_received_at_ms: 200_000,
  }, 200_500);

  assert.deepEqual(resumed, continuous);
  assert.equal(resumed.finalAngle, 19 * 360 + 120);
  assert.equal(resumed.remainingMs, 9_500);
  assert.equal(resumed.fadeLevel, 0.5);
  assert.equal(wheelAudioOffsetSeconds(resumed, 43.34), 28.5);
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
