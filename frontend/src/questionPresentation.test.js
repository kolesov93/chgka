import assert from 'node:assert/strict';
import test from 'node:test';

import { confirmedBroadcast, hostQuestionSections, hostReadingPlan, visibleLeadInHtml } from './questionPresentation.js';


test('question lead-in is visible only while the host reads the question', () => {
  const html = '<p>Поговорите со знатоками.</p>';

  assert.equal(visibleLeadInHtml(html, 'QUESTION_READING'), html);
  assert.equal(visibleLeadInHtml(html, 'DISCUSSION'), null);
  assert.equal(visibleLeadInHtml(html, 'TEAM_ANSWER'), null);
  assert.equal(visibleLeadInHtml('', 'QUESTION_READING'), null);
  assert.equal(visibleLeadInHtml(null, 'QUESTION_READING'), null);
});

test('blitz and superblitz share their lead-in and introduction only on the first part', () => {
  for (const kind of ['blitz', 'superblitz']) {
    const question = {
      kind, round_lead_in_html: 'Общая подводка', intro_html: 'Вступление',
      lead_in_html: 'Частная подводка', question_html: 'Вопрос', answer_html: 'Ответ',
      media: [{ media_ref: 'opening', section: 'intro', type: 'image' }],
    };
    for (const part_index of [0, 1, 2]) {
      const sections = hostQuestionSections({ ...question, part_index }, 'QUESTION_READING');
      const plan = hostReadingPlan(sections, 'QUESTION_READING', false, [], []);
      assert.deepEqual(plan.unread.map(({ id }) => id), part_index === 0
        ? ['round_lead_in', 'intro', 'lead_in', 'question'] : ['lead_in', 'question']);
      assert.equal(plan.pending.length, part_index === 0 ? 1 : 0);
    }
  }
});

test('media-only sections require no reading and identical filenames in the answer have separate steps', () => {
  const descriptor = { name: 'same.png', type: 'image' };
  const question = {
    kind: 'normal', lead_in_html: ' ', question_html: '<p>&nbsp;<span class="media-placeholder"></span></p>',
    answer_html: '<p>Ответ</p>', comment_html: '<p>Разбор</p>', sources_html: '<p>Источник</p>',
    media: [
      { ...descriptor, section: 'question', media_ref: 'q1' },
      { ...descriptor, section: 'question', media_ref: 'q2' },
      { ...descriptor, section: 'answer', media_ref: 'a1' },
      { ...descriptor, section: 'comment', media_ref: 'c1' },
    ],
  };
  const planAt = (phase) => hostReadingPlan(hostQuestionSections(question, phase), phase, false, [], ['q1']);
  const reading = planAt('QUESTION_READING');
  assert.equal(reading.current, 'question');
  assert.equal(reading.unread.length, 0);
  assert.deepEqual(reading.pending.map((item) => item.media_ref), ['q2']);
  assert.deepEqual(planAt('DISCUSSION').pending, []);
  assert.deepEqual(planAt('TEAM_ANSWER').pending, []);
  assert.deepEqual(planAt('POST_ROUND').unread.map((section) => section.id), ['answer', 'comment']);
  assert.deepEqual(planAt('POST_ROUND').pending.map((item) => item.media_ref), ['a1', 'c1']);
});

test('public broadcasts count only with a matched private reference and actual playback for recordings', () => {
  const image = { type: 'image', media_id: 'image-token' };
  assert.equal(confirmedBroadcast(image, undefined), null);
  assert.equal(confirmedBroadcast({ ...image, presentation_kind: 'author' }, 'ref'), null);
  assert.equal(confirmedBroadcast(image, 'ref'), 'ref');
  for (const type of ['audio', 'video']) {
    const stopped = { media_id: 'token', type, playback_state: 'stopped', playback_generation: 0 };
    assert.equal(confirmedBroadcast(stopped, 'ref'), null);
    assert.equal(confirmedBroadcast({ ...stopped, playback_state: 'playing' }, 'ref'), 'ref');
    assert.equal(confirmedBroadcast({ ...stopped, playback_generation: 2 }, 'ref'), 'ref');
  }
});
