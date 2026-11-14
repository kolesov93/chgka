import { useEffect, useRef, useState } from 'react';
import { DEMO_MUSIC, DEMO_SPIN_SECONDS, finishDemoSpin, initialDemoState, startDemoSpin } from '../demo';
import { PLAYER_ENTRY_PATH } from '../entrypoint';
import { useGameSound } from '../hooks/useGameSound';
import { GameTable } from './GameTable';

export default function DemoScreen() {
  const [gameState, setGameState] = useState(initialDemoState);
  const [volume, setVolume] = useState(0.5);
  const [musicId, setMusicId] = useState(DEMO_MUSIC[0].id);
  const [musicStatus, setMusicStatus] = useState('idle');
  const [soundError, setSoundError] = useState(false);
  const stateRef = useRef(gameState);
  stateRef.current = gameState;
  const { playSound, stopAllSounds, retryWheelSound } = useGameSound(
    gameState, volume, 1, () => {
      if (stateRef.current.is_spinning && !document.hidden) setSoundError(true);
    },
  );

  const stop = () => {
    stopAllSounds();
    setGameState((state) => finishDemoSpin(state, state.spin_id));
    setMusicStatus('idle');
    setSoundError(false);
  };
  const stopRef = useRef(stop);
  stopRef.current = stop;

  useEffect(() => {
    const onHidden = () => { if (document.hidden) stopRef.current(); };
    const onPageHide = () => stopRef.current();
    document.addEventListener('visibilitychange', onHidden);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      document.removeEventListener('visibilitychange', onHidden);
      window.removeEventListener('pagehide', onPageHide);
    };
  }, []);

  useEffect(() => {
    if (!gameState.is_spinning) return undefined;
    const { spin_id, spin_started_at_ms } = gameState;
    const timer = setTimeout(() => {
      setGameState((state) => finishDemoSpin(state, spin_id));
      setSoundError(false);
    }, Math.max(0, spin_started_at_ms + DEMO_SPIN_SECONDS * 1000 - Date.now()));
    return () => clearTimeout(timer);
  }, [gameState.is_spinning, gameState.spin_id]);

  const spin = () => {
    if (stateRef.current.is_spinning) return;
    stop();
    const next = startDemoSpin(stateRef.current);
    stateRef.current = next;
    setGameState(next);
  };
  const startMusic = () => {
    stop();
    setMusicStatus('loading');
    // Called from the click itself, preserving browser user activation.
    playSound(musicId, {
      onStarted: () => setMusicStatus('playing'),
      onEnded: () => setMusicStatus('idle'),
      onError: () => setMusicStatus('error'),
    });
  };
  const retryWheel = async () => {
    setSoundError(false);
    await retryWheelSound();
  };

  const busy = gameState.is_spinning || musicStatus === 'loading' || musicStatus === 'playing';
  const status = gameState.is_spinning ? 'Волчок вращается'
    : musicStatus === 'loading' ? 'Загружаем музыку…'
      : musicStatus === 'playing' ? DEMO_MUSIC.find((item) => item.id === musicId).label
        : musicStatus === 'error' ? 'Не удалось включить музыку'
          : 'Готово к проверке';

  return (
    <main className="min-h-screen bg-slate-900 p-4 text-slate-100">
      <div className="mx-auto max-w-[1200px]">
        <header className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold text-slate-200">Что? Где? Когда? <span className="text-sm font-normal text-sky-400">[демо]</span></h1>
            <p className="mt-1 text-sm text-slate-400">Проверьте анимацию и звук на своём устройстве.</p>
          </div>
          <a href={PLAYER_ENTRY_PATH} className="rounded border border-slate-600 px-3 py-2 text-sm text-slate-300 hover:bg-slate-800">Перейти ко входу в игру</a>
        </header>

        <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_300px]">
          <section aria-label="Демонстрационный игровой стол" className="min-w-0">
            <GameTable gameState={gameState} fitViewport />
          </section>
          <section aria-label="Управление демо" className="min-w-0 rounded-xl border border-slate-700 bg-slate-800/80 p-4">
            <h2 className="mb-4 text-xs font-bold uppercase tracking-widest text-sky-300">Проверка устройства</h2>
            <button type="button" onClick={spin} disabled={gameState.is_spinning} className="w-full rounded-lg bg-yellow-500 px-4 py-3 font-bold text-slate-950 hover:bg-yellow-400 disabled:cursor-not-allowed disabled:opacity-60">
              {gameState.is_spinning ? 'Волчок вращается…' : 'Крутить волчок'}
            </button>
            <p className="mt-2 text-xs text-slate-400">{DEMO_SPIN_SECONDS} секунд, со звуком и плавным затуханием.</p>
            {soundError && gameState.is_spinning && (
              <div role="alert" className="mt-3 rounded border border-amber-700 bg-amber-950/40 p-3 text-sm">
                <p>Звук волчка не включился. Проверьте соединение и разрешение браузера.</p>
                <button type="button" onClick={retryWheel} className="mt-2 rounded bg-amber-500 px-3 py-2 font-bold text-slate-950">Включить звук волчка</button>
              </div>
            )}

            <div className="mt-5 border-t border-slate-700 pt-4">
              <label htmlFor="demo-music" className="mb-2 block text-sm text-slate-300">Музыка</label>
              <select id="demo-music" value={musicId} onChange={(event) => { stop(); setMusicId(event.target.value); }} className="w-full rounded border border-slate-600 bg-slate-900 p-2 text-sm">
                {DEMO_MUSIC.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
              </select>
              <button type="button" onClick={startMusic} className="mt-2 w-full rounded bg-blue-700 px-4 py-2 font-bold hover:bg-blue-600">Включить музыку</button>
              {musicStatus === 'error' && <p role="alert" className="mt-2 text-sm text-amber-300">Проверьте соединение и разрешение на звук, затем нажмите «Включить музыку» ещё раз.</p>}
            </div>

            <div className="mt-5 border-t border-slate-700 pt-4">
              <label htmlFor="demo-volume" className="flex items-center justify-between text-sm"><span>Громкость</span><span className="tabular-nums">{Math.round(volume * 100)}%</span></label>
              <input id="demo-volume" type="range" min="0" max="1" step="0.01" value={volume} onChange={(event) => setVolume(Number(event.target.value))} className="my-3 w-full accent-yellow-500" />
              <button type="button" onClick={stop} disabled={!busy && !soundError} className="w-full rounded bg-red-900 px-4 py-2 font-bold hover:bg-red-800 disabled:cursor-not-allowed disabled:opacity-50">Остановить всё</button>
              <p role="status" className="mt-3 text-center text-sm text-slate-300">{status}</p>
            </div>
            <p className="mt-4 text-xs leading-relaxed text-slate-400">Это отдельное демо, не живая игра. Вопросы не загружаются, вход не нужен. При переключении вкладки проверка останавливается.</p>
          </section>
        </div>
        <p className="mt-5 text-sm text-slate-400">Посмотрите, плавно ли движется стрелка и не прерывается ли звук. Первое открытие проверяет и загрузку файлов; повторное — работу с кешем. Демо не проверяет видеосвязь и задержки между игроками.</p>
      </div>
    </main>
  );
}
