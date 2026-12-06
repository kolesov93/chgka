import { GameTable } from './components/GameTable';
import { GameHistoryScreen } from './components/GameHistoryScreen';
import { ScoreBoard } from './components/ScoreBoard';
import { LoginScreen } from './components/LoginScreen';
import { WaitingRoom } from './components/WaitingRoom';
import { AdminControls } from './components/AdminControls';
import { AdminQuestionPanel } from './components/AdminQuestionPanel';
import { AdminMediaPanel } from './components/AdminMediaPanel';
import { HostQuestionLayout } from './components/HostQuestionLayout';
import { HostQuestionStatus } from './components/HostQuestionStatus';
import { AwardVotingControls } from './components/AwardVotingControls';
import { BlackboxAudio, BlackboxScreen } from './components/BlackboxPresentation';
import { FinalScreen } from './components/FinalScreen';
import { IntroScreen } from './components/IntroScreen';
import { NotificationsPanel } from './components/NotificationsPanel';
import { SharedMediaRenderer } from './components/SharedMediaRenderer';
import { UserHeader } from './components/UserHeader';
import { RespondentBanner } from './components/RespondentBanner';
import { CaptainControls } from './components/CaptainControls';
import { TeamResources } from './components/TeamResources';
import { useDiscussionTimer } from './hooks/useDiscussionTimer';
import { useGameSession } from './hooks/useGameSession';
import { useGameSound } from './hooks/useGameSound';
import { useSocketSoundEvents } from './hooks/useSocketSoundEvents';
import { useSoundFade } from './hooks/useSoundFade';
import { useAdminQuestionMedia } from './hooks/useAdminQuestionMedia';
import { socket } from './socket';
import { phaseLabel } from './uiText';
import { ENTRYPOINT_ADMIN_HISTORY } from './entrypoint';

