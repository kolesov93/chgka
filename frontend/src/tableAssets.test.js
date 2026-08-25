import assert from 'node:assert/strict';
import test from 'node:test';

import {
  TABLE_CANDIDATE_WIDTHS,
  TABLE_IMAGES,
  TABLE_IMAGE_SIZES,
} from './tableAssets.js';

test('table image sets contain every responsive width and retain 2000px fallback', () => {
  assert.deepEqual(TABLE_CANDIDATE_WIDTHS, [800, 1200, 1600, 2000]);

  for (const [name, image] of Object.entries(TABLE_IMAGES)) {
    assert.equal(image.candidates.length, TABLE_CANDIDATE_WIDTHS.length, name);
    assert.deepEqual(
      image.candidates.map(({ width }) => width),
      TABLE_CANDIDATE_WIDTHS,
      name,
    );
    assert.equal(image.src, image.candidates.at(-1).src, name);
    assert.match(image.src, /\.webp$/, name);
    for (const { width, src } of image.candidates) {
      const expectedSuffix = width === 2000 ? '.webp' : `-${width}.webp`;
      assert.ok(src.endsWith(expectedSuffix), `${name}: ${width}w path`);
      assert.ok(image.srcSet.includes(`${src} ${width}w`), `${name}: ${width}w srcset`);
    }
  }
});

test('table slot hints cap desktop width and account for player viewport height', () => {
  assert.equal(TABLE_IMAGE_SIZES.default, 'min(800px, calc(100vw - 2rem))');
  assert.equal(
    TABLE_IMAGE_SIZES.fitViewport,
    'min(800px, calc(100vw - 2rem), calc(100dvh - 7rem))',
  );
});
