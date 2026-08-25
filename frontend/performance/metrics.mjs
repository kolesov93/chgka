const FRAME_BUDGET_MS = 1000 / 60;

export const COMPARISON_METRICS = Object.freeze([
  ['journey.admin_login_ms', 'lower'],
  ['journey.player_join_ms', 'lower'],
  ['journey.game_start_ms', 'lower'],
  ['journey.table_ready_ms', 'lower'],
  ['journey.question_ready_ms', 'lower'],
  ['journey.reconnect_ms', 'lower'],
  ['network.http_encoded_bytes', 'lower'],
  ['network.ws_received_bytes', 'lower'],
  ['network.ws_sent_bytes', 'lower'],
  ['cache.warm_transfer_bytes', 'lower'],
  ['cache.reuse_ratio', 'higher'],
  ['prefetch.round_ready_ratio_at_spin_end', 'higher'],
  ['prefetch.round_ready_ratio', 'higher'],
  ['prefetch.round_elapsed_ms', 'lower'],
  ['spin.fps', 'higher'],
  ['spin.p95_frame_gap_ms', 'lower'],
  ['spin.max_frame_gap_ms', 'lower'],
  ['spin.estimated_dropped_ratio', 'lower'],
  ['spin.long_task_total_ms', 'lower'],
]);

export function median(values) {
  const numeric = values
    .filter((value) => Number.isFinite(value))
    .slice()
    .sort((left, right) => left - right);
  if (numeric.length === 0) return null;
  const middle = Math.floor(numeric.length / 2);
  if (numeric.length % 2 === 1) return numeric[middle];
  return (numeric[middle - 1] + numeric[middle]) / 2;
}

export function percentile(values, percentileValue) {
  const numeric = values
    .filter((value) => Number.isFinite(value))
    .slice()
    .sort((left, right) => left - right);
  if (numeric.length === 0) return null;
  const bounded = Math.max(0, Math.min(1, percentileValue));
  return numeric[Math.ceil(bounded * numeric.length) - 1] ?? numeric[0];
}

export function frameMetrics(frameTimestamps, longTasks = [], window = {}) {
  const timestamps = frameTimestamps.filter(Number.isFinite);
  const gaps = timestamps.slice(1).map((value, index) => value - timestamps[index]);
  const startMs = Number.isFinite(window.start_ms) ? window.start_ms : timestamps[0];
  const endMs = Number.isFinite(window.end_ms)
    ? window.end_ms
    : timestamps[timestamps.length - 1];
  const durationMs = Number.isFinite(startMs) && Number.isFinite(endMs)
    ? Math.max(0, endMs - startMs)
    : 0;
  const renderedIntervals = gaps.length;
  const estimatedDroppedFrames = gaps.reduce(
    (total, gap) => total + Math.max(0, Math.round(gap / FRAME_BUDGET_MS) - 1),
    0,
  );
  const totalFrameSlots = renderedIntervals + estimatedDroppedFrames;
  const relevantLongTasks = longTasks.filter((task) => (
    Number.isFinite(task?.startTime)
    && Number.isFinite(task?.duration)
    && (!Number.isFinite(startMs) || task.startTime + task.duration >= startMs)
    && (!Number.isFinite(endMs) || task.startTime <= endMs)
  ));

  return {
    duration_ms: round(durationMs),
    frame_count: timestamps.length,
    fps: round(durationMs > 0 ? renderedIntervals * 1000 / durationMs : 0),
    p95_frame_gap_ms: round(percentile(gaps, 0.95) ?? 0),
    max_frame_gap_ms: round(gaps.length ? Math.max(...gaps) : 0),
    slow_frame_count: gaps.filter((gap) => gap > 25).length,
    estimated_dropped_frames: estimatedDroppedFrames,
    estimated_dropped_ratio: round(
      totalFrameSlots > 0 ? estimatedDroppedFrames / totalFrameSlots : 0,
      4,
    ),
    long_task_count: relevantLongTasks.length,
    long_task_total_ms: round(
      relevantLongTasks.reduce((total, task) => total + task.duration, 0),
    ),
    max_long_task_ms: round(
      relevantLongTasks.length
        ? Math.max(...relevantLongTasks.map((task) => task.duration))
        : 0,
    ),
  };
}

export function getMetric(object, path) {
  return path.split('.').reduce((value, key) => value?.[key], object);
}

function setMetric(object, path, value) {
  const keys = path.split('.');
  let target = object;
  for (const key of keys.slice(0, -1)) {
    target[key] ||= {};
    target = target[key];
  }
  target[keys.at(-1)] = value;
}

export function summarizeSamples(samples) {
  const summary = {};
  for (const [path] of COMPARISON_METRICS) {
    setMetric(summary, path, round(median(samples.map((sample) => getMetric(sample, path)))));
  }
  return summary;
}

export function compareSummaries(reference, current) {
  return COMPARISON_METRICS.map(([path, direction]) => {
    const before = getMetric(reference, path);
    const after = getMetric(current, path);
    const deltaPercent = Number.isFinite(before) && before !== 0 && Number.isFinite(after)
      ? (after - before) / Math.abs(before) * 100
      : null;
    const improvementPercent = deltaPercent === null
      ? null
      : direction === 'higher' ? deltaPercent : -deltaPercent;
    return {
      metric: path,
      direction,
      reference: before,
      current: after,
      delta_percent: round(deltaPercent),
      improvement_percent: round(improvementPercent),
    };
  });
}

export function round(value, digits = 2) {
  if (!Number.isFinite(value)) return value ?? null;
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}
