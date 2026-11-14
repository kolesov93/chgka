import test from 'node:test';
import assert from 'node:assert/strict';
import { finishDemoSpin, initialDemoState, startDemoSpin } from './demo.js';

test('demo starts an indefinite local spin without a pack or live timeline', () => {
  const state = initialDemoState();
  assert.equal(state.question_types.length, 13);
  const spin = startDemoSpin(state);
  assert.equal(spin.is_spinning, true);
  assert.equal(spin.spin_duration, undefined, 'only the user stops this spin');
  assert.equal(spin.target_angle, null, 'no question is selected');
  assert.equal(state.is_spinning, false, 'input is not mutated');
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
  assert.equal(finishDemoSpin(next, first.spin_id), next);
  assert.equal(finishDemoSpin(finished, first.spin_id), finished);
});
