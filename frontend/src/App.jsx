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
import { IntroScreen, IntroScript } from './components/IntroScreen';
import { NotificationsPanel } from './components/NotificationsPanel';
import { PlayerView, playerStageWidth } from './components/PlayerView';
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
import { useHostReading } from './hooks/useHostReading';
import { useAdminQuestionMedia } from './hooks/useAdminQuestionMedia';
import { usePlayerMirror } from './hooks/usePlayerMirror';
import { markIntroBoundaryReady } from './mediaPrefetch';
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
  const hostIntro = isAdmin && isIntro;
  const isPreRound = phase === 'PRE_ROUND';
  const isDiscussion = phase === 'DISCUSSION';
  const isGameOver = phase === 'GAME_OVER';
  const round = gameState?.round || null;
  const showTableForAdmin = isPreRound || !!gameState?.is_spinning;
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

  const hostReading = useHostReading(questionMedia, round, gameState?.timer?.generation);

  const { discussionRemaining, markTenSecondsNotified } = useDiscussionTimer({
    isAdmin,
    isDiscussion,
    timer: gameState?.timer,
    addNotification,
    playSound,
  });

  const playerMirror = usePlayerMirror({ isAdmin, isConnected, gameState });
  const userHeader = (
    <UserHeader
      name={myName}
      role={myRole}
      onLogout={() => { playerMirror.close(); logout(); }}
      onOpenPlayerView={isAdmin ? () => {
        if (!playerMirror.open()) {
          addNotification({ type: 'warning', message: 'Разрешите всплывающие окна для сайта и нажмите «Вид игрока» ещё раз.' });
        }
      } : undefined}
    />
  );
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
            spinMode={gameSettings.spin_mode}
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
        <PlayerView gameState={gameState} />
      </div>
    );
  }

  const stageSize = !isAdmin ? playerStageWidth(gameState)
    : hostIntro ? 'min-h-0'
      : showHostQuestionStage ? '' : 'max-w-3xl';
  const mainStage = (
      <div className={`min-w-0 flex-1 flex flex-col items-center w-full ${stageSize}`}>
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

        {isAdmin && !isIntro && !showHostQuestionStage && <ScoreBoard score={gameState?.score} />}

        {isAdmin && !isIntro && !showHostQuestionStage && <TeamResources team={gameState?.team} />}

        {isAdmin && !isIntro && !isGameOver && !showHostQuestionStage && (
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

        {!isAdmin ? (
          <PlayerView
            gameState={gameState}
            mediaVolume={effectiveMediaVolume}
            onIntroBoundaryReady={markIntroBoundaryReady}
          >
            <CaptainControls
              gameState={gameState}
              myGroupId={myGroupId}
              isConnected={isConnected}
              addNotification={addNotification}
            />
          </PlayerView>
        ) : isIntro ? (
          <IntroScript introHtml={packInfo?.intro_html} />
        ) : isGameOver ? (
          <div className="w-full flex justify-center mb-4">
            <FinalScreen score={gameState?.score} award={gameState?.award}>
              {gameState?.award?.status !== 'finalized' ? (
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
        ) : !showTableForAdmin ? (
          <div className="w-full flex justify-center mb-4">
            <div className="w-full">
              <AdminQuestionPanel
                adminQuestion={currentAdminQuestion}
                controller={questionMedia}
                reading={hostReading}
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
                isAdmin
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
          introPreview={hostIntro && (
            <IntroScreen compact intro={gameState.intro} onBoundaryReady={markIntroBoundaryReady} />
          )}
          questionMode={showHostQuestionStage}
          reading={hostReading}
          statusPanel={showHostQuestionStage ? <HostQuestionStatus gameState={gameState} /> : null}
          mediaPanel={showHostQuestionStage ? <AdminMediaPanel controller={questionMedia} /> : null}
        />
  ) : null;

  return (
    <div
      className={`min-h-screen p-4 text-white relative ${
        hostIntro ? 'md:h-dvh'
          : showHostQuestionStage ? '' : 'flex flex-col lg:flex-row lg:items-start lg:justify-center gap-8'
      } ${isAdmin ? 'bg-indigo-950 pt-16' : 'bg-slate-900'}`}
    >
      {notificationsPanel}
      {userHeader}
      {hostIntro ? (
        <div className="mx-auto grid max-w-[1440px] grid-cols-1 gap-5 md:h-full md:grid-cols-[minmax(0,1fr)_clamp(22rem,36vw,32rem)] md:grid-rows-[minmax(0,1fr)]">
          {mainStage}
          <aside
            aria-label="Пульт ведущего"
            data-testid="host-intro-console"
            className="min-w-0 md:overflow-y-auto md:overscroll-contain"
          >
            {hostControls}
          </aside>
        </div>
      ) : showHostQuestionStage ? (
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
