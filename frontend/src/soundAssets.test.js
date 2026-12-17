import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { basename } from 'node:path';
import { fileURLToPath } from 'node:url';

import { BUILTIN_SOUND_SOURCES } from './soundAssets.js';


const ORIGINAL_SOURCES = {
  volchok: '/sounds/volchok.ogg',
  gong1: '/sounds/gong1.ogg',
  gong2: '/sounds/gong2.ogg',
  gong3: '/sounds/gong3.ogg',
  sig1: '/sounds/sig1.mp3',
  sig2: '/sounds/sig2.mp3',
  sig3: '/sounds/sig3.mp3',
  intro: '/sounds/meeting.ogg',
  yes1: '/sounds/yes1.ogg',
  yes2: '/sounds/yes2.ogg',
  no1: '/sounds/no1.ogg',
  no2: '/sounds/no2.ogg',
  sector13: '/sounds/sector13.ogg',
  final: '/sounds/final.ogg',
  blackbox: '/sounds/yashik.ogg',
  tea: '/sounds/tea.ogg',
};

const EXPECTED_SOURCES = {
  ...ORIGINAL_SOURCES,
  applause1: '/sounds/applause-01.ogg',
  applause2: '/sounds/applause-02.ogg',
  applause4: '/sounds/applause-04.ogg',
};

const PUBLIC_SOUND_DIRECTORY = fileURLToPath(new URL('../public/sounds/', import.meta.url));
const ORIGINAL_SOUND_DIRECTORY = fileURLToPath(
  new URL('../../assets/audio-originals/', import.meta.url),
);


test('built-in sounds use the reviewed codec choice', () => {
  assert.deepEqual(BUILTIN_SOUND_SOURCES, EXPECTED_SOURCES);
});


test('the public build contains only selected encodings', () => {
  const expectedFiles = Object.values(EXPECTED_SOURCES).map((path) => basename(path)).sort();
  const actualFiles = readdirSync(PUBLIC_SOUND_DIRECTORY).sort();
  const totalBytes = actualFiles.reduce(
    (sum, name) => sum + statSync(`${PUBLIC_SOUND_DIRECTORY}/${name}`).size,
    0,
  );

  assert.deepEqual(actualFiles, expectedFiles);
  assert.ok(totalBytes < 4_200_000, `selected sound assets grew to ${totalBytes} bytes`);

  for (const name of actualFiles) {
    const header = readFileSync(`${PUBLIC_SOUND_DIRECTORY}/${name}`).subarray(0, 64);
    if (name.endsWith('.ogg')) {
      assert.equal(header.subarray(0, 4).toString(), 'OggS', `${name} is not Ogg`);
      assert.ok(header.includes(Buffer.from('OpusHead')), `${name} is not Opus`);
    } else {
      assert.equal(header.subarray(0, 3).toString(), 'ID3', `${name} is not MP3`);
    }
  }
});


test('all pre-compression MP3 originals stay archived outside public assets', () => {
  const expectedOriginals = Object.keys(ORIGINAL_SOURCES)
    .map((name) => (name === 'intro' ? 'meeting' : name === 'blackbox' ? 'yashik' : name))
    .map((name) => `${name}.mp3`)
    .sort();

  const archivedFiles = readdirSync(ORIGINAL_SOUND_DIRECTORY)
    .filter((name) => name.endsWith('.mp3'))
    .sort();
  assert.deepEqual(archivedFiles, expectedOriginals);
});
