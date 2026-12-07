import test from 'node:test';
import assert from 'node:assert/strict';

import {
  ADMIN_ENTRY_PATH,
  ADMIN_HISTORY_PATH,
  ENTRYPOINT_ADMIN,
  ENTRYPOINT_ADMIN_HISTORY,
  ENTRYPOINT_PLAYER_VIEW,
  ENTRYPOINT_PLAYER,
  ENTRYPOINT_DEMO,
  DEMO_ENTRY_PATH,
  PLAYER_VIEW_PATH,
  PLAYER_ENTRY_PATH,
  entrypointDocumentTitle,
  entrypointLoginSubtitle,
  resolveEntrypoint,
  isAdminEntrypoint,
} from './entrypoint.js';

test('player mirror is a separate exact entrypoint, not a host or player login', () => {
  for (const path of ['/admin/player-view', '/admin/player-view/']) {
    assert.deepEqual(resolveEntrypoint(path), {
      entrypoint: ENTRYPOINT_PLAYER_VIEW, canonicalPath: PLAYER_VIEW_PATH,
    });
  }
  assert.deepEqual(resolveEntrypoint('/chgka/admin/player-view/', '/chgka/'), {
    entrypoint: ENTRYPOINT_PLAYER_VIEW, canonicalPath: '/chgka/admin/player-view',
  });
  assert.equal(resolveEntrypoint('/admin/player-view/more').entrypoint, ENTRYPOINT_PLAYER);
  assert.equal(isAdminEntrypoint(ENTRYPOINT_PLAYER_VIEW), false);
  assert.equal(entrypointDocumentTitle(ENTRYPOINT_PLAYER_VIEW), 'Что? Где? Когда? — Вид игрока');
});

test('demo has an exact public entrypoint under root and a deployment prefix', () => {
  for (const path of ['/demo', '/demo/']) {
    assert.deepEqual(resolveEntrypoint(path), {
      entrypoint: ENTRYPOINT_DEMO, canonicalPath: DEMO_ENTRY_PATH,
    });
  }
  assert.deepEqual(resolveEntrypoint('/chgka/demo/', '/chgka/'), {
    entrypoint: ENTRYPOINT_DEMO, canonicalPath: '/chgka/demo',
  });
  for (const path of ['/demo/admin', '/demo/play', '/demonstration']) {
    assert.equal(resolveEntrypoint(path).entrypoint, ENTRYPOINT_PLAYER);
  }
  assert.equal(isAdminEntrypoint(ENTRYPOINT_DEMO), false);
  assert.equal(entrypointDocumentTitle(ENTRYPOINT_DEMO), 'Что? Где? Когда? — Демо');
  assert.equal(entrypointLoginSubtitle(ENTRYPOINT_DEMO), null);
});


test('admin paths resolve only to the host entrypoint', () => {
  assert.deepEqual(resolveEntrypoint('/admin'), {
    entrypoint: ENTRYPOINT_ADMIN,
    canonicalPath: ADMIN_ENTRY_PATH,
  });
  assert.deepEqual(resolveEntrypoint('/admin/'), {
    entrypoint: ENTRYPOINT_ADMIN,
    canonicalPath: ADMIN_ENTRY_PATH,
  });
});

test('history has its own exact admin entrypoint', () => {
  assert.deepEqual(resolveEntrypoint('/admin/history'), {
    entrypoint: ENTRYPOINT_ADMIN_HISTORY,
    canonicalPath: ADMIN_HISTORY_PATH,
  });
  assert.deepEqual(resolveEntrypoint('/admin/history/'), {
    entrypoint: ENTRYPOINT_ADMIN_HISTORY,
    canonicalPath: ADMIN_HISTORY_PATH,
  });
  assert.equal(isAdminEntrypoint(ENTRYPOINT_ADMIN), true);
  assert.equal(isAdminEntrypoint(ENTRYPOINT_ADMIN_HISTORY), true);
  assert.equal(isAdminEntrypoint(ENTRYPOINT_PLAYER), false);
});


test('player and fallback paths resolve to the player entrypoint', () => {
  for (const path of ['/play', '/play/', '/', '/unknown', '', null]) {
    assert.deepEqual(resolveEntrypoint(path), {
      entrypoint: ENTRYPOINT_PLAYER,
      canonicalPath: PLAYER_ENTRY_PATH,
    });
  }
});


test('nested admin-looking paths do not expose the host entrypoint', () => {
  assert.equal(resolveEntrypoint('/admin/reset').entrypoint, ENTRYPOINT_PLAYER);
  assert.equal(resolveEntrypoint('/admin/history/export').entrypoint, ENTRYPOINT_PLAYER);
  assert.equal(resolveEntrypoint('/play/admin').entrypoint, ENTRYPOINT_PLAYER);
});


test('entrypoints preserve a configured application prefix', () => {
  const basePath = '/chgka/';
  assert.deepEqual(resolveEntrypoint('/chgka/admin', basePath), {
    entrypoint: ENTRYPOINT_ADMIN,
    canonicalPath: '/chgka/admin',
  });
  assert.deepEqual(resolveEntrypoint('/chgka/admin/history/', basePath), {
    entrypoint: ENTRYPOINT_ADMIN_HISTORY,
    canonicalPath: '/chgka/admin/history',
  });
  for (const path of ['/chgka', '/chgka/', '/chgka/unknown', '/admin']) {
    assert.deepEqual(resolveEntrypoint(path, basePath), {
      entrypoint: ENTRYPOINT_PLAYER,
      canonicalPath: '/chgka/play',
    });
  }
});


test('entrypoints provide distinct document titles and admin login subtitles', () => {
  assert.equal(
    entrypointDocumentTitle(ENTRYPOINT_ADMIN),
    'Что? Где? Когда? — Ведущий',
  );
  assert.equal(entrypointLoginSubtitle(ENTRYPOINT_ADMIN), '[ведущий]');
  assert.equal(
    entrypointDocumentTitle(ENTRYPOINT_ADMIN_HISTORY),
    'Что? Где? Когда? — История игр',
  );
  assert.equal(
    entrypointLoginSubtitle(ENTRYPOINT_ADMIN_HISTORY),
    '[история игр]',
  );
  assert.equal(entrypointDocumentTitle(ENTRYPOINT_PLAYER), 'Что? Где? Когда?');
  assert.equal(entrypointLoginSubtitle(ENTRYPOINT_PLAYER), null);
});
