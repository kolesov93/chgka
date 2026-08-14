import { useEffect, useMemo, useState } from 'react';

import { awardCandidateDetail, awardLeaders, nextUnvotedParticipant } from '../awardVoting';
import { responseMessage } from '../uiText';


export function AwardVotingControls({ award, socket, addNotification }) {
  const [selectedVoterId, setSelectedVoterId] = useState(null);
  const [choosingTieWinner, setChoosingTieWinner] = useState(false);
  const voters = award?.voters || [];
  const candidates = award?.candidates || [];
  const votes = award?.votes || {};
  const tally = award?.tally || {};
  const leaders = useMemo(() => awardLeaders(candidates, tally), [candidates, tally]);
  const selectedVoter = voters.find((voter) => voter.participant_id === selectedVoterId) || null;

  useEffect(() => {
    if (award?.status !== 'voting') {
      setSelectedVoterId(null);
      setChoosingTieWinner(false);
      return;
    }
    if (!selectedVoterId || !voters.some((voter) => voter.participant_id === selectedVoterId)) {
      setSelectedVoterId(nextUnvotedParticipant(voters, votes)?.participant_id || voters[0]?.participant_id || null);
    }
  }, [award?.status, selectedVoterId, voters, votes]);

  const emit = (event, payload, fallback, onSuccess) => {
    socket.emit(event, payload, (response) => {
      if (!response?.ok) {
        addNotification?.({ type: 'warning', message: responseMessage(response, fallback) });
        return;
      }
      onSuccess?.(response.award);
    });
  };

  if (!award || award.mode === 'none') {
    return (
      <div className="rounded border border-slate-700 bg-slate-900/40 p-3 text-center text-xs font-bold text-slate-500">
        Голосование для этой игры отключено
      </div>
    );
  }

  if (award.status === 'pending') {
    return (
      <button
        type="button"
        onClick={() => emit('admin_start_award_voting', {}, 'Не удалось начать голосование')}
        className="w-full rounded bg-violet-700 px-3 py-3 text-xs font-black uppercase tracking-wider text-white hover:bg-violet-600"
      >
        Начать голосование
      </button>
    );
  }

  if (award.status === 'finalized') {
    return (
      <div className="rounded border border-amber-700/60 bg-amber-950/25 p-3 text-center text-xs font-bold text-amber-300">
        Победитель: {award.winner?.title || '—'}
      </div>
    );
  }

  const recordVote = (candidateId) => {
    if (!selectedVoterId) return;
    emit(
      'admin_record_award_vote',
      { voter_id: selectedVoterId, candidate_id: candidateId },
      'Не удалось записать голос',
      (nextAward) => {
        const next = nextUnvotedParticipant(
          nextAward?.voters || voters,
          nextAward?.votes || votes,
          selectedVoterId,
        );
        if (next) setSelectedVoterId(next.participant_id);
      },
    );
  };

  const finalize = (winnerCandidateId = null) => emit(
    'admin_finalize_award_voting',
    winnerCandidateId ? { winner_candidate_id: winnerCandidateId } : {},
    'Не удалось завершить голосование',
    () => setChoosingTieWinner(false),
  );

  const recordedCount = Object.keys(votes).length;

  return (
    <div className="flex flex-col gap-3 rounded border border-violet-800/60 bg-violet-950/20 p-3">
      <div className="flex items-center justify-between text-[10px] font-black uppercase tracking-widest text-violet-300">
        <span>Голосование</span>
        <span>{recordedCount}/{voters.length}</span>
      </div>

      <div className="flex flex-wrap gap-1.5">
        {voters.map((voter) => {
          const selected = voter.participant_id === selectedVoterId;
          const voted = Boolean(votes[voter.participant_id]);
          return (
            <button
              key={voter.participant_id}
              type="button"
              onClick={() => setSelectedVoterId(voter.participant_id)}
              className={`rounded border px-2 py-1.5 text-[10px] font-bold ${
                selected
                  ? 'border-violet-300 bg-violet-700 text-white'
                  : voted
                    ? 'border-emerald-800 bg-emerald-950/40 text-emerald-300'
                    : 'border-slate-700 bg-slate-900 text-slate-300'
              }`}
            >
              {voted ? '✓ ' : ''}{voter.label || voter.name}
            </button>
          );
        })}
      </div>

      {selectedVoter && (
        <div>
          <div className="mb-2 text-xs font-bold text-white">
            Голосует: {selectedVoter.label || selectedVoter.name}
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            {candidates.map((candidate) => {
              const selfVote = candidate.kind === 'participant'
                && candidate.participant_id === selectedVoter.participant_id;
              const selected = votes[selectedVoter.participant_id] === candidate.candidate_id;
              return (
                <button
                  key={candidate.candidate_id}
                  type="button"
                  disabled={selfVote}
                  onClick={() => recordVote(candidate.candidate_id)}
                  title={selfVote ? 'Нельзя голосовать за себя' : awardCandidateDetail(candidate)}
                  className={`min-h-10 rounded border px-2 py-1.5 text-left text-xs font-bold disabled:cursor-not-allowed disabled:opacity-30 ${
                    selected
                      ? 'border-amber-400 bg-amber-700 text-white ring-1 ring-amber-300'
                      : 'border-slate-700 bg-slate-900 text-slate-200 hover:border-violet-500'
                  }`}
                >
                  {candidate.title}
                </button>
              );
            })}
          </div>
        </div>
      )}

      <div className="rounded bg-slate-950/50 p-2">
        <div className="mb-1 text-[9px] font-bold uppercase tracking-wider text-slate-500">Текущий счёт</div>
        {candidates.map((candidate) => (
          <div key={candidate.candidate_id} className="flex justify-between gap-3 text-xs text-slate-300">
            <span className="truncate">{candidate.title}</span>
            <span className="font-black tabular-nums text-white">{tally[candidate.candidate_id] || 0}</span>
          </div>
        ))}
      </div>

      {choosingTieWinner ? (
        <div className="rounded border border-amber-700/60 bg-amber-950/30 p-2">
          <div className="mb-2 text-xs font-bold text-amber-300">Ничья. Выберите победителя среди лидеров:</div>
          <div className="grid grid-cols-2 gap-1.5">
            {leaders.map((candidate) => (
              <button
                key={candidate.candidate_id}
                type="button"
                onClick={() => finalize(candidate.candidate_id)}
                className="rounded bg-amber-700 px-2 py-2 text-xs font-bold text-white hover:bg-amber-600"
              >
                {candidate.title}
              </button>
            ))}
          </div>
          <button type="button" onClick={() => setChoosingTieWinner(false)} className="mt-2 w-full text-[10px] text-slate-400 hover:text-white">
            Отмена
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => (leaders.length > 1 ? setChoosingTieWinner(true) : finalize())}
          className="w-full rounded bg-emerald-700 px-3 py-2 text-xs font-black uppercase tracking-wider text-white hover:bg-emerald-600"
        >
          Завершить голосование
        </button>
      )}
      {recordedCount < voters.length && (
        <p className="text-center text-[10px] text-slate-500">
          Можно завершить без голосов отсутствующих участников.
        </p>
      )}
    </div>
  );
}
