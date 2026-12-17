import { wheelRestAngle } from './wheelSpin.js';

export function initialDemoState() {
  return {
    phase: 'PRE_ROUND', is_spinning: false, spin_id: 0,
    current_sector: 1, target_angle: null, used_questions: [],
    // Representative envelopes only; never fetched from the private pack.
    question_types: Array.from({ length: 13 }, (_, index) => (
      index === 1 ? 'blitz' : index === 6 ? 'superblitz' : 'normal'
    )),
  };
}

export function startDemoSpin(previous, { development = false, nowMs = Date.now(), random = Math.random } = {}) {
  if (previous.is_spinning) return previous;
  // Match backend/main.py's development/production wheel duration ranges.
  const [minimum, maximum] = development ? [5, 10] : [34, 42];
  return {
    ...previous,
    is_spinning: true,
    spin_id: previous.spin_id + 1,
    spin_duration: minimum + (maximum - minimum) * random(),
    spin_start_angle: wheelRestAngle(previous),
    target_angle: random() * 360,
    spin_started_at_ms: nowMs,
    spin_server_now_ms: nowMs,
    spin_received_at_ms: nowMs,
  };
}

export function finishDemoSpin(state, expectedSpinId) {
  if (!state.is_spinning || state.spin_id !== expectedSpinId) return state;
  return { ...state, is_spinning: false };
}
