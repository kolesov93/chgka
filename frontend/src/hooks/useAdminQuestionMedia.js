import { useEffect, useRef, useState } from 'react';
import { isAuthorMedia } from '../authorMedia';
import { requiresAnswerMediaConfirmation } from '../interactionGuards';
import { authorPhotoAssetUrl, mediaUrl } from '../mediaUrls';
import { responseMessage } from '../uiText';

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
  const scopeRef = useRef(scope);
  const questionSnapshotRef = useRef(adminQuestion);
  const generationRef = useRef(0);
  const selectionRequestRef = useRef(0);
  const verifiedMediaIdsRef = useRef(new Set());
  const previousSharedMediaRef = useRef(sharedMedia);
  const sharedMediaRef = useRef(sharedMedia);
  sharedMediaRef.current = sharedMedia;
  // Invalidate callbacks as soon as a new question is rendered, before its
  // resolution effect is installed.
  if (scopeRef.current !== scope || questionSnapshotRef.current !== adminQuestion) {
    scopeRef.current = scope;
    questionSnapshotRef.current = adminQuestion;
    generationRef.current += 1;
    selectionRequestRef.current += 1;
    verifiedMediaIdsRef.current = new Set();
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
      // Refresh thumbnails and a selected private AV on every authoritative
      // question snapshot, without remounting the separate broadcast player.
      if (descriptor.type !== 'image' && descriptor.media_ref !== mediaPreview?.media_ref) continue;
      socketClient.emit('admin_resolve_media', { media_ref: descriptor.media_ref }, (response) => {
        if (generationRef.current !== generation) return;
        const resolution = response?.ok
          ? { status: 'ready', preview: previewFromResponse(response, descriptor.section) }
          : { status: 'error' };
        if (response?.ok) verifiedMediaIdsRef.current.add(response.media_id);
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
    if (descriptor.type === 'image' && cached?.status === 'ready' && verifiedMediaIdsRef.current.has(cached.preview.media_id)) {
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
      verifiedMediaIdsRef.current.add(preview.media_id);
      if (preview.type === 'image') setResolvedImages((current) => ({ ...current, [mediaRef]: { status: 'ready', preview } }));
      setPendingAnswerShareId(null);
      setMediaPreview(preview);
    });
  };

  const sharePreview = () => {
    if (!mediaPreview || blackbox || mediaPreview.media_id === sharedMedia?.media_id) return;
    if (isAuthorMedia(mediaPreview) && phase !== 'QUESTION_READING') return;
    if (!isAuthorMedia(mediaPreview) && !verifiedMediaIdsRef.current.has(mediaPreview.media_id)) return;
    if (requiresAnswerMediaConfirmation(mediaPreview, phase)) {
      setPendingAnswerShareId(mediaPreview.media_id);
      return;
    }
    socketClient.emit('admin_share_media', { media_id: mediaPreview.media_id });
  };
  const confirmAnswerMediaShare = () => {
    if (!blackbox && pendingAnswerShareId && pendingAnswerShareId === mediaPreview?.media_id && verifiedMediaIdsRef.current.has(pendingAnswerShareId)) {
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
      verifiedMediaIdsRef.current.add(preview.media_id);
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
    previewResolving: Boolean(mediaPreview && !isAuthorMedia(mediaPreview) && !verifiedMediaIdsRef.current.has(mediaPreview.media_id)),
    authorPreview, resolvedImages, pendingAnswerShareId,
    selectMedia, choosePreview, sharePreview, confirmAnswerMediaShare, shareNextMedia,
    cancelAnswerMediaShare: () => setPendingAnswerShareId(null),
    startBlackbox,
    stopBlackbox: () => socketClient.emit('admin_stop_blackbox', { playback_generation: blackbox?.playback_generation }),
    reportMediaEnded: (payload) => socketClient.emit('admin_media_ended', payload),
    playMedia: () => socketClient.emit('admin_play_media'),
    pauseMedia: () => socketClient.emit('admin_pause_media'),
    stopMedia: () => socketClient.emit('admin_stop_media'),
    hideMedia: () => socketClient.emit('admin_hide_media'),
  };
}
