import assert from 'node:assert/strict';
import test from 'node:test';

import { isPlayerMirrorMessage, PLAYER_MIRROR_READY, PLAYER_MIRROR_STATE, playerMirrorState } from './playerMirror.js';

test('a mirror message must come from its expected window, origin and direction', () => {
  const peer = {};
  const origin = 'https://game.example';
  const event = { source: peer, origin, data: { type: PLAYER_MIRROR_READY } };
  assert.equal(isPlayerMirrorMessage(event, peer, origin, PLAYER_MIRROR_READY), true);
  assert.equal(isPlayerMirrorMessage(event, {}, origin, PLAYER_MIRROR_READY), false);
  assert.equal(isPlayerMirrorMessage(event, peer, 'https://example.net', PLAYER_MIRROR_READY), false);
  assert.equal(isPlayerMirrorMessage(event, peer, origin, PLAYER_MIRROR_STATE), false);
  assert.equal(isPlayerMirrorMessage({ ...event, source: null }, null, origin, PLAYER_MIRROR_READY), false);
});

test('mirror projection keeps presentation and timing but excludes host and group details', () => {
  const shared = { media_id: 'shared-video', type: 'video', started_at_ms: 10, server_now_ms: 20 };
  const snapshot = playerMirrorState({
    phase: 'QUESTION_READING', score: { znatoki: 2, tv: 1 }, spin_received_at_ms: 100,
    shared_media: shared,
    team: { captain: { name: 'Капитан', group_id: 'group-one' }, credit: { debt: 1, repayment_request: { id: 'secret' } } },
    round: { kind: 'normal', respondent: { name: 'Игрок', participant_id: 'id-one' } },
    blackbox: { playback_generation: 1 },
    logs: ['private log'], admin_question: { answer_html: 'private answer' },
    pack_info: { intro_html: 'private intro' }, admin_token: 'private token',
  });

  assert.deepEqual(snapshot.score, { znatoki: 2, tv: 1 });
  assert.deepEqual(snapshot.shared_media, { ...shared, received_at_ms: 100 });
  assert.equal(snapshot.spin_received_at_ms, 100);
  assert.equal(snapshot.blackbox, true);
  assert.deepEqual(snapshot.team.captain, { name: 'Капитан' });
  assert.equal(snapshot.team.credit.debt, 1);
  assert.deepEqual(snapshot.round, { kind: 'normal', respondent: { name: 'Игрок' } });
  assert.doesNotMatch(JSON.stringify(snapshot), /private|group-one|id-one|repayment_request/);
  assert.equal(playerMirrorState(null), null);
});
