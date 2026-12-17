import { isAuthorMedia } from '../authorMedia';
import { BlackboxScreen } from './BlackboxPresentation';
import { FinalScreen } from './FinalScreen';
import { GameTable } from './GameTable';
import { IntroScreen } from './IntroScreen';
import { RespondentBanner } from './RespondentBanner';
import { ScoreBoard } from './ScoreBoard';
import { SharedMediaRenderer } from './SharedMediaRenderer';
import { TeamResources } from './TeamResources';

function showsIllustration(state) {
  return !state?.blackbox && state?.shared_media?.type === 'image' && !isAuthorMedia(state.shared_media);
}

export function playerStageWidth(state) {
  return showsIllustration(state) ? 'max-w-none' : 'max-w-[1200px]';
}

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

  const columns = showsIllustration(gameState)
    ? 'lg:grid-cols-[minmax(0,1fr)_clamp(14rem,17vw,18rem)]'
    : 'lg:grid-cols-[minmax(0,1fr)_minmax(280px,320px)]';
  return (
    <div className={`grid w-full items-start gap-4 ${columns}`}>
      <div className="flex min-w-0 flex-col items-center">
        {gameState?.blackbox ? (
          <BlackboxScreen />
        ) : (
          <SharedMediaRenderer player media={gameState?.shared_media} volume={mediaVolume} muted={muted}>
            <GameTable gameState={gameState} fitViewport />
          </SharedMediaRenderer>
        )}
      </div>
      <aside className="flex min-w-0 w-full flex-col items-center [overflow-wrap:anywhere] lg:sticky lg:top-4">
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
