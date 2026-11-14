import { useEffect, useRef } from 'react';
import { createCachedAudioObjectUrl } from '../audioCache';
import { BUILTIN_SOUND_SOURCES } from '../soundAssets';
import { wheelAudioOffsetSeconds, wheelSpinTimeline } from '../wheelSpin';

export function useGameSound(gameState, globalVolume = 1.0, soundFadeMultiplier = 1.0, onWheelPlaybackError = null) {
  const volchokRef = useRef(null);
  if (!volchokRef.current) volchokRef.current = new Audio();
  const wheelErrorRef = useRef(onWheelPlaybackError);
  wheelErrorRef.current = onWheelPlaybackError;
  const wheelAttemptRef = useRef(0);
  const volchokObjectUrlRef = useRef(null);
  const fadeIntervalRef = useRef(null);
  const startFadeTimeoutRef = useRef(null);
  const fadeLevelRef = useRef(1.0); 
  
  const activeEffectsRef = useRef(new Set());
  
  // Вместо локального стейта используем ref для актуального значения
  const masterVolumeRef = useRef(globalVolume);
  const soundFadeLevelRef = useRef(soundFadeMultiplier);

  useEffect(() => {
      masterVolumeRef.current = globalVolume;
      soundFadeLevelRef.current = soundFadeMultiplier;
      
      activeEffectsRef.current.forEach(audio => {
          if (!audio.paused) applyVolume(audio, false);
      });

      if (!volchokRef.current.paused) {
          const isFading = !!fadeIntervalRef.current;
          applyVolume(volchokRef.current, isFading);
      }
  }, [globalVolume, soundFadeMultiplier]);

  // Применяем громкость к конкретному аудио с учетом его типа
  const applyVolume = (audio, isFadeActive = false) => {
      const wheelFadeLevel = isFadeActive ? fadeLevelRef.current : 1.0;
      const effectiveVolume = (
        wheelFadeLevel
        * soundFadeLevelRef.current
        * masterVolumeRef.current
      );
      audio.volume = Math.max(0, Math.min(1, effectiveVolume));
  };

  // 1. Реакция на изменение Master Volume (удаляем старый эффект)
  // useEffect(() => { ... }, [masterVolume]) - УДАЛЕНО

  useEffect(() => {
    const audio = volchokRef.current;
    let active = true;
    audio.loop = true;
    audio.preload = 'auto';
    const onLoadError = () => wheelErrorRef.current?.(audio.error);
    audio.addEventListener('error', onLoadError);

    createCachedAudioObjectUrl(BUILTIN_SOUND_SOURCES.volchok)
      .then((objectUrl) => {
        if (!active) {
          URL.revokeObjectURL(objectUrl);
          return;
        }
        volchokObjectUrlRef.current = objectUrl;
        if (audio.paused) {
          audio.src = objectUrl;
          audio.load();
        }
      })
      .catch((error) => {
        console.warn('Wheel audio preload failed; direct playback remains available', error);
      });

    return () => {
      active = false;
      clearTimers();
      stopEffectsOnly();
      wheelAttemptRef.current += 1;
      audio.removeEventListener('error', onLoadError);
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
      if (volchokObjectUrlRef.current) {
        URL.revokeObjectURL(volchokObjectUrlRef.current);
        volchokObjectUrlRef.current = null;
      }
    };
  }, []);

  const clearTimers = () => {
    if (fadeIntervalRef.current) clearInterval(fadeIntervalRef.current);
    if (startFadeTimeoutRef.current) clearTimeout(startFadeTimeoutRef.current);
    fadeIntervalRef.current = null;
    startFadeTimeoutRef.current = null;
  };

  const stopEffectsOnly = () => {
    activeEffectsRef.current.forEach(audio => {
      audio.onended = null;
      audio.onerror = null;
      audio.pause();
      audio.currentTime = 0;
    });
    activeEffectsRef.current.clear();
  };

  // Also callable directly from a user gesture when autoplay was blocked.
  // The ordinary game effect below uses this same timeline and audio element.
  const retryWheelSound = () => {
    const audio = volchokRef.current;
    const timeline = wheelSpinTimeline(gameState);
    if (!timeline || timeline.remainingMs <= 0) return Promise.resolve(false);
    const attempt = ++wheelAttemptRef.current;
    if (audio.error) audio.load();
    try {
      audio.currentTime = wheelAudioOffsetSeconds(timeline, audio.duration);
    } catch (error) {
      console.warn('Wheel audio seek failed', error);
    }
    fadeLevelRef.current = timeline.fadeLevel;
    applyVolume(audio, true);
    return audio.play().then(() => true).catch((error) => {
      if (wheelAttemptRef.current === attempt) {
        console.log('Audio play failed:', error);
        wheelErrorRef.current?.(error);
      }
      return false;
    });
  };

  const startFadeOut = (durationMs, initialLevel = 1.0) => {
    const audio = volchokRef.current;
    const stepTime = 50;
    const normalizedLevel = Math.max(0, Math.min(1, initialLevel));
    if (durationMs <= 0 || normalizedLevel <= 0) {
      fadeLevelRef.current = 0;
      audio.volume = 0;
      audio.pause();
      return;
    }
    const fadeStartedAtMs = Date.now();

    fadeLevelRef.current = normalizedLevel;
    applyVolume(audio, true);

    fadeIntervalRef.current = setInterval(() => {
      const progress = Math.min(1, (Date.now() - fadeStartedAtMs) / durationMs);
      fadeLevelRef.current = normalizedLevel * (1 - progress);
      
      if (fadeLevelRef.current > 0.01) {
        // Пересчитываем громкость с учетом Master Volume
        applyVolume(audio, true);
      } else {
        // Конец
        fadeLevelRef.current = 0;
        audio.volume = 0;
        audio.pause();
        clearInterval(fadeIntervalRef.current);
        fadeIntervalRef.current = null;
      }
    }, stepTime);
  };

  useEffect(() => {
    const audio = volchokRef.current;
    let metadataListener = null;

    if (gameState?.is_spinning) {
      // When the wheel starts spinning, stop any previously playing effects
      // (win/lose/sig sounds) so they don't overlap with the volchok loop.
      stopEffectsOnly();
      clearTimers();
      const timeline = wheelSpinTimeline(gameState);
      if (!timeline || timeline.remainingMs <= 0) {
        audio.pause();
        return () => clearTimers();
      }

      fadeLevelRef.current = timeline.fadeLevel;
      applyVolume(audio, true);
      if (!audio.getAttribute('src')) {
        audio.src = BUILTIN_SOUND_SOURCES.volchok;
        audio.load();
      }

      const seekAndPlay = retryWheelSound;

      if (audio.readyState >= 1) {
        seekAndPlay();
      } else {
        metadataListener = seekAndPlay;
        audio.addEventListener('loadedmetadata', metadataListener, { once: true });
      }

      const waitTimeMs = Math.max(0, timeline.fadeStartMs - timeline.elapsedMs);
      if (waitTimeMs > 0) {
        startFadeTimeoutRef.current = setTimeout(() => {
          const currentTimeline = wheelSpinTimeline(gameState);
          if (currentTimeline) {
            startFadeOut(currentTimeline.remainingMs, currentTimeline.fadeLevel);
          }
        }, waitTimeMs);
      } else {
        startFadeOut(timeline.remainingMs, timeline.fadeLevel);
      }

    } else {
      clearTimers();
      audio.pause();
      const objectUrl = volchokObjectUrlRef.current;
      if (objectUrl && audio.src !== objectUrl) {
        audio.src = objectUrl;
        audio.load();
      }
    }
    
    return () => {
      clearTimers();
      wheelAttemptRef.current += 1;
      if (metadataListener) audio.removeEventListener('loadedmetadata', metadataListener);
    };
  }, [gameState?.is_spinning, gameState?.spin_id]);

  const playSound = (soundName, { onStarted, onEnded, onError } = {}) => {
    const path = BUILTIN_SOUND_SOURCES[soundName];

    if (path) {
      const audio = new Audio(path);
      applyVolume(audio, false); // Сразу Master volume
      
      activeEffectsRef.current.add(audio);
      audio.onended = () => {
          if (activeEffectsRef.current.delete(audio)) onEnded?.();
      };
      const reportError = (error) => {
        if (!activeEffectsRef.current.delete(audio)) return;
        audio.pause();
        console.error('Error playing sound:', error);
        onError?.(error);
      };
      audio.onerror = reportError;
      audio.play().then(() => {
        if (activeEffectsRef.current.has(audio)) onStarted?.();
      }).catch(reportError);
    }
  };

  const stopAllSounds = () => {
      wheelAttemptRef.current += 1;
      clearTimers();
      volchokRef.current.pause();
      volchokRef.current.currentTime = 0;
      fadeLevelRef.current = 1.0;
      
      stopEffectsOnly();
  };

  return { 
      playSound, 
      stopAllSounds,
      retryWheelSound,
  };
}
