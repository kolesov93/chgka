import React, { StrictMode } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { HostReadingReminder } from '../src/components/HostReadingReminder';
import { AdminQuestionPanel } from '../src/components/AdminQuestionPanel';
import { AdminMediaPanel } from '../src/components/AdminMediaPanel';
import { useHostReading } from '../src/hooks/useHostReading';
import { useAdminQuestionMedia } from '../src/hooks/useAdminQuestionMedia';
import '../src/index.css';

const descriptors = [
  { media_ref: 'question-image', name: 'Схема вопроса', section: 'question', type: 'image' },
  { media_ref: 'answer-image', name: 'Схема ответа', section: 'answer', type: 'image' },
  { media_ref: 'question-audio', name: 'Запись', section: 'question', type: 'audio' },
  { media_ref: 'question-video', name: 'Видео', section: 'question', type: 'video' },
];
const placeholder = (ref) => `<span class="media-placeholder" data-media-ref="${ref}"></span>`;
const question = {
  sector: 1, kind: 'normal', part_index: 0, title: 'Публичный тестовый вопрос', author: 'Автор примера',
  question_html: `<p>Вопрос ${placeholder('question-image')} ${placeholder('question-audio')} ${placeholder('question-video')}</p>`,
  answer_html: `<p>Ответ ${placeholder('answer-image')}</p>`,
  media: descriptors,
};
const root = createRoot(document.getElementById('root'));
const requests = [];
const pending = [];
const notifications = [];
const playVolumes = [];
// Install HTTP interception before resolving any URLs, so this harness never
// contacts a backend, even if one happens to be running on the machine.
let autoResolve = false;
let tokenSuffix = 'token';
let controller;
let options = {
  adminQuestion: question, phase: 'QUESTION_READING', questionKey: 'first:0',
  sharedMedia: null, blackbox: null, volume: 0.23,
};
const responseFor = (mediaRef, extra = {}) => ({
  ok: true, ...descriptors.find((item) => item.media_ref === mediaRef), media_id: `${mediaRef}-${tokenSuffix}`, ...extra,
});
const socketClient = {
  emit(event, payload, callback) {
    requests.push({ event, payload });
    if (callback) pending.push({ event, payload, callback });
    if (event === 'admin_resolve_media' && autoResolve) callback(responseFor(payload.media_ref));
  },
};
const nativePlay = HTMLMediaElement.prototype.play;
HTMLMediaElement.prototype.play = function play() {
  playVolumes.push(this.volume);
  return nativePlay.call(this);
};

function Harness() {
  controller = useAdminQuestionMedia({ ...options, socketClient, addNotification: (value) => notifications.push(value) });
  const reading = useHostReading(controller, options.round, options.generation);
  return <main className="grid grid-cols-[minmax(0,1fr)_420px] items-start gap-4 p-4">
    <AdminQuestionPanel adminQuestion={options.adminQuestion} reading={reading} controller={controller} />
    <aside><HostReadingReminder reading={reading} /><AdminMediaPanel controller={controller} /></aside>
  </main>;
}
const render = () => flushSync(() => root.render(<StrictMode><Harness /></StrictMode>));
window.componentTest = {
  requests, notifications, playVolumes,
  update(next) { options = { ...options, ...next }; render(); },
  updateQuestion(next) { options = { ...options, adminQuestion: { ...options.adminQuestion, ...next } }; render(); },
  autoResolve(value) { autoResolve = value; },
  tokenSuffix(value) { tokenSuffix = value; },
  pendingCount() { return pending.length; },
  reply(index, response) { flushSync(() => pending[index].callback(response)); },
  replyLast(event, response) { flushSync(() => pending.findLast((item) => item.event === event).callback(response)); },
  replyMedia(mediaRef, extra = {}) { flushSync(() => pending.findLast((item) => item.event === 'admin_resolve_media' && item.payload.media_ref === mediaRef).callback(responseFor(mediaRef, extra))); },
  responseFor,
  snapshot() { return { selected: controller.mediaPreview, resolved: controller.resolvedImages, pending: controller.pendingAnswerShareId }; },
};
render();
