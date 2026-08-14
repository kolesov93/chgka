export const AWARD_MODE_BEST = 'best';
export const AWARD_MODE_NONE = 'none';

export function awardModeLabel(mode) {
  return mode === AWARD_MODE_NONE ? 'Без голосования' : 'Лучший игрок/вопрос';
}

export function awardCandidateDetail(candidate) {
  if (!candidate) return '';
  if (candidate.kind === 'question') {
    const part = Number.isInteger(candidate.part_index)
      ? ` · часть ${candidate.part_index + 1}`
      : '';
    return `Сектор ${candidate.sector}${part}${candidate.author ? ` · ${candidate.author}` : ''}`;
  }
  return 'Знаток';
}

export function nextUnvotedParticipant(voters = [], votes = {}, afterId = null) {
  if (voters.length === 0) return null;
  const start = Math.max(0, voters.findIndex((voter) => voter.participant_id === afterId) + 1);
  const ordered = [...voters.slice(start), ...voters.slice(0, start)];
  return ordered.find((voter) => !votes[voter.participant_id]) || null;
}

export function awardLeaders(candidates = [], tally = {}) {
  if (candidates.length === 0) return [];
  const maximum = Math.max(...candidates.map((candidate) => tally[candidate.candidate_id] || 0));
  return candidates.filter((candidate) => (tally[candidate.candidate_id] || 0) === maximum);
}
