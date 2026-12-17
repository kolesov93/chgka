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


test('demo-only host policy proxies only the demo and built-in asset paths', () => {
  const demoConfig = readFileSync(new URL('../deployment/nginx/chgka-demo-only-location.conf', import.meta.url), 'utf8');
  const locations = [...demoConfig.matchAll(/^location (.+) \{([\s\S]*?)^\}/gm)];
  const proxied = locations.filter(([, , body]) => /proxy_pass/.test(body));
  assert.deepEqual(proxied.map(([, route]) => route), [
    '= /chgka/demo', '^~ /chgka/assets/', '^~ /chgka/images/', '^~ /chgka/sounds/',
  ]);
  for (const [, , body] of proxied) {
    assert.match(body, /proxy_pass http:\/\/127\.0\.0\.1:18080;/);
    assert.match(body, /limit_except GET \{ deny all; \}/);
    assert.doesNotMatch(body, /proxy_set_header (?:Upgrade|Connection)/);
  }
  const denied = locations.find(([, route]) => route === '^~ /chgka/');
  assert.ok(denied);
  assert.match(denied[2], /return 404;/);
  assert.match(denied[2], /Cache-Control "no-store" always;/);
});


test('demo-only redirects are temporary and cannot leave a cached public-mode switch', () => {
  const demoConfig = readFileSync(new URL('../deployment/nginx/chgka-demo-only-location.conf', import.meta.url), 'utf8');
  for (const path of ['/chgka', '/chgka/', '/chgka/demo/']) {
    const start = demoConfig.indexOf(`location = ${path} {`);
    assert.notEqual(start, -1, path);
    const body = demoConfig.slice(start, demoConfig.indexOf('\n}', start));
    assert.match(body, /return 302 \/chgka\/demo;/);
    assert.match(body, /Cache-Control "no-store" always;/);
  }
});
