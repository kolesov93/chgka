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

export function startDemoSpin(previous) {
  if (previous.is_spinning) return previous;
  return {
    ...previous,
    is_spinning: true,
    spin_id: previous.spin_id + 1,
  };
}

export function finishDemoSpin(state, expectedSpinId) {
  if (!state.is_spinning || state.spin_id !== expectedSpinId) return state;
  return { ...state, is_spinning: false };
}
