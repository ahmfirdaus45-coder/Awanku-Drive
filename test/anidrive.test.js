import { test } from 'node:test';
import assert from 'node:assert/strict';
import handler, { allowedOrigin, config } from '../api/anidrive.js';

test('hanya domain AniDrive yang diizinkan', () => {
  assert.ok(allowedOrigin('https://layarku-ani-drive.vercel.app'));
  assert.ok(allowedOrigin('https://layarku-7tdqmj9bj-ani-drive.vercel.app'));
  assert.ok(!allowedOrigin('https://layarku-mocha.vercel.app'), 'domain lama sudah dilepas');
  assert.ok(!allowedOrigin('https://layarku-ani-drive.vercel.app.evil.com'));
  assert.ok(!allowedOrigin('https://xlayarku-ani-drive.vercel.app'));
  assert.ok(!allowedOrigin('https://evil-ani-drive.vercel.app'));
  assert.ok(!allowedOrigin('http://layarku-ani-drive.vercel.app'));
  assert.ok(!allowedOrigin(''));
});

test('konfigurasi hanya kalau api_id & api_hash lengkap', () => {
  assert.deepEqual(config({ VITE_TG_API_ID: '123', VITE_TG_API_HASH: 'a'.repeat(32) }), { apiId: 123, apiHash: 'a'.repeat(32) });
  assert.equal(config({ VITE_TG_API_ID: '123' }), null);
  assert.equal(config({}), null);
});

function run(origin) {
  const out = { headers: {} };
  const res = {
    setHeader: (k, v) => { out.headers[k.toLowerCase()] = v; },
    status(c) { out.code = c; return this; },
    json(b) { out.body = b; return this; },
    end() { return this; },
  };
  handler({ method: 'GET', headers: { origin } }, res);
  return out;
}

test('origin lain ditolak tanpa header CORS', () => {
  const r = run('https://contoh.com');
  assert.equal(r.code, 403);
  assert.equal(r.headers['access-control-allow-origin'], undefined);
});

test('origin AniDrive dapat header CORS', () => {
  const r = run('https://layarku-ani-drive.vercel.app');
  assert.equal(r.headers['access-control-allow-origin'], 'https://layarku-ani-drive.vercel.app');
  assert.ok(r.code === 200 || r.code === 503);
});
