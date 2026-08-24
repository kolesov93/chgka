import assert from 'node:assert/strict';
import test from 'node:test';

import {
  personalParticipantLabel,
  personalQuestionAssignmentLabel,
  splitPersonalQuestions,
} from './personalQuestions.js';

test('personal questions keep pack order within available and asked sections', () => {
  const split = splitPersonalQuestions({
    questions: [
      { id: 'one', asked: true },
      { id: 'two', asked: false },
      { id: 'three', asked: true },
      { id: 'four', asked: false },
    ],
  });

  assert.deepEqual(split.available.map((item) => item.id), ['two', 'four']);
  assert.deepEqual(split.asked.map((item) => item.id), ['one', 'three']);
});

test('compact participant labels include the current-meeting balance', () => {
  assert.equal(
    personalParticipantLabel({ name: 'Мария', asked_count: 2 }),
    'Мария · 2',
  );
  assert.equal(personalParticipantLabel({ name: 'Иван' }), 'Иван · 0');
});

test('assignment copy distinguishes current meeting from durable history', () => {
  assert.equal(
    personalQuestionAssignmentLabel({
      assignment: { name: 'Мария', source: 'current' },
    }),
    'Кому: Мария',
  );
  assert.equal(
    personalQuestionAssignmentLabel({
      assignment: { name: 'Иван', source: 'history' },
    }),
    'Ранее: Иван',
  );
});
