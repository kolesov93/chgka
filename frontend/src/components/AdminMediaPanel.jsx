import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { authorMediaCaption, authorMediaSource, isAuthorMedia } from '../authorMedia';
import { BLACKBOX_IMAGE_SOURCE } from '../blackbox';
import { normalizedVolume } from '../mediaPlayback';
import { authorPhotoAssetUrl, mediaUrl } from '../mediaUrls';
import { mediaSectionLabel } from '../uiText';
import { BlackboxCountdown } from './BlackboxPresentation';
import { SynchronizedMedia } from './SynchronizedMedia';

const buttonClass = 'rounded px-3 py-2 text-[10px] font-bold uppercase tracking-wider text-slate-100 disabled:cursor-not-allowed disabled:opacity-40';
const actionClass = `${buttonClass} bg-slate-700 hover:bg-slate-600`;
const imageSource = (preview) => isAuthorMedia(preview)
  ? authorMediaSource(preview, preview.url || (preview.author_photo_asset_id
    ? authorPhotoAssetUrl(preview.author_photo_asset_id) : mediaUrl(preview.media_id)))
  : preview.url || mediaUrl(preview.media_id);
const isAv = (media) => media?.type === 'audio' || media?.type === 'video';

function ImageDialog({ preview, onClose }) {
  const dialogRef = useRef(null);
  useEffect(() => {
    const opener = document.activeElement;
    const dialog = dialogRef.current;
    dialog.showModal();
    return () => {
      dialog.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, []);
  return createPortal(
    <dialog
      ref={dialogRef}
      aria-label={`Изображение: ${preview.name || 'Медиа'}`}
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      className="max-h-[92vh] max-w-[94vw] rounded-xl border border-slate-600 bg-slate-950 p-4 text-slate-100 shadow-2xl backdrop:bg-black/80"
    >
      <div className="mb-3 flex items-center justify-between gap-4">
        <h2 className="text-sm font-bold">{preview.name || 'Изображение'}</h2>
        <button type="button" autoFocus onClick={onClose} className={actionClass}>Закрыть изображение</button>
      </div>
      <img src={imageSource(preview)} alt={preview.name || 'Изображение'} className="mx-auto max-h-[75vh] max-w-full object-contain" />
      {authorMediaCaption(preview) && <p className="mt-3 text-center font-bold">{authorMediaCaption(preview)}</p>}
    </dialog>,
    document.body,
  );
}

function PreviewImage({ preview, onEnlarge }) {
  return (
    <figure className="rounded border border-slate-700 bg-slate-900/40 p-1 text-center">
      <button type="button" aria-label={`Увеличить изображение ${preview.name || ''}`} onClick={() => onEnlarge(preview)} className="block w-full rounded focus-visible:outline focus-visible:outline-2 focus-visible:outline-yellow-400">
        <img src={imageSource(preview)} alt={preview.name || 'Изображение'} className={`mx-auto ${isAuthorMedia(preview) ? 'max-h-24' : 'max-h-[140px]'} max-w-full object-contain`} />
      </button>
      {authorMediaCaption(preview) && <figcaption className="mt-1 text-xs font-bold text-white">{authorMediaCaption(preview)}</figcaption>}
    </figure>
  );
}

export function AdminMediaPanel({ controller }) {
  const {
    adminQuestion, phase, sharedMedia, blackbox, volume, scope,
    mediaPreview, authorPreview, pendingAnswerShareId, previewResolving,
  } = controller;
  const [enlarged, setEnlarged] = useState(null);
  useEffect(() => { setEnlarged(null); }, [scope, mediaPreview?.media_id]);
  if (!adminQuestion) return null;
  const previewIsShared = Boolean(mediaPreview && mediaPreview.media_id === sharedMedia?.media_id);
  const hasBroadcastAv = isAv(sharedMedia);
  const compactAuthorPreview = isAuthorMedia(mediaPreview) && !sharedMedia && !adminQuestion.blackbox;
  const confirmationVisible = Boolean(mediaPreview && pendingAnswerShareId === mediaPreview.media_id);
  const broadcastName = isAuthorMedia(sharedMedia)
    ? sharedMedia.author_name || 'Автор вопроса'
    : sharedMedia?.name || ({ audio: 'Аудио', video: 'Видео', image: 'Изображение' })[sharedMedia?.type];
  const enlarge = (preview) => setEnlarged({ preview, scope });

  return (
    <section aria-label="Медиапульт" className="rounded-xl border border-slate-700 bg-slate-800/70 p-2">
      <div className={compactAuthorPreview ? 'sr-only' : 'mb-1 flex items-center justify-between gap-2'}>
        <h2 className="text-xs font-bold uppercase tracking-widest text-slate-400">Медиа</h2>
        {phase === 'QUESTION_READING' && authorPreview && !isAuthorMedia(mediaPreview) && <button type="button" onClick={() => controller.choosePreview(authorPreview)} className={actionClass}>Автор</button>}
      </div>

      {adminQuestion.blackbox && (
        <section aria-label="Чёрный ящик" className="mb-3 flex items-center gap-3 rounded-lg border border-red-800/70 bg-red-950/20 p-2">
          <img src={BLACKBOX_IMAGE_SOURCE} alt="" className="h-14 w-16 shrink-0 object-contain" />
          <div className="min-w-0 flex-1">
            <div className="flex justify-between gap-2 text-xs font-bold text-red-300">Чёрный ящик {blackbox && <BlackboxCountdown blackbox={blackbox} />}</div>
            <p className="my-1 text-[11px] text-slate-400">{blackbox ? 'Музыка и заставка включены.' : 'Музыка перед чтением вопроса.'}</p>
            <button type="button" onClick={blackbox ? controller.stopBlackbox : controller.startBlackbox} disabled={!blackbox && phase !== 'QUESTION_READING'} className={actionClass}>
              {blackbox ? 'Остановить чёрный ящик' : 'Запустить музыку'}
            </button>
          </div>
        </section>
      )}

      <div data-testid="private-media-preview" className={compactAuthorPreview ? '' : 'rounded-lg border border-slate-700 bg-slate-950/30 p-2'}>
        <h3 className="mb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">{isAuthorMedia(mediaPreview) ? 'Превью автора · только ведущему' : 'Выбрано · только ведущему'}</h3>
        {mediaPreview ? (
          <div className="flex flex-col gap-1">
            {!isAuthorMedia(mediaPreview) && <p className="break-words text-xs text-slate-200">{mediaPreview.name || 'Медиа'} <span className="text-slate-500">· {mediaSectionLabel(mediaPreview.section)}</span></p>}
            {mediaPreview.type === 'image' && <PreviewImage preview={mediaPreview} onEnlarge={enlarge} />}
            {isAv(mediaPreview) && (
              previewIsShared ? <p className="text-xs text-slate-400">Воспроизведение — в блоке «Сейчас у игроков».</p>
                : hasBroadcastAv || blackbox ? <p className="text-xs text-slate-400">{blackbox
                  ? 'Превью выбрано. Для прослушивания завершите чёрный ящик.'
                  : 'Превью выбрано. Для прослушивания скройте текущий эфир; публикация заменит его.'}</p>
                  : mediaPreview.type === 'video'
                    ? <video key={mediaPreview.media_id} src={mediaPreview.url} ref={(element) => { if (element) element.volume = normalizedVolume(volume); }} controls playsInline preload="metadata" className="max-h-[140px] w-full rounded bg-black object-contain" />
                    : <audio key={mediaPreview.media_id} src={mediaPreview.url} ref={(element) => { if (element) element.volume = normalizedVolume(volume); }} controls preload="metadata" className="w-full" />
            )}
            {confirmationVisible && (
              <div role="alert" aria-labelledby="answer-media-confirmation-title" className="rounded border border-amber-600/70 bg-amber-950/35 p-2">
                <h4 id="answer-media-confirmation-title" className="text-xs font-bold text-amber-300">Медиа из раздела «{mediaSectionLabel(mediaPreview.section)}»</h4>
                <p className="mt-1 text-xs text-amber-100/80">Игроки могут увидеть часть ответа раньше времени.</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <button type="button" onClick={controller.cancelAnswerMediaShare} className={actionClass}>Не показывать</button>
                  <button type="button" onClick={controller.confirmAnswerMediaShare} disabled={Boolean(blackbox) || previewResolving} className={actionClass}>Всё равно показать</button>
                </div>
              </div>
            )}
            <div className="flex gap-2">
              <button type="button" onClick={controller.sharePreview} disabled={previewIsShared || Boolean(blackbox) || confirmationVisible || previewResolving} className={`${buttonClass} flex-1 bg-blue-700 hover:bg-blue-600`}>
                {previewIsShared ? 'Показано игрокам' : blackbox ? 'Сначала завершите чёрный ящик' : previewResolving ? 'Обновление медиа…' : isAuthorMedia(mediaPreview) ? 'Показать автора' : 'Показать игрокам'}
              </button>
              <button type="button" onClick={() => controller.choosePreview(null)} aria-label="Закрыть предпросмотр" className={actionClass}>✕</button>
            </div>
          </div>
        ) : <p className="text-xs text-slate-500">Выберите миниатюру или медиа в тексте вопроса. Игроки увидят его только после публикации.</p>}
      </div>

      {/* This subtree does not depend on private selection or the game phase.
          Its sole synchronized player must survive every preview change. */}
      <div data-testid="broadcast-media" className={sharedMedia ? 'mt-2 rounded-lg border border-blue-900/60 bg-blue-950/20 p-2' : 'mt-1 flex flex-wrap gap-x-2 text-xs'}>
        <h3 className="text-[10px] font-bold uppercase tracking-wider text-blue-300">Сейчас у игроков</h3>
        {sharedMedia ? (
          <div className="mt-2 flex flex-col gap-2">
            <p className="break-words text-xs text-slate-200">{broadcastName}</p>
            {hasBroadcastAv && <SynchronizedMedia media={sharedMedia} volume={volume} onEnded={controller.reportMediaEnded} compact />}
            {sharedMedia.type === 'image' && !previewIsShared && <PreviewImage preview={{ ...sharedMedia, name: broadcastName }} onEnlarge={enlarge} />}
            <div className="flex flex-wrap gap-2">
              {hasBroadcastAv && <>
                <button type="button" onClick={controller.playMedia} className={actionClass}>Воспроизвести</button>
                <button type="button" onClick={controller.pauseMedia} className={actionClass}>Пауза</button>
                <button type="button" onClick={controller.stopMedia} className={actionClass}>Остановить</button>
              </>}
              {sharedMedia.has_next && <button type="button" onClick={controller.shareNextMedia} className={actionClass}>Следующее медиа</button>}
              <button type="button" onClick={controller.hideMedia} className={actionClass}>Скрыть</button>
            </div>
          </div>
        ) : <p className="text-[10px] text-slate-500">{blackbox ? 'Заставка чёрного ящика' : 'Медиа не опубликовано'}</p>}
      </div>
      {enlarged?.scope === scope && <ImageDialog preview={enlarged.preview} onClose={() => setEnlarged(null)} />}
    </section>
  );
}
