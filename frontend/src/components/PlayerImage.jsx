import { useLayoutEffect, useRef, useState } from 'react';

const control = 'h-10 min-w-10 rounded-lg bg-slate-800 px-3 font-semibold hover:bg-slate-700 focus-visible:outline-yellow-400 disabled:opacity-40';
const maxZoom = 4;

function ImageViewer({ src, onClose }) {
  const dialog = useRef(null);
  const viewport = useRef(null);
  const center = useRef({ x: 0.5, y: 0.5 });
  const [aspect, setAspect] = useState(null);
  const [zoom, setZoom] = useState(1);

  useLayoutEffect(() => {
    const element = dialog.current;
    element.showModal();
    return () => element.close();
  }, []);

  function changeZoom(next) {
    const area = viewport.current;
    center.current = {
      x: (area.scrollLeft + area.clientWidth / 2) / area.scrollWidth,
      y: (area.scrollTop + area.clientHeight / 2) / area.scrollHeight,
    };
    setZoom(Math.max(1, Math.min(maxZoom, next)));
  }

  useLayoutEffect(() => {
    const area = viewport.current;
    area.scrollLeft = center.current.x * area.scrollWidth - area.clientWidth / 2;
    area.scrollTop = center.current.y * area.scrollHeight - area.clientHeight / 2;
  }, [zoom, aspect]);

  function handleKey(event) {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === '+' || event.key === '=') changeZoom(zoom + 1);
    else if (event.key === '-') changeZoom(zoom - 1);
    else if (event.key === '0') changeZoom(1);
    else return;
    event.preventDefault();
  }

  return (
    <dialog
      ref={dialog}
      aria-label="Изображение на весь экран"
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      onKeyDown={handleKey}
      className="fixed inset-0 m-0 h-dvh max-h-none w-full max-w-none overflow-hidden overscroll-none bg-slate-950 text-white backdrop:bg-slate-950"
    >
      <div className="flex h-full flex-col">
        <div className="flex items-center justify-between gap-2 p-2 text-sm">
          <div className="flex items-center gap-1">
            <button type="button" className={control} disabled={zoom === 1} aria-label="Уменьшить масштаб" onClick={() => changeZoom(zoom - 1)}>−</button>
            <button type="button" className={control} aria-label="Вписать в окно" title="Вписать в окно (0)" onClick={() => changeZoom(1)}>
              <span aria-live="polite">{zoom * 100}%</span>
            </button>
            <button type="button" className={control} disabled={zoom === maxZoom} aria-label="Увеличить масштаб" onClick={() => changeZoom(zoom + 1)}>+</button>
          </div>
          <button type="button" className={control} aria-label="Закрыть изображение" onClick={onClose}>Закрыть</button>
        </div>
        <div
          ref={viewport}
          role="region"
          aria-label="Просмотр изображения"
          tabIndex={0}
          className={`min-h-0 flex-1 overflow-auto overscroll-contain [container-type:size] focus-visible:outline-yellow-400 ${zoom > 1 ? 'cursor-grab active:cursor-grabbing' : ''}`}
          onPointerDown={(event) => {
            if (zoom > 1 && event.pointerType === 'mouse' && event.button === 0) {
              event.currentTarget.setPointerCapture(event.pointerId);
            }
          }}
          onPointerMove={(event) => {
            if (event.pointerType === 'mouse' && event.currentTarget.hasPointerCapture(event.pointerId)) {
              event.currentTarget.scrollBy(-event.movementX, -event.movementY);
            }
          }}
        >
          <div className="flex min-h-full">
            {/* Fit to the scroll area before zooming, without scaling the letterbox margins. */}
            <img
              src={src}
              alt="Медиа вопроса"
              draggable={false}
              className="m-auto max-w-none shrink-0 select-none"
              onLoad={({ currentTarget }) => setAspect(currentTarget.naturalWidth / currentTarget.naturalHeight)}
              style={{ width: aspect ? `min(${100 * zoom}cqw, ${100 * zoom * aspect}cqh)` : '100%' }}
            />
          </div>
        </div>
      </div>
    </dialog>
  );
}

export function PlayerImage({ src }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        aria-label="Открыть изображение на весь экран"
        className="group w-full cursor-zoom-in rounded-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-yellow-400"
        onClick={() => setOpen(true)}
      >
        <img src={src} alt="Медиа вопроса" className="max-h-[calc(100dvh-8rem)] w-full object-contain" />
        <span className="mt-2 inline-flex items-center gap-2 rounded-lg bg-slate-800 px-3 py-2 text-sm font-semibold text-slate-200 group-hover:bg-slate-700">
          <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
            <path d="M1 6V1h5m4 0h5v5m0 4v5h-5m-4 0H1v-5" />
          </svg>
          На весь экран
        </span>
      </button>
      {open && <ImageViewer src={src} onClose={() => setOpen(false)} />}
    </>
  );
}
