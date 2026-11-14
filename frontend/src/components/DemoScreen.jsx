import { useCallback, useEffect, useRef, useState } from 'react';
import { finishDemoSpin, initialDemoState, startDemoSpin } from '../demo';
import { BUILTIN_SOUND_SOURCES } from '../soundAssets';
import { wheelAudioOffsetSeconds, wheelSpinTimeline } from '../wheelSpin';
import { GameTable } from './GameTable';

const VOLUME = 0.5;

function releaseAudio(audio) {
  if (!audio) return;
  audio.onerror = null;
  audio.onloadedmetadata = null;
  audio.pause();
  audio.removeAttribute('src');
  audio.load();
}

export default function DemoScreen() {
  const [gameState, setGameState] = useState(initialDemoState);
  const [soundError, setSoundError] = useState(false);
  const audioRef = useRef(null);
  const stateRef = useRef(gameState);
  stateRef.current = gameState;

  const stop = useCallback(() => {
    const audio = audioRef.current;
    audioRef.current = null;
    releaseAudio(audio);
    const state = stateRef.current;
    const finished = finishDemoSpin(state, state.spin_id);
    stateRef.current = finished;
    setGameState(finished);
    setSoundError(false);
  }, []);

  useEffect(() => {
    const onHidden = () => { if (document.hidden) stop(); };
    document.addEventListener('visibilitychange', onHidden);
    window.addEventListener('pagehide', stop);
    return () => {
      document.removeEventListener('visibilitychange', onHidden);
      window.removeEventListener('pagehide', stop);
      const audio = audioRef.current;
      audioRef.current = null;
      releaseAudio(audio);
    };
  }, [stop]);

  useEffect(() => {
    if (!gameState.is_spinning) return undefined;
    const audio = audioRef.current;
    const timeline = wheelSpinTimeline(gameState);
    if (!audio || !timeline) return undefined;
    let fadeInterval;
    const updateVolume = () => {
      if (audioRef.current !== audio) return;
      const current = wheelSpinTimeline(gameState);
      audio.volume = VOLUME * current.fadeLevel;
    };
    updateVolume();
    // Use the live game's timeline/fade curve and 50 ms volume update cadence.
    const fadeTimeout = setTimeout(() => {
      updateVolume();
      fadeInterval = setInterval(updateVolume, 50);
    }, Math.max(0, timeline.fadeStartMs - timeline.elapsedMs));
    const finishTimeout = setTimeout(() => {
      if (audioRef.current === audio) stop();
    }, timeline.remainingMs);
    return () => {
      clearTimeout(fadeTimeout);
      clearTimeout(finishTimeout);
      clearInterval(fadeInterval);
    };
  }, [gameState, stop]);

  const toggleSpin = () => {
    if (audioRef.current) {
      stop();
      return;
    }

    const next = startDemoSpin(stateRef.current, { development: import.meta.env.DEV });
    const audio = new Audio(BUILTIN_SOUND_SOURCES.volchok);
    audio.loop = true;
    audio.volume = VOLUME;
    audioRef.current = audio;
    stateRef.current = next;
    setSoundError(false);
    setGameState(next);

    const onError = () => {
      // A cancelled request must not stop a later spin or show a stale error.
      if (audioRef.current !== audio) return;
      stop();
      setSoundError(true);
    };
    audio.onerror = onError;
    audio.onloadedmetadata = () => {
      if (audioRef.current !== audio) return;
      const timeline = wheelSpinTimeline(next);
      if (timeline.remainingMs <= 0) {
        stop();
        return;
      }
      // A slow download joins the current spin instead of restarting its sound.
      try {
        audio.currentTime = wheelAudioOffsetSeconds(timeline, audio.duration);
      } catch {
        onError();
        return;
      }
      audio.volume = VOLUME * timeline.fadeLevel;
    };
    // Start directly in the click handler, preserving browser user activation.
    try {
      audio.play().catch(onError);
    } catch {
      onError();
    }
  };

  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-5 bg-slate-900 p-4 text-slate-100">
      <section aria-label="Демонстрационный игровой стол" className="w-full max-w-[800px]">
        <GameTable gameState={gameState} fitViewport />
      </section>
      <button type="button" onClick={toggleSpin} className="rounded-lg bg-yellow-500 px-8 py-3 font-bold text-slate-950 hover:bg-yellow-400">
        {gameState.is_spinning ? 'Остановить' : 'Вращать'}
      </button>
      {soundError && <p role="alert" className="text-center text-sm text-amber-300">Не удалось включить звук. Попробуйте запустить волчок ещё раз.</p>}
    </main>
  );
}
