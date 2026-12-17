import test from 'node:test';
import assert from 'node:assert/strict';
import { finishDemoSpin, initialDemoState, startDemoSpin } from './demo.js';
import { wheelRestAngle, wheelSpinTimeline } from './wheelSpin.js';

test('demo uses the real wheel timeline, deceleration target and audio fade', () => {
  const state = initialDemoState();
  assert.equal(state.question_types.length, 13);
  const spin = startDemoSpin(state, { nowMs: 10000, random: () => 0.5 });
  assert.equal(spin.is_spinning, true);
  assert.equal(spin.spin_duration, 38);
  assert.equal(spin.target_angle, 180);
  const timeline = wheelSpinTimeline(spin, 10000);
  assert.equal(timeline.startAngle, wheelRestAngle(state));
  assert.ok(timeline.finalAngle > timeline.startAngle + 5 * 360);
  assert.equal(timeline.durationMs, 38000);
  assert.equal(timeline.fadeLevel, 1);
  assert.equal(wheelSpinTimeline(spin, 38500).fadeLevel, 0.5);
  assert.equal(wheelSpinTimeline(spin, 48000).remainingMs, 0);
  assert.equal(wheelSpinTimeline(spin, 48000).fadeLevel, 0);
  assert.deepEqual(spin.used_questions, [], 'demo never consumes questions');
  assert.equal(state.is_spinning, false, 'input is not mutated');
});

test('duration ranges match development and production games', () => {
  for (const development of [true, false]) {
    const [minimum, maximum] = development ? [5, 10] : [34, 42];
    for (const random of [0, 0.5, 1]) {
      const spin = startDemoSpin(initialDemoState(), { development, random: () => random });
      assert.equal(spin.spin_duration, minimum + (maximum - minimum) * random);
    }
  }
});

test('repeated start and stale completion cannot disturb another demo spin', () => {
  const first = startDemoSpin(initialDemoState());
  assert.equal(startDemoSpin(first), first);
  const finished = finishDemoSpin(first, first.spin_id);
  assert.equal(finished.is_spinning, false);
  assert.equal(finished.current_sector, 1);
  assert.deepEqual(finished.used_questions, []);
  const next = startDemoSpin(finished);
  assert.equal(next.spin_id, first.spin_id + 1);
  assert.equal(next.spin_start_angle, wheelRestAngle(finished));
  assert.equal(finishDemoSpin(next, first.spin_id), next);
  assert.equal(finishDemoSpin(finished, first.spin_id), finished);
});
