import test from 'node:test';
import assert from 'node:assert/strict';

import {
  awardCandidateDetail,
  awardLeaders,
  awardModeLabel,
  nextUnvotedParticipant,
} from './awardVoting.js';


test('award mode and candidates have concise Russian labels', () => {
  assert.equal(awardModeLabel('best'), 'Лучший игрок/вопрос');
  assert.equal(awardModeLabel('none'), 'Без голосования');
  assert.equal(
    awardCandidateDetail({
      kind: 'question',
      sector: 4,
      part_index: 1,
      author: 'Елена Орлова',
    }),
    'Сектор 4 · часть 2 · Елена Орлова',
  );
});


test('next voter skips recorded votes and wraps after the current person', () => {
  const voters = [
    { participant_id: 'p1' },
    { participant_id: 'p2' },
    { participant_id: 'p3' },
  ];
  assert.equal(
    nextUnvotedParticipant(voters, { p2: 'candidate-1' }, 'p1').participant_id,
    'p3',
  );
  assert.equal(
    nextUnvotedParticipant(voters, { p1: 'candidate-1', p3: 'candidate-2' }, 'p3').participant_id,
    'p2',
  );
  assert.equal(nextUnvotedParticipant(voters, { p1: 'a', p2: 'b', p3: 'c' }), null);
});


test('leader calculation keeps every tied top candidate including a zero-vote tie', () => {
  const candidates = [
    { candidate_id: 'a' },
    { candidate_id: 'b' },
    { candidate_id: 'c' },
  ];
  assert.deepEqual(awardLeaders(candidates, { a: 2, b: 2, c: 1 }), candidates.slice(0, 2));
  assert.deepEqual(awardLeaders(candidates, {}), candidates);
});
