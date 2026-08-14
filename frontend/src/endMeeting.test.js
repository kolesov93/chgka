import assert from 'node:assert/strict';
import test from 'node:test';

import { canEndMeeting } from './endMeeting.js';


test('meeting can end from intro through game over, but not from login', () => {
  assert.equal(canEndMeeting('LOGIN'), false);
  for (const phase of [
    'INTRO',
    'PRE_ROUND',
    'QUESTION_READING',
    'DISCUSSION',
    'TEAM_ANSWER',
    'POST_ROUND',
    'GAME_OVER',
  ]) {
    assert.equal(canEndMeeting(phase), true, phase);
  }
});
