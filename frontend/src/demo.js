import { wheelRestAngle } from './wheelSpin.js';

export const DEMO_SPIN_SECONDS = 15;
export const DEMO_MUSIC = Object.freeze([
  { id: 'intro', label: 'Музыка вступления' },
  { id: 'tea', label: 'Музыкальная пауза' },
]);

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

export function startDemoSpin(previous, nowMs = Date.now(), random = Math.random()) {
  if (previous.is_spinning) return previous;
  const sector = 1 + Math.floor(Math.max(0, Math.min(0.999999, random)) * 13);
  return {
    ...previous,
    is_spinning: true,
    spin_id: previous.spin_id + 1,
    target_angle: 90 + sector * (360 / 13),
    playing_sector: sector,
    spin_duration: DEMO_SPIN_SECONDS,
    spin_start_angle: wheelRestAngle(previous),
    spin_started_at_ms: nowMs,
    spin_server_now_ms: nowMs,
    spin_received_at_ms: nowMs,
  };
}

export function finishDemoSpin(state, expectedSpinId) {
  if (!state.is_spinning || state.spin_id !== expectedSpinId) return state;
  return { ...state, is_spinning: false, current_sector: state.playing_sector };
}
