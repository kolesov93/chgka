import { awardCandidateDetail } from '../awardVoting';


function CandidateCard({ candidate, winner = false }) {
  return (
    <div className={`rounded-lg border px-4 py-3 ${
      winner
        ? 'border-amber-400 bg-amber-900/40 ring-1 ring-amber-300'
        : 'border-slate-700 bg-slate-950/40'
    }`}>
      <div className="font-black text-white">{candidate.title}</div>
      <div className="mt-1 text-xs text-slate-400">{awardCandidateDetail(candidate)}</div>
    </div>
  );
}


export function AwardPresentation({ award }) {
  if (!award || award.mode === 'none' || award.status === 'pending') return null;

  if (award.status === 'finalized' && award.winner) {
    return (
      <section className="mt-4 w-full max-w-xl rounded-2xl border border-amber-500/70 bg-amber-950/35 p-6 text-center shadow-xl">
        <div className="text-[10px] font-black uppercase tracking-[0.25em] text-amber-400">
          Итог голосования
        </div>
        <h3 className="mt-2 text-2xl font-black text-white">{award.winner.title}</h3>
        <div className="mt-1 text-sm text-amber-200">{awardCandidateDetail(award.winner)}</div>
      </section>
    );
  }

  return (
    <section className="mt-4 w-full max-w-xl rounded-2xl border border-violet-700/70 bg-violet-950/30 p-5">
      <div className="text-center text-[10px] font-black uppercase tracking-[0.25em] text-violet-300">
        Кандидаты на награду
      </div>
      <div className="mt-4 grid gap-2 sm:grid-cols-2">
        {(award.candidates || []).map((candidate) => (
          <CandidateCard key={candidate.candidate_id} candidate={candidate} />
        ))}
      </div>
      <p className="mt-4 text-center text-xs text-slate-400">
        Ведущий по очереди принимает голоса по видеосвязи.
      </p>
    </section>
  );
}
