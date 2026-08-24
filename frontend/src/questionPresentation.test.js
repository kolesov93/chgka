import assert from 'node:assert/strict';
import test from 'node:test';

import { visibleLeadInHtml } from './questionPresentation.js';


test('question lead-in is visible only while the host reads the question', () => {
  const html = '<p>Поговорите со знатоками.</p>';

  assert.equal(visibleLeadInHtml(html, 'QUESTION_READING'), html);
  assert.equal(visibleLeadInHtml(html, 'DISCUSSION'), null);
  assert.equal(visibleLeadInHtml(html, 'TEAM_ANSWER'), null);
  assert.equal(visibleLeadInHtml('', 'QUESTION_READING'), null);
  assert.equal(visibleLeadInHtml(null, 'QUESTION_READING'), null);
});
