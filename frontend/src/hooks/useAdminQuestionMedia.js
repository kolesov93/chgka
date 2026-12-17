import { useEffect, useRef, useState } from 'react';
import { isAuthorMedia } from '../authorMedia';
import { requiresAnswerMediaConfirmation } from '../interactionGuards';
import { authorPhotoAssetUrl, mediaUrl } from '../mediaUrls';
import { mediaTypeLabel, responseMessage } from '../uiText';

function previewFromResponse(response, fallbackSection) {
  return {
    ...response,
    url: response.presentation_kind === 'author' && response.author_photo_asset_id
      ? authorPhotoAssetUrl(response.author_photo_asset_id)
      : mediaUrl(response.media_id),
    section: response.section || fallbackSection,
  };
}

export function useAdminQuestionMedia({
  adminQuestion, phase, sharedMedia, blackbox, volume, addNotification,
  questionKey, socketClient,
}) {
  const scope = adminQuestion
    ? questionKey ?? [adminQuestion.sector, adminQuestion.kind, adminQuestion.part_index ?? 0].join(':')
    : null;
  const [stateScope, setStateScope] = useState(scope);
  const [mediaPreview, setMediaPreview] = useState(null);
  const [pendingAnswerShareId, setPendingAnswerShareId] = useState(null);
  const [resolvedImages, setResolvedImages] = useState({});
  const [questionSnapshot, setQuestionSnapshot] = useState(adminQuestion);
  const generationRef = useRef(0);
  const selectionRequestRef = useRef(0);
  // Public broadcasts expose only the opaque token. The matching descriptor
  // stays private to this question, including when a preview changes.
  const [verifiedMediaRefs, setVerifiedMediaRefs] = useState(() => new Map());
  const rememberMedia = (id, ref) => {
    setVerifiedMediaRefs((previous) => new Map(previous).set(id, ref));
  };
  const previousSharedMediaRef = useRef(sharedMedia);
  const sharedMediaRef = useRef(sharedMedia);
  sharedMediaRef.current = sharedMedia;
  // Invalidate callbacks as soon as a new question is rendered, before its
  // resolution effect is installed.
  if (stateScope !== scope || questionSnapshot !== adminQuestion) {
    setQuestionSnapshot(adminQuestion);
    generationRef.current += 1;
    selectionRequestRef.current += 1;
    setVerifiedMediaRefs(new Map());
  }
  if (stateScope !== scope) {
    // Reset this component's state during render so children cannot display a
    // previous question for one paint while waiting for a passive effect.
    setStateScope(scope);
    setMediaPreview(null);
    setResolvedImages({});
    setPendingAnswerShareId(null);
  }

  const authorPreview = adminQuestion?.author_media?.media_id
    ? previewFromResponse(adminQuestion.author_media, 'author') : null;
  const mediaSignature = JSON.stringify((adminQuestion?.media || []).map((item) => [item.media_ref, item.type, item.section]));

  useEffect(() => {
    const previous = previousSharedMediaRef.current;
    previousSharedMediaRef.current = sharedMedia;
    if (!previous?.media_id || previous.media_id === sharedMedia?.media_id || isAuthorMedia(previous)) return;
    // The server revokes the old non-author token when a broadcast is hidden
    // or replaced. Do not offer that expired token for another publication.
    setMediaPreview((current) => current?.media_id === previous.media_id ? null : current);
    setResolvedImages((current) => Object.fromEntries(Object.entries(current)
      .filter(([, item]) => item.preview?.media_id !== previous.media_id)));
  }, [sharedMedia?.media_id]);

  useEffect(() => {
    const generation = ++generationRef.current;
    for (const descriptor of adminQuestion?.media || []) {
      // Recovery may revoke tokens while reopening the same sector/part.
      // A reconnect sends public state first, then the private question. Match
      // any active recording by token even when no private preview is open.
      // Resolving descriptors neither fetches the recording nor plays it.
      if (descriptor.type !== 'image' && descriptor.media_ref !== mediaPreview?.media_ref
        && descriptor.type !== sharedMedia?.type) continue;
      socketClient.emit('admin_resolve_media', { media_ref: descriptor.media_ref }, (response) => {
        if (generationRef.current !== generation) return;
        const resolution = response?.ok
          ? { status: 'ready', preview: previewFromResponse(response, descriptor.section) }
          : { status: 'error' };
        if (response?.ok) rememberMedia(response.media_id, descriptor.media_ref);
        if (descriptor.type === 'image') {
          setResolvedImages((current) => ({ ...current, [descriptor.media_ref]: resolution }));
        }
        setMediaPreview((current) => {
          if (current?.media_ref !== descriptor.media_ref || current.media_id === sharedMediaRef.current?.media_id) return current;
          return response?.ok ? resolution.preview : null;
        });
      });
    }
    return () => { generationRef.current += 1; };
  }, [scope, adminQuestion, mediaSignature, socketClient]);

  useEffect(() => {
    if (phase === 'QUESTION_READING' && authorPreview) {
      setMediaPreview(authorPreview);
    } else {
      setMediaPreview((current) => isAuthorMedia(current) ? null : current);
    }
  }, [scope, adminQuestion?.author_media?.media_id, phase]);

  useEffect(() => {
    setPendingAnswerShareId(null);
  }, [mediaPreview?.media_id, scope, phase]);

  const choosePreview = (preview) => {
    selectionRequestRef.current += 1;
    setPendingAnswerShareId(null);
    setMediaPreview(preview);
  };

  const selectMedia = (mediaRef, section) => {
    const descriptor = (adminQuestion?.media || []).find((item) => item.media_ref === mediaRef);
    if (!descriptor) {
      addNotification({ type: 'warning', message: 'Медиа не найдено в текущей секции' });
      return;
    }
    const cached = resolvedImages[mediaRef];
    if (descriptor.type === 'image' && cached?.status === 'ready' && verifiedMediaRefs.has(cached.preview.media_id)) {
      choosePreview(cached.preview);
      return;
    }
    const generation = generationRef.current;
    const request = ++selectionRequestRef.current;
    socketClient.emit('admin_resolve_media', { media_ref: mediaRef }, (response) => {
      if (generationRef.current !== generation || selectionRequestRef.current !== request) return;
      if (!response?.ok) {
        if (descriptor.type === 'image') setResolvedImages((current) => ({ ...current, [mediaRef]: { status: 'error' } }));
        addNotification({ type: 'warning', message: responseMessage(response, 'Не удалось открыть медиа') });
        return;
      }
      const preview = previewFromResponse(response, descriptor.section || section);
      rememberMedia(preview.media_id, preview.media_ref);
      if (preview.type === 'image') setResolvedImages((current) => ({ ...current, [mediaRef]: { status: 'ready', preview } }));
      setPendingAnswerShareId(null);
      setMediaPreview(preview);
    });
  };

  const shareResolved = (preview) => {
    if (!preview || blackbox || preview.media_id === sharedMedia?.media_id) return;
    if (isAuthorMedia(preview) && phase !== 'QUESTION_READING') return;
    if (!isAuthorMedia(preview) && !verifiedMediaRefs.has(preview.media_id)) return;
    if (requiresAnswerMediaConfirmation(preview, phase)) {
      setPendingAnswerShareId(preview.media_id);
      return;
    }
    socketClient.emit('admin_share_media', { media_id: preview.media_id });
  };
  const broadcastRef = sharedMedia?.media_id ? verifiedMediaRefs.get(sharedMedia.media_id) : null;
  const playMedia = () => socketClient.emit('admin_play_media');
  const mediaAction = (item) => {
    if (blackbox) return null;
    const label = mediaTypeLabel(item.type);
    if (broadcastRef === item.media_ref) {
      return item.type === 'image' ? null : { label: 'Запустить ' + label, run: playMedia };
    }
    const preview = item.media_ref === mediaPreview?.media_ref ? mediaPreview : resolvedImages[item.media_ref]?.preview;
    if (preview && verifiedMediaRefs.get(preview.media_id) === item.media_ref) {
      return { label: 'Показать ' + label, run: () => shareResolved(preview) };
    }
    return { label: 'Открыть ' + label, run: () => selectMedia(item.media_ref, item.section) };
  };
  const confirmAnswerMediaShare = () => {
    if (!blackbox && pendingAnswerShareId && pendingAnswerShareId === mediaPreview?.media_id && verifiedMediaRefs.has(pendingAnswerShareId)) {
      socketClient.emit('admin_share_media', { media_id: pendingAnswerShareId });
    }
    setPendingAnswerShareId(null);
  };
  const shareNextMedia = () => {
    const expectedId = sharedMedia?.media_id;
    const generation = generationRef.current;
    const request = ++selectionRequestRef.current;
    socketClient.emit('admin_share_next_media', { expected_media_id: expectedId }, (response) => {
      if (generationRef.current !== generation) return;
      if (!response?.ok) {
        addNotification({ type: 'warning', message: response?.error === 'no_next_media'
          ? 'В этой секции больше нет медиа' : responseMessage(response, 'Не удалось показать следующее медиа') });
        return;
      }
      // A later broadcast must not be overwritten by a delayed acknowledgement.
      const currentId = sharedMediaRef.current?.media_id;
      if (currentId !== expectedId && currentId !== response.media_id) return;
      const preview = previewFromResponse(response, response.section);
      rememberMedia(preview.media_id, preview.media_ref);
      if (preview.type === 'image') setResolvedImages((current) => ({ ...current, [preview.media_ref]: { status: 'ready', preview } }));
      if (selectionRequestRef.current === request) choosePreview(preview);
    });
  };
  const startBlackbox = () => {
    socketClient.emit('admin_start_blackbox', {}, (response) => {
      if (!response?.ok) addNotification({ type: 'warning', message: responseMessage(response, 'Не удалось запустить чёрный ящик') });
    });
  };

  return {
    adminQuestion, phase, sharedMedia, blackbox, volume, scope,
    mediaPreview: isAuthorMedia(mediaPreview) && phase !== 'QUESTION_READING' ? null : mediaPreview,
    previewResolving: Boolean(mediaPreview && !isAuthorMedia(mediaPreview) && !verifiedMediaRefs.has(mediaPreview.media_id)),
    authorPreview, resolvedImages, pendingAnswerShareId,
    selectMedia, choosePreview, sharePreview: () => shareResolved(mediaPreview), confirmAnswerMediaShare, shareNextMedia,
    broadcastRef, mediaAction, playMedia,
    cancelAnswerMediaShare: () => setPendingAnswerShareId(null),
    startBlackbox,
    stopBlackbox: () => socketClient.emit('admin_stop_blackbox', { playback_generation: blackbox?.playback_generation }),
    reportMediaEnded: (payload) => socketClient.emit('admin_media_ended', payload),
    pauseMedia: () => socketClient.emit('admin_pause_media'),
    stopMedia: () => socketClient.emit('admin_stop_media'),
    hideMedia: () => socketClient.emit('admin_hide_media'),
  };
}
