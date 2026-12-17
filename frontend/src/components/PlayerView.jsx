import { BlackboxScreen } from './BlackboxPresentation';
import { FinalScreen } from './FinalScreen';
import { GameTable } from './GameTable';
import { IntroScreen } from './IntroScreen';
import { RespondentBanner } from './RespondentBanner';
import { ScoreBoard } from './ScoreBoard';
import { SharedMediaRenderer } from './SharedMediaRenderer';
import { TeamResources } from './TeamResources';

export function PlayerView({
  gameState,
  mediaVolume = 1,
  muted = false,
  onIntroBoundaryReady,
  children,
}) {
  const phase = gameState?.phase || 'LOGIN';

  if (phase === 'LOGIN') {
    return (
      <div className="text-center">
        <h1 className="mb-4 text-4xl font-bold text-yellow-500">Ожидание начала игры</h1>
        <p className="text-sm text-slate-500">
          {gameState?.award?.mode === 'none'
            ? 'После игры голосования не будет'
            : 'После игры выберем лучшего игрока или вопрос'}
        </p>
      </div>
    );
  }

  if (phase === 'INTRO') {
    return (
      <div className="mb-4 flex w-full justify-center">
        <IntroScreen intro={gameState?.intro} onBoundaryReady={onIntroBoundaryReady} />
      </div>
    );
  }

  if (phase === 'GAME_OVER') {
    return (
      <>
        <ScoreBoard score={gameState?.score} />
        <TeamResources team={gameState?.team} />
        <div className="mb-4 flex w-full justify-center">
          <FinalScreen score={gameState?.score} award={gameState?.award} />
        </div>
      </>
    );
  }

  return (
    <div className="grid w-full items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(280px,320px)]">
      <div className="flex min-w-0 justify-center">
        {gameState?.blackbox ? (
          <BlackboxScreen />
        ) : (
          <SharedMediaRenderer media={gameState?.shared_media} volume={mediaVolume} muted={muted}>
            <GameTable gameState={gameState} fitViewport />
          </SharedMediaRenderer>
        )}
      </div>
      <aside className="flex w-full flex-col items-center lg:sticky lg:top-4">
        <ScoreBoard score={gameState?.score} />
        <TeamResources team={gameState?.team} />
        <RespondentBanner
          respondent={gameState?.round?.respondent}
          superblitz={gameState?.round?.kind === 'superblitz'}
        />
        {children}
      </aside>
    </div>
  );
}
