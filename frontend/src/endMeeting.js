const ENDABLE_PHASES = new Set([
  'INTRO',
  'PRE_ROUND',
  'QUESTION_READING',
  'DISCUSSION',
  'TEAM_ANSWER',
  'POST_ROUND',
  'GAME_OVER',
]);

export function canEndMeeting(phase) {
  return ENDABLE_PHASES.has(phase);
}
