export const PLAYER_MIRROR_READY = 'chgka:player-mirror-ready';
export const PLAYER_MIRROR_STATE = 'chgka:player-mirror-state';

export function isPlayerMirrorMessage(event, peer, origin, type) {
  return Boolean(peer && event.source === peer && event.origin === origin && event.data?.type === type);
}

// Select only what the ordinary player view renders from the shared state_update.
// Do not send the host's session, log, pack, private media or question data.
export function playerMirrorState(state) {
  if (!state?.phase) return null;

  const {
    phase, score, current_sector, target_angle, spin_duration, spin_started_at_ms,
    spin_server_now_ms, spin_start_angle, spin_id, spin_received_at_ms,
    used_questions, is_spinning, question_types, team, round, intro, shared_media,
    blackbox, award,
  } = state;
  return {
    phase, score, current_sector, target_angle, spin_duration, spin_started_at_ms,
    spin_server_now_ms, spin_start_angle, spin_id, spin_received_at_ms,
    used_questions, is_spinning, question_types, intro, award,
    team: team && {
      captain: team.captain && { name: team.captain.name },
      earned_minutes: team.earned_minutes,
      credit: team.credit && {
        used: team.credit.used,
        debt: team.credit.debt,
        forced: team.credit.forced,
        repayment_scheduled: team.credit.repayment_scheduled,
      },
    },
    round: round && { kind: round.kind, respondent: round.respondent && { name: round.respondent.name } },
    shared_media: shared_media && { ...shared_media, received_at_ms: spin_received_at_ms },
    blackbox: Boolean(blackbox),
  };
}
