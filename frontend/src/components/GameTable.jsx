import React from 'react';
import { currentAppPath } from '../appPaths';
import { TABLE_IMAGES, TABLE_IMAGE_SIZES } from '../tableAssets';
import { wheelRestAngle, wheelSpinTimeline } from '../wheelSpin';

const SECTORS_COUNT = 13;
const RADIUS = 42; 

const IMAGES = {
  letter: currentAppPath('images/letter.png'),
  blitz: currentAppPath('images/blitz.png'),
  superblitz: currentAppPath('images/superblitz.png'),
  arrow: currentAppPath('images/red_arrow.png'),
  volchok: currentAppPath('images/volchok.png'),
};

export function GameTable({
  gameState,
  isAdmin = false,
  questionTitles = null,
  fitViewport = false,
  continuousSpin = false,
}) {
  const { is_spinning, used_questions = [] } = gameState || {};
  const questionTypes = gameState?.question_types || null;
  const arrowRef = React.useRef(null);
  const continuousAngleRef = React.useRef(wheelRestAngle(gameState));
  const initialSpinTimeline = wheelSpinTimeline(gameState);
  const staticArrowAngle = continuousSpin
    ? continuousAngleRef.current
    : initialSpinTimeline?.startAngle ?? wheelRestAngle(gameState);

  React.useLayoutEffect(() => {
    const arrow = arrowRef.current;
    if (!arrow || typeof arrow.animate !== 'function') return undefined;

    // Demo-only local loop. Live spins still use the authoritative timeline below.
    if (continuousSpin) {
      if (!is_spinning) return undefined;
      const startAngle = continuousAngleRef.current;
      const duration = 3000;
      const animation = arrow.animate(
        [
          { transform: `translate(-50%, -20%) rotate(${startAngle}deg)` },
          { transform: `translate(-50%, -20%) rotate(${startAngle + 360}deg)` },
        ],
        { duration, iterations: Infinity, easing: 'linear' },
      );
      return () => {
        // Freeze at the current angle; restarting must not jump to a sector.
        const elapsed = Number(animation.currentTime) || 0;
        continuousAngleRef.current = (startAngle + elapsed / duration * 360) % 360;
        arrow.style.transform = `translate(-50%, -20%) rotate(${continuousAngleRef.current}deg)`;
        animation.cancel();
      };
    }

    const timeline = wheelSpinTimeline(gameState);
    if (!timeline) return undefined;

    const animation = arrow.animate(
      [
        { transform: `translate(-50%, -20%) rotate(${timeline.startAngle}deg)` },
        { transform: `translate(-50%, -20%) rotate(${timeline.finalAngle}deg)` },
      ],
      {
        duration: timeline.durationMs,
        easing: 'cubic-bezier(0, 0, 0.2, 1)',
        fill: 'both',
      },
    );
    animation.pause();
    animation.currentTime = timeline.elapsedMs;
    if (timeline.remainingMs > 0) animation.play();

    return () => animation.cancel();
  }, [is_spinning, gameState?.spin_id, continuousSpin]);

  // Картинка стола: меняем, если 13 сектор уже сыгран
  const is13Played = used_questions.includes(13);
  const tableImage = is13Played ? TABLE_IMAGES.tableNo13 : TABLE_IMAGES.table;

  const renderEnvelopes = () => {
    const envelopes = [];
    for (let i = 1; i < SECTORS_COUNT; i++) {
      if (used_questions.includes(i)) continue;

      const angleStep = 360 / SECTORS_COUNT;
      const angleDeg = 90 + (i * angleStep); 
      const angleRad = (angleDeg * Math.PI) / 180;
      const top = 50 + Math.sin(angleRad) * RADIUS;
      const left = 50 + Math.cos(angleRad) * RADIUS;
      const rotation = angleDeg + 90; 
      const qType = Array.isArray(questionTypes) ? questionTypes[i - 1] : null;
      const envelopeSrc =
        qType === 'blitz'
          ? IMAGES.blitz
          : qType === 'superblitz'
            ? IMAGES.superblitz
            : IMAGES.letter;
      const title = Array.isArray(questionTitles) ? questionTitles[i - 1] : null;

      envelopes.push(
        <div
          key={i}
          className="absolute transition-all group"
          style={{
            top: `${top}%`,
            left: `${left}%`,
            width: '12%',   
            height: '18%',
            transform: `translate(-50%, -50%) rotate(${rotation}deg)`,
          }}
        >
           <img 
             src={envelopeSrc} 
             alt={`Сектор ${i}`}
             className="w-full h-full object-contain drop-shadow-lg"
           />
           {isAdmin && title && (
             <div
               className="pointer-events-none absolute left-1/2 top-0 z-30 w-[220px] -translate-x-1/2 -translate-y-full opacity-0 transition-opacity duration-150 group-hover:opacity-100"
               style={{ transform: `translate(-50%, -100%) rotate(${-rotation}deg)` }}
             >
               <div className="rounded-md bg-slate-950/90 border border-slate-700 px-2 py-1 text-xs text-slate-100 shadow-xl">
                 {title}
               </div>
             </div>
           )}
           {isAdmin && import.meta.env.DEV && (
             <span className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 text-black font-bold text-xs md:text-sm">
               {i}
             </span>
           )}
        </div>
      );
    }
    return envelopes;
  };

  return (
    <div
      className="relative aspect-square w-full max-w-[800px] mx-auto"
      style={fitViewport
        ? { width: 'min(800px, calc(100dvh - 7rem), 100%)' }
        : undefined}
    >
      <img 
        src={tableImage.src}
        srcSet={tableImage.srcSet}
        sizes={fitViewport ? TABLE_IMAGE_SIZES.fitViewport : TABLE_IMAGE_SIZES.default}
        width="2000"
        height="2000"
        alt="Игровой стол"
        className="w-full h-full object-contain"
      />

      <div className="absolute inset-0">
        {renderEnvelopes()}
      </div>
      
      {/* Стрелка */}
      <div 
        ref={arrowRef}
        className="absolute top-1/2 left-1/2 w-[5%] h-[60%]"
        style={{
            transformOrigin: '50% 20%',
            transform: `translate(-50%, -20%) rotate(${staticArrowAngle}deg)`,
        }}
      >
        <img 
          src={IMAGES.arrow} 
          alt="Стрелка"
          className="w-full h-full object-contain"
        />
      </div>

      {/* Волчок */}
      <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[20%] h-[20%]">
        <img 
          src={IMAGES.volchok} 
          alt="Волчок"
          className="w-full h-full object-contain"
        />
      </div>

    </div>
  );
}
