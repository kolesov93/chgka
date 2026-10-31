import { phaseLabel, questionKindLabel } from '../uiText';
import { ScoreBoard } from './ScoreBoard';
import { TeamResources } from './TeamResources';

export function HostQuestionStatus({ gameState }) {
  const round = gameState?.round;
  const isBlitz = round?.kind === 'blitz' || round?.kind === 'superblitz';
  const hasPart = isBlitz && typeof round?.part_index === 'number';
  return (
    <section aria-label="Счёт и текущий вопрос" className="flex flex-col gap-2">
      <div className="flex items-center gap-3">
        <ScoreBoard score={gameState?.score} compact />
        <div className="min-w-0 flex-1 text-xs">
          <div className="font-bold text-slate-200">{phaseLabel(gameState?.phase)}</div>
          <div className="mt-1 text-slate-400">
            Сектор {round?.sector ?? '—'}
            {isBlitz && ` · ${questionKindLabel(round.kind)}`}
            {hasPart && ` · ${round.part_index + 1}/3`}
          </div>
          {round?.respondent?.name && (
            <div className="mt-2 break-words text-violet-300">
              {round.kind === 'superblitz' ? 'Играет: ' : 'Отвечает: '}
              <span className="font-bold">{round.respondent.name}</span>
            </div>
          )}
        </div>
      </div>
      <TeamResources team={gameState?.team} compact />
    </section>
  );
}
