import test from 'node:test';
import assert from 'node:assert/strict';
import { DEMO_SPIN_SECONDS, finishDemoSpin, initialDemoState, startDemoSpin } from './demo.js';
import { wheelRestAngle, wheelSpinTimeline } from './wheelSpin.js';

test('demo builds a real wheel timeline without a pack or live session', () => {
  const state = initialDemoState();
  assert.equal(state.question_types.length, 13);
  const spin = startDemoSpin(state, 10000, 0.99);
  assert.equal(spin.playing_sector, 13);
  assert.equal(spin.spin_start_angle, wheelRestAngle(state));
  const timeline = wheelSpinTimeline(spin, 10000);
  assert.equal(timeline.elapsedMs, 0);
  assert.equal(timeline.durationMs, DEMO_SPIN_SECONDS * 1000);
  assert.ok(timeline.finalAngle > timeline.startAngle + 5 * 360);
  assert.equal(state.is_spinning, false, 'input is not mutated');
});

test('repeated start and stale completion cannot disturb another demo spin', () => {
  const first = startDemoSpin(initialDemoState(), 10000, 0);
  assert.equal(startDemoSpin(first), first);
  const finished = finishDemoSpin(first, first.spin_id);
  assert.equal(finished.is_spinning, false);
  assert.equal(finished.current_sector, 1);
  assert.deepEqual(finished.used_questions, []);
  const next = startDemoSpin(finished, 30000, 0.5);
  assert.equal(next.spin_id, first.spin_id + 1);
  assert.equal(next.spin_start_angle, wheelRestAngle(finished));
  assert.equal(finishDemoSpin(next, first.spin_id), next);
  assert.equal(finishDemoSpin(finished, first.spin_id), finished);
});