function GameApp({ entrypoint }) {
  const {
    gameState,
    gameSettings,
    players,
    myRole,
    myName,
    myGroupId,
    packInfo,
    personalQuestions,
    adminQuestion,
    currentGameMode,
    gameModeLoading,
    adminAward,
    isConnected,
    hasJoined,
    isPending,
    sessionNotice,
    notifications,
    addNotification,
    dismissNotification,
    changeCurrentGameMode,
    logout,
  } = useGameSession(entrypoint);

  const soundFadeMultiplier = useSoundFade(gameSettings?.sound_control);
  const gameSoundVolume = gameSettings?.volume ?? 1;
  const effectiveMediaVolume = (gameSettings?.media_volume ?? 1) * soundFadeMultiplier;
  const { playSound, stopAllSounds } = useGameSound(
    gameState,
    gameSoundVolume,
    soundFadeMultiplier,
  );
  useSocketSoundEvents(playSound, stopAllSounds);

  const phase = gameState?.phase || 'LOGIN';
  const isAdmin = myRole === 'admin';
  const isIntro = phase === 'INTRO';
  const isPreRound = phase === 'PRE_ROUND';
  const isDiscussion = phase === 'DISCUSSION';
  const isGameOver = phase === 'GAME_OVER';
  const round = gameState?.round || null;
  const showTableForAdmin = isPreRound || !!gameState?.is_spinning;
  const showPlayerGameStage = !isAdmin && !isIntro && !isGameOver;
  const sharedMedia = gameState?.shared_media || null;
  const blackbox = gameState?.blackbox || null;
  const questionPanelKey = `${round?.sector ?? ''}:${round?.kind ?? ''}:${round?.part_index ?? ''}`;
  const showHostQuestionStage = isAdmin && !gameState?.is_spinning && [
    'QUESTION_READING', 'DISCUSSION', 'TEAM_ANSWER', 'POST_ROUND',
  ].includes(phase);
  // Public round state and private text arrive as separate socket events.
  // Never resolve an old part's media against the newly selected round.
  const currentAdminQuestion = showHostQuestionStage
    && adminQuestion?.sector === round?.sector
    && adminQuestion?.kind === round?.kind
    && (adminQuestion?.part_index ?? 0) === (round?.part_index ?? 0)
    ? adminQuestion : null;
  const questionMedia = useAdminQuestionMedia({
    adminQuestion: currentAdminQuestion,
    questionKey: showHostQuestionStage ? `${gameState?.spin_id ?? ''}:${questionPanelKey}` : null,
    phase,
    sharedMedia: showHostQuestionStage ? sharedMedia : null,
    blackbox: showHostQuestionStage ? blackbox : null,
    volume: effectiveMediaVolume,
    addNotification,
    socketClient: socket,
  });

  const { discussionRemaining, markTenSecondsNotified } = useDiscussionTimer({
    isAdmin,
    isDiscussion,
    timer: gameState?.timer,
    addNotification,
    playSound,
  });

  const userHeader = <UserHeader name={myName} role={myRole} onLogout={logout} />;
  const notificationsPanel = (
    <NotificationsPanel notifications={notifications} onDismiss={dismissNotification} />
  );

  if (!isAdmin && !hasJoined) {
    return (
      <LoginScreen
        socket={socket}
        entrypoint={entrypoint}
        sessionNotice={sessionNotice}
      />
    );
  }

  if (!isAdmin && isPending) {
    return (
      <div className="min-h-screen bg-slate-900 text-white flex items-center justify-center relative">
        {userHeader}
        <div className="text-center">
          <div className="text-6xl mb-6">⏳</div>
          <h1 className="text-3xl font-bold mb-4 text-yellow-500">Ожидание одобрения</h1>
          <p className="text-slate-400 mb-2">Игра уже началась</p>
        </div>
      </div>
    );
  }

  if (phase === 'LOGIN') {
    if (isAdmin) {
      return (
        <>
          {notificationsPanel}
          {userHeader}
          <WaitingRoom
            socket={socket}
            players={players}
            captain={gameState?.team?.captain}
            currentGameMode={currentGameMode}
            gameModeLoading={gameModeLoading}
            onGameModeChange={changeCurrentGameMode}
            awardMode={gameState?.award?.mode}
            addNotification={addNotification}
          />
        </>
      );
    }

    return (
      <div className="min-h-screen bg-slate-900 text-white flex items-center justify-center relative">
        {userHeader}
        <div className="text-center">
          <h1 className="text-4xl font-bold mb-4 text-yellow-500">Ожидание начала игры</h1>
          <p className="text-sm text-slate-500">
            {gameState?.award?.mode === 'none'
              ? 'После игры голосования не будет'
              : 'После игры выберем лучшего игрока или вопрос'}
          </p>
        </div>
      </div>
    );
  }

  const mainStage = (
      <div className={`min-w-0 flex-1 flex flex-col items-center w-full ${showHostQuestionStage ? '' : isAdmin ? 'max-w-3xl' : 'max-w-[1200px]'}`}>
        <div className="w-full flex justify-between items-center mb-4">
          <h1 className="text-xl font-bold text-slate-400 flex items-center gap-2">
            Что? Где? Когда?
            <span className={`w-2 h-2 rounded-full ${isConnected ? 'bg-green-500' : 'bg-red-500'}`} />
          </h1>
          {isAdmin && !showHostQuestionStage && (
            <div className="text-xs text-slate-500 uppercase font-bold">
              Фаза: {phaseLabel(phase)}
            </div>
          )}
        </div>

        {!isIntro && !showPlayerGameStage && !showHostQuestionStage && <ScoreBoard score={gameState?.score} />}

        {!isIntro && !showPlayerGameStage && !showHostQuestionStage && <TeamResources team={gameState?.team} />}

        {!isIntro && !isGameOver && !showPlayerGameStage && !showHostQuestionStage && (
          <RespondentBanner
            respondent={round?.respondent}
            superblitz={round?.kind === 'superblitz'}
          />
        )}

        {blackbox && (
          <div className="w-full">
            <BlackboxAudio
              blackbox={blackbox}
              volume={gameSoundVolume * soundFadeMultiplier}
              onEnded={isAdmin
                ? (payload) => socket.emit('admin_blackbox_ended', payload)
                : null}
            />
          </div>
        )}

        {isIntro ? (
          <div className="mb-4 flex w-full justify-center">
            <IntroScreen
              intro={gameState?.intro}
              isAdmin={isAdmin}
              introHtml={isAdmin ? packInfo?.intro_html : null}
            />
          </div>
        ) : isGameOver ? (
          <div className="w-full flex justify-center mb-4">
            <FinalScreen score={gameState?.score} award={gameState?.award}>
              {isAdmin && gameState?.award?.status !== 'finalized' ? (
                <div className="mt-4 w-full max-w-xl">
                  <AwardVotingControls
                    award={adminAward}
                    socket={socket}
                    addNotification={addNotification}
                  />
                </div>
              ) : undefined}
            </FinalScreen>
          </div>
        ) : showPlayerGameStage ? (
          <div className="grid w-full items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(280px,320px)]">
            <div className="flex min-w-0 justify-center">
              {blackbox ? (
                <BlackboxScreen />
              ) : (
                <SharedMediaRenderer media={sharedMedia} volume={effectiveMediaVolume}>
                  <GameTable
                    gameState={gameState}
                    fitViewport
                  />
                </SharedMediaRenderer>
              )}
            </div>
            <aside className="flex w-full flex-col items-center lg:sticky lg:top-4">
              <ScoreBoard score={gameState?.score} />
              <TeamResources team={gameState?.team} />
              <RespondentBanner
                respondent={round?.respondent}
                superblitz={round?.kind === 'superblitz'}
              />
              <CaptainControls
                gameState={gameState}
                myGroupId={myGroupId}
                isConnected={isConnected}
                addNotification={addNotification}
              />
            </aside>
          </div>
        ) : isAdmin && !showTableForAdmin ? (
          <div className="w-full flex justify-center mb-4">
            <div className="w-full">
              <AdminQuestionPanel
                adminQuestion={currentAdminQuestion}
                phase={phase}
                controller={questionMedia}
              />
            </div>
          </div>
        ) : blackbox ? (
          <div className="w-full flex justify-center mb-4">
            <BlackboxScreen />
          </div>
        ) : (
          <div className="w-full flex justify-center mb-4">
            <SharedMediaRenderer media={sharedMedia} volume={effectiveMediaVolume}>
              <GameTable
                gameState={gameState}
                isAdmin={isAdmin}
                questionTitles={packInfo?.question_titles || null}
              />
            </SharedMediaRenderer>
          </div>
        )}
      </div>
  );
  const hostControls = isAdmin ? (
        <AdminControls
          gameState={gameState}
          gameSettings={gameSettings}
          players={players}
          personalQuestions={personalQuestions}
          discussionRemaining={discussionRemaining}
          onTenSeconds={markTenSecondsNotified}
          stopAllSounds={stopAllSounds}
          addNotification={addNotification}
          currentGameMode={currentGameMode}
          gameModeLoading={gameModeLoading}
          onGameModeChange={changeCurrentGameMode}
          questionMode={showHostQuestionStage}
          statusPanel={showHostQuestionStage ? <HostQuestionStatus gameState={gameState} /> : null}
          mediaPanel={showHostQuestionStage ? <AdminMediaPanel controller={questionMedia} /> : null}
        />
  ) : null;

  return (
    <div
      className={`min-h-screen p-4 text-white relative ${
        showHostQuestionStage
          ? 'pt-16'
          : 'flex flex-col lg:flex-row lg:items-start lg:justify-center gap-8'
      } ${isAdmin ? 'bg-indigo-950' : 'bg-slate-900'}`}
    >
      {notificationsPanel}
      {userHeader}
      {showHostQuestionStage ? (
        <HostQuestionLayout sidebar={hostControls}>{mainStage}</HostQuestionLayout>
      ) : (
        <>{mainStage}{hostControls}</>
      )}
    </div>
  );
}

function HistoryApp({ entrypoint }) {
  const {
    myRole,
    myName,
    sessionNotice,
    notifications,
    addNotification,
    dismissNotification,
    logout,
  } = useGameSession(entrypoint);
  const isAdmin = myRole === 'admin';

  if (!isAdmin) {
    return (
      <LoginScreen
        socket={socket}
        entrypoint={entrypoint}
        sessionNotice={sessionNotice}
      />
    );
  }

  return (
    <div className="relative min-h-screen">
      <NotificationsPanel
        notifications={notifications}
        onDismiss={dismissNotification}
      />
      <UserHeader name={myName} role={myRole} onLogout={logout} />
      <GameHistoryScreen socket={socket} addNotification={addNotification} />
    </div>
  );
}

function App({ entrypoint }) {
  if (entrypoint === ENTRYPOINT_ADMIN_HISTORY) {
    return <HistoryApp entrypoint={entrypoint} />;
  }
  return <GameApp entrypoint={entrypoint} />;
}

export default App;
