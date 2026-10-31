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


test('websocket proxy overwrites the login-limiter source from the host proxy header', () => {
  const socketLocation = config.match(/location \^~ \/chgka\/socket\.io\/ \{([\s\S]*?)\n        \}/)?.[1];
  assert.ok(socketLocation);
  assert.match(socketLocation, /proxy_set_header X-CHGKA-Client-IP \$http_x_real_ip;/);
  assert.doesNotMatch(socketLocation, /X-CHGKA-Client-IP \$http_x_chgka_client_ip/);

  const hostConfig = readFileSync(new URL('../deployment/nginx/chgka-location.conf', import.meta.url), 'utf8');
  const hostSocket = hostConfig.match(/location \^~ \/chgka\/socket\.io\/ \{([\s\S]*?)\n\}/)?.[1];
  assert.ok(hostSocket);
  assert.match(hostSocket, /proxy_set_header X-Real-IP \$remote_addr;/);
});
