import { useCallback, useEffect, useRef } from 'react';

import { PLAYER_VIEW_PATH } from '../entrypoint';
import { isPlayerMirrorMessage, PLAYER_MIRROR_READY, PLAYER_MIRROR_STATE, playerMirrorState } from '../playerMirror';

export function usePlayerMirror({ isAdmin, isConnected, gameState }) {
  const popupRef = useRef(null);
  const readyRef = useRef(false);
  const stateRef = useRef(null);

  const publish = useCallback(() => {
    const popup = popupRef.current;
    if (popup && !popup.closed && readyRef.current) {
      popup.postMessage({ type: PLAYER_MIRROR_STATE, state: stateRef.current }, window.location.origin);
    }
  }, []);

  useEffect(() => {
    stateRef.current = isAdmin && isConnected ? playerMirrorState(gameState) : null;
    publish();
  }, [gameState, isAdmin, isConnected, publish]);

  const close = useCallback(() => {
    const popup = popupRef.current;
    popupRef.current = null;
    readyRef.current = false;
    if (popup && !popup.closed) {
      // Clear the image as well if a browser refuses a scripted close.
      popup.postMessage({ type: PLAYER_MIRROR_STATE, state: null }, window.location.origin);
      popup.close();
    }
  }, []);

  useEffect(() => {
    function onReady(event) {
      if (!isPlayerMirrorMessage(event, popupRef.current, window.location.origin, PLAYER_MIRROR_READY)) return;
      readyRef.current = true;
      publish();
    }

    window.addEventListener('message', onReady);
    window.addEventListener('pagehide', close);
    return () => {
      window.removeEventListener('message', onReady);
      window.removeEventListener('pagehide', close);
      close();
    };
  }, [close, publish]);

  function open() {
    const existing = popupRef.current;
    if (existing && !existing.closed) {
      existing.focus();
      return true;
    }

    readyRef.current = false;
    popupRef.current = window.open(PLAYER_VIEW_PATH, '_blank', 'popup,width=1120,height=760');
    return Boolean(popupRef.current);
  }

  return { open, close };
}
