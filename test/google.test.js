import test from 'node:test';
import assert from 'node:assert/strict';
import { signState, checkState, authUrl, SCOPE } from '../api/_google.js';
import { googleAuth } from '../server/gauth.js';
import { gList, gAccess } from '../server/sources.js';

test('state login Google: ditandatangani kunci pemindahan dan kedaluwarsa', () => {
  const now = 1_800_000_000_000;
  const s = signState('awk_kunci', now);
  assert.ok(checkState(s, 'awk_kunci', now + 60_000));
  assert.ok(!checkState(s, 'awk_lain', now));
  assert.ok(!checkState(s, 'awk_kunci', now + 16 * 60_000));
  assert.ok(!checkState(s.replace(/.$/, (c) => (c === 'A' ? 'B' : 'A')), 'awk_kunci', now));
  assert.ok(!checkState('', 'awk_kunci', now));
  process.env.GOOGLE_CLIENT_ID = 'cid.apps.googleusercontent.com';
  const u = new URL(authUrl(s));
  assert.equal(u.searchParams.get('scope'), SCOPE);
  assert.equal(u.searchParams.get('access_type'), 'offline');
  assert.equal(u.searchParams.get('state'), s);
});

function fakeToken(seq) {
  const calls = [];
  const f = async (url, init) => {
    calls.push(String(init.body));
    const r = seq.shift();
    return { ok: r.ok !== false, status: r.ok === false ? 400 : 200, json: async () => r.body };
  };
  return { f, calls };
}

test('token Google: disimpan sampai hampir habis, lalu diperbarui', async () => {
  let t = 0;
  const { f, calls } = fakeToken([{ body: { access_token: 'A1', expires_in: 3600 } }, { body: { access_token: 'A2', expires_in: 3600 } }]);
  const get = googleAuth(JSON.stringify({ c: 'c', s: 's', r: 'r' }), { fetch: f, log: () => {}, mask: false, now: () => t });
  assert.equal(await get(), 'A1');
  assert.equal(await get(), 'A1');
  t = 3400 * 1000;
  assert.equal(await get(), 'A2');
  assert.equal(calls.length, 2);
  assert.match(calls[0], /grant_type=refresh_token/);
});

test('token Google: login dicabut -> null, server pakai cara lama', async () => {
  const logs = [];
  const { f } = fakeToken([{ ok: false, body: { error: 'invalid_grant' } }]);
  const get = googleAuth(JSON.stringify({ c: 'c', s: 's', r: 'r' }), { fetch: f, log: (m) => logs.push(m), mask: false });
  assert.equal(await get(), null);
  assert.equal(await get(), null);
  assert.ok(get.dead());
  assert.equal(logs.length, 1);
  assert.equal(googleAuth(''), null);
  assert.equal(googleAuth('{"c":"x"}'), null);
});

test('Drive API: login Google didahulukan, 401 memperbarui token', async () => {
  let n = 0;
  const auth = async () => `T${n}`;
  auth.fresh = async () => { n++; return `T${n}`; };
  const seen = [];
  const f = async (url, init) => {
    seen.push({ url, h: init.headers.Authorization });
    if (init.headers.Authorization === 'Bearer T0') return { ok: false, status: 401, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => ({ files: [{ id: 'a', name: 'Episode 1.mkv', mimeType: 'video/x-matroska', size: '5' }] }) };
  };
  const out = await gList('F', { key: 'AIzaKunci', auth }, { f });
  assert.deepEqual(out.map((x) => x.name), ['Episode 1.mkv']);
  assert.equal(seen.length, 2);
  assert.equal(seen[1].h, 'Bearer T1');
  assert.ok(!seen[1].url.includes('key='), 'kunci API tidak dikirim saat pakai login');
  assert.equal((await gAccess({ key: 'K' })).qs, '&key=K');
  assert.equal(await gAccess({}), null);
  assert.equal(await gAccess({ key: 'K', auth: async () => null }).then((a) => a.qs), '&key=K');
});
