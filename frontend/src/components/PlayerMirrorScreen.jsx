import { useEffect, useState } from 'react';

import { isPlayerMirrorMessage, PLAYER_MIRROR_READY, PLAYER_MIRROR_STATE } from '../playerMirror';
import { PlayerView, playerStageWidth } from './PlayerView';

export default function PlayerMirrorScreen() {
  const [hasOpener, setHasOpener] = useState(() => Boolean(window.opener && !window.opener.closed));
  const [state, setState] = useState(undefined);

  useEffect(() => {
    const opener = window.opener;
    if (!opener || opener.closed) return undefined;
    const origin = window.location.origin;

    function receive(event) {
      if (!isPlayerMirrorMessage(event, opener, origin, PLAYER_MIRROR_STATE)) return;
      if (event.data.state === null || typeof event.data.state?.phase === 'string') {
        setState(event.data.state);
      }
    }

    window.addEventListener('message', receive);
    opener.postMessage({ type: PLAYER_MIRROR_READY }, origin);
    const monitor = window.setInterval(() => {
      if (!opener.closed) return;
      setState(undefined);
      setHasOpener(false);
      window.clearInterval(monitor);
    }, 1000);
    return () => {
      window.removeEventListener('message', receive);
      window.clearInterval(monitor);
    };
  }, []);

  const waiting = state?.phase === 'LOGIN';
  return (
    <div className={`relative min-h-screen bg-slate-900 p-4 text-white ${waiting ? 'flex items-center' : ''}`}>
      <div className={`mx-auto flex w-full flex-col items-center ${playerStageWidth(state)}`}>
        <header className={`flex flex-wrap items-center justify-between gap-2 ${waiting ? 'absolute inset-x-4 top-4' : 'mb-4 w-full'}`}>
          <h1 className="text-xl font-bold text-slate-400">Что? Где? Когда?</h1>
          <span className="text-xs font-semibold text-slate-400">Вид игрока · без звука</span>
        </header>
        {state ? (
          <PlayerView gameState={state} muted />
        ) : (
          <div role="status" className="py-16 text-center text-slate-300">
            {!hasOpener
              ? 'Откройте вид игрока из окна ведущего.'
              : state === null
                ? 'Нет связи с игрой. Ожидаем переподключения…'
                : 'Ожидаем состояние игры от окна ведущего…'}
          </div>
        )}
      </div>
    </div>
  );
}
