import { useEffect, useRef } from 'react';
import { createCachedAudioObjectUrl } from '../audioCache';
import { BUILTIN_SOUND_SOURCES } from '../soundAssets';
import { wheelAudioOffsetSeconds, wheelSpinTimeline } from '../wheelSpin';

export function useGameSound(gameState, globalVolume = 1.0, soundFadeMultiplier = 1.0) {
  const volchokRef = useRef(new Audio());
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
      audio.pause();
      audio.currentTime = 0;
    });
    activeEffectsRef.current.clear();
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

      const seekAndPlay = () => {
        const currentTimeline = wheelSpinTimeline(gameState);
        if (!currentTimeline || currentTimeline.remainingMs <= 0) return;
        try {
          audio.currentTime = wheelAudioOffsetSeconds(currentTimeline, audio.duration);
        } catch (error) {
          console.warn('Wheel audio seek failed', error);
        }
        fadeLevelRef.current = currentTimeline.fadeLevel;
        applyVolume(audio, true);
        audio.play().catch(e => console.log("Audio play failed:", e));
      };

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
      if (metadataListener) audio.removeEventListener('loadedmetadata', metadataListener);
    };
  }, [gameState?.is_spinning, gameState?.spin_id]);

  const playSound = (soundName) => {
    const path = BUILTIN_SOUND_SOURCES[soundName];

    if (path) {
      const audio = new Audio(path);
      applyVolume(audio, false); // Сразу Master volume
      
      activeEffectsRef.current.add(audio);
      audio.onended = () => {
          activeEffectsRef.current.delete(audio);
      };

      audio.play().catch(e => console.error("Error playing sound:", e));
    }
  };

  const stopAllSounds = () => {
      clearTimers();
      volchokRef.current.pause();
      volchokRef.current.currentTime = 0;
      fadeLevelRef.current = 1.0;
      
      activeEffectsRef.current.forEach(audio => {
          audio.pause();
          audio.currentTime = 0;
      });
      activeEffectsRef.current.clear();
  };

  return { 
      playSound, 
      stopAllSounds
  };
}
