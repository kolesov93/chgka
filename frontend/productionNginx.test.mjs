import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';


const config = readFileSync(new URL('./production-nginx.conf', import.meta.url), 'utf8');


test('production nginx compresses only useful text responses', () => {
  assert.match(config, /\bgzip\s+on;/);
  assert.match(config, /\bgzip_proxied\s+any;/);
  assert.match(config, /\bgzip_vary\s+on;/);

  const types = config.match(/\bgzip_types\s+([\s\S]*?);/)?.[1] || '';
  assert.match(types, /application\/javascript/);
  assert.match(types, /application\/json/);
  assert.match(types, /text\/css/);
  assert.doesNotMatch(types, /image\/(?:jpeg|png|webp)/);
  assert.doesNotMatch(types, /audio\//);
  assert.doesNotMatch(types, /video\//);
});
