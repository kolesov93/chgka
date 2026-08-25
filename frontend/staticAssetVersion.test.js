import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

import { staticAssetVersion } from './staticAssetVersion.js';


function fixture(files) {
  const root = mkdtempSync(join(tmpdir(), 'chgka-static-assets-'));
  mkdirSync(join(root, 'images'), { recursive: true });
  mkdirSync(join(root, 'sounds'), { recursive: true });
  for (const [path, content] of Object.entries(files)) {
    const target = join(root, path);
    mkdirSync(join(target, '..'), { recursive: true });
    writeFileSync(target, content);
  }
  return root;
}


test('static asset version is stable and changes with served content', () => {
  const first = fixture({
    'sounds/wheel.mp3': 'same-audio',
    'images/table.webp': 'same-image',
  });
  const reordered = fixture({
    'images/table.webp': 'same-image',
    'sounds/wheel.mp3': 'same-audio',
  });
  const changed = fixture({
    'sounds/wheel.mp3': 'changed-audio',
    'images/table.webp': 'same-image',
  });

  assert.match(staticAssetVersion(first), /^[a-f0-9]{16}$/);
  assert.equal(staticAssetVersion(first), staticAssetVersion(reordered));
  assert.notEqual(staticAssetVersion(first), staticAssetVersion(changed));
});


test('files outside the versioned public directories do not invalidate them', () => {
  const root = fixture({
    'images/table.webp': 'same-image',
    'sounds/wheel.mp3': 'same-audio',
  });
  const before = staticAssetVersion(root);
  writeFileSync(join(root, 'robots.txt'), 'unrelated');

  assert.equal(staticAssetVersion(root), before);
});
