const SECTORS_COUNT = 13;
const MIN_FULL_TURNS = 5;


export function normalizeDegrees(angle) {
  const numeric = Number(angle);
  if (!Number.isFinite(numeric)) return 0;
  return ((numeric % 360) + 360) % 360;
}


export function wheelRestAngle(gameState) {
  if (Number.isFinite(gameState?.target_angle)) {
    return normalizeDegrees(gameState.target_angle - 90);
  }
  const sector = Number(gameState?.current_sector);
  if (!Number.isInteger(sector) || sector < 1 || sector > SECTORS_COUNT) return 0;
  return normalizeDegrees(sector * (360 / SECTORS_COUNT));
}


export function wheelSpinTimeline(gameState, localNowMs = Date.now()) {
  if (
    !gameState?.is_spinning
    || !Number.isFinite(gameState.spin_duration)
    || gameState.spin_duration <= 0
    || !Number.isFinite(gameState.spin_started_at_ms)
    || !Number.isFinite(gameState.spin_server_now_ms)
    || !Number.isFinite(gameState.spin_received_at_ms)
    || !Number.isFinite(gameState.spin_start_angle)
    || !Number.isFinite(gameState.target_angle)
    || !Number.isFinite(localNowMs)
  ) {
    return null;
  }

  const durationMs = gameState.spin_duration * 1000;
  const elapsedBeforeSnapshot = Math.max(
    0,
    gameState.spin_server_now_ms - gameState.spin_started_at_ms,
  );
  const elapsedAfterSnapshot = Math.max(0, localNowMs - gameState.spin_received_at_ms);
  const elapsedMs = Math.min(durationMs, elapsedBeforeSnapshot + elapsedAfterSnapshot);
  const remainingMs = Math.max(0, durationMs - elapsedMs);

  const startAngle = normalizeDegrees(gameState.spin_start_angle);
  const targetAngle = normalizeDegrees(gameState.target_angle - 90);
  let delta = targetAngle - startAngle;
  if (delta <= 0) delta += 360;
  // Keep short spins at five turns. Derive longer spins from the original
  // duration so a reconnect uses exactly the same path and landing angle.
  const fullTurns = Math.max(MIN_FULL_TURNS, Math.round(gameState.spin_duration / 2));
  const finalAngle = startAngle + delta + fullTurns * 360;

  const fadeStartMs = durationMs / 2;
  const fadeLevel = elapsedMs <= fadeStartMs
    ? 1
    : Math.max(0, Math.min(1, remainingMs / (durationMs - fadeStartMs)));

  return {
    durationMs,
    elapsedMs,
    remainingMs,
    fadeStartMs,
    fadeLevel,
    startAngle,
    finalAngle,
  };
}


export function wheelAudioOffsetSeconds(timeline, audioDurationSeconds = null) {
  if (!timeline || !Number.isFinite(timeline.elapsedMs)) return 0;
  const elapsedSeconds = Math.max(0, timeline.elapsedMs / 1000);
  if (!Number.isFinite(audioDurationSeconds) || audioDurationSeconds <= 0) {
    return elapsedSeconds;
  }
  return elapsedSeconds % audioDurationSeconds;
}
