import { currentAppPath } from './appPaths.js';

export const TABLE_CANDIDATE_WIDTHS = Object.freeze([800, 1200, 1600, 2000]);

export const TABLE_IMAGE_SIZES = Object.freeze({
  default: 'min(800px, calc(100vw - 2rem))',
  fitViewport: 'min(800px, calc(100vw - 2rem), calc(100dvh - 7rem))',
});

function candidatePath(stem, width) {
  const suffix = width === 2000 ? '' : `-${width}`;
  return currentAppPath(`images/${stem}${suffix}.webp`);
}

function imageSet(stem) {
  const candidates = TABLE_CANDIDATE_WIDTHS.map((width) => ({
    width,
    src: candidatePath(stem, width),
  }));

  return Object.freeze({
    src: candidates.at(-1).src,
    srcSet: candidates.map(({ src, width }) => `${src} ${width}w`).join(', '),
    candidates: Object.freeze(candidates),
  });
}

export const TABLE_IMAGES = Object.freeze({
  table: imageSet('table'),
  tableNo13: imageSet('table_all_arrows'),
});
