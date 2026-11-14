import { useCallback, useEffect, useRef, useState } from 'react';
import { finishDemoSpin, initialDemoState, startDemoSpin } from '../demo';
import { BUILTIN_SOUND_SOURCES } from '../soundAssets';
import { GameTable } from './GameTable';

function releaseAudio(audio) {
  if (!audio) return;
  audio.onerror = null;
  audio.pause();
  audio.removeAttribute('src');
  audio.load();
}

export default function DemoScreen() {
  const [gameState, setGameState] = useState(initialDemoState);
  const [soundError, setSoundError] = useState(false);
  const audioRef = useRef(null);

  const stop = useCallback(() => {
    const audio = audioRef.current;
    audioRef.current = null;
    releaseAudio(audio);
    setGameState((state) => finishDemoSpin(state, state.spin_id));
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

  const toggleSpin = () => {
    if (audioRef.current) {
      stop();
      return;
    }

    const audio = new Audio(BUILTIN_SOUND_SOURCES.volchok);
    audio.loop = true;
    audio.volume = 0.5;
    audioRef.current = audio;
    setSoundError(false);
    setGameState(startDemoSpin);

    const onError = () => {
      // A cancelled request must not stop a later spin or show a stale error.
      if (audioRef.current !== audio) return;
      stop();
      setSoundError(true);
    };
    audio.onerror = onError;
    // Start directly in the click handler, preserving browser user activation.
    // Unlike the live game, this local loop has no deadline or volume fade.
    try {
      audio.play().catch(onError);
    } catch {
      onError();
    }
  };

  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-5 bg-slate-900 p-4 text-slate-100">
      <section aria-label="Демонстрационный игровой стол" className="w-full max-w-[800px]">
        <GameTable gameState={gameState} fitViewport continuousSpin />
      </section>
      <button type="button" onClick={toggleSpin} className="rounded-lg bg-yellow-500 px-8 py-3 font-bold text-slate-950 hover:bg-yellow-400">
        {gameState.is_spinning ? 'Остановить' : 'Крутить волчок'}
      </button>
      {soundError && <p role="alert" className="text-center text-sm text-amber-300">Не удалось включить звук. Попробуйте запустить волчок ещё раз.</p>}
    </main>
  );
}
