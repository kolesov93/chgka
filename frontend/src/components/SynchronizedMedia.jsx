import { useCallback, useEffect, useRef, useState } from 'react';

import { mediaUrl } from '../mediaUrls';
import {
  normalizedVolume,
  playbackEndedPayload,
  playbackPositionSeconds,
  shouldSeek,
} from '../mediaPlayback';


export function SynchronizedMedia({ media, volume = 1, muted = false, onEnded, source = null, compact = false }) {
  const elementRef = useRef(null);
  const snapshotReceivedAtRef = useRef(Date.now());
  const [playbackBlocked, setPlaybackBlocked] = useState(false);

  const attachElement = useCallback((element) => {
    elementRef.current = element;
    // A keyed source/type change mounts a fresh element with volume=1.
    // Set the host volume before the synchronization effect can call play().
    if (element) element.volume = normalizedVolume(volume);
  }, [volume]);

  const synchronize = useCallback(() => {
    const element = elementRef.current;
    if (!element || !media) return;

    // The mirror can mount with a snapshot that the host received earlier.
    const receivedAtMs = media.received_at_ms ?? snapshotReceivedAtRef.current;
    const elapsedSinceSnapshotMs = Math.max(0, Date.now() - receivedAtMs);
    const targetSeconds = playbackPositionSeconds(media, elapsedSinceSnapshotMs);
    if (shouldSeek(element.currentTime, targetSeconds)) {
      try {
        element.currentTime = targetSeconds;
      } catch {
        // Metadata may not be available yet; onLoadedMetadata retries the sync.
      }
    }

    if (media.playback_state === 'playing') {
      const playPromise = element.play();
      if (playPromise) {
        playPromise
          .then(() => setPlaybackBlocked(false))
          .catch(() => setPlaybackBlocked(true));
      }
      return;
    }

    element.pause();
    setPlaybackBlocked(false);
    if (media.playback_state === 'stopped' && element.currentTime !== 0) {
      element.currentTime = 0;
    }
  }, [media]);

  useEffect(() => {
    snapshotReceivedAtRef.current = Date.now();
    synchronize();
  }, [synchronize]);

  const unlockPlayback = () => {
    if (media?.playback_state === 'playing') synchronize();
  };

  const reportEnded = () => {
    const payload = playbackEndedPayload(media);
    if (payload && onEnded) onEnded(payload);
  };

  const commonProps = {
    ref: attachElement,
    src: source || mediaUrl(media.media_id),
    muted,
    preload: 'auto',
    onLoadedMetadata: synchronize,
    onEnded: reportEnded,
  };

  return (
    <div className="flex w-full flex-col items-center gap-3">
      {media.type === 'video' ? (
        <video
          key={media.media_id}
          {...commonProps}
          playsInline
          className={`${compact ? 'max-h-[140px]' : 'max-h-[520px]'} w-full rounded bg-black object-contain`}
        />
      ) : (
        <audio key={media.media_id} {...commonProps} />
      )}
      {playbackBlocked && (
        <button
          type="button"
          onClick={unlockPlayback}
          className="bg-yellow-500 hover:bg-yellow-400 text-black px-4 py-2 rounded font-bold text-xs uppercase tracking-wider"
        >
          {muted ? 'Запустить видео в этом окне' : 'Разрешить воспроизведение'}
        </button>
      )}
    </div>
  );
}
