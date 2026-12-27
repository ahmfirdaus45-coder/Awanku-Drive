import test from 'node:test';
import assert from 'node:assert/strict';
import { normPw, pwText, cookieValues, PW_LEN } from '../server/pwlink.js';
import { pwGate, pwTag, okTag } from '../server/pwgate.js';
import { encodePayload, decodePayload, sigEncode } from '../server/sharelink.js';
import { encodeSite, decodeSite } from '../server/site.js';

const KEY = 'kunci-rahasia-uji';

test('tag sandi sama di aplikasi (Web Crypto) dan server (node:crypto)', async () => {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(KEY), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(pwText(' Rahasia1 '))));
  assert.equal(sigEncode(mac).slice(0, PW_LEN), pwTag('Rahasia1', KEY));
  assert.equal(normPw('  e\u0301  '), '\u00e9');
});

test('tag sandi ikut isi link dan isi alamat situs', () => {
  const p = pwTag('abcd', KEY);
  assert.equal(decodePayload(encodePayload({ c: '-1001234567890', m: 5, n: 'a.txt', s: 1, p })).p, p);
  assert.equal(decodePayload(encodePayload({ c: '-1001234567890', m: 5, n: 'a.txt', s: 1 })).p, undefined);
  assert.equal(decodeSite(encodeSite({ c: '-1001234567890', m: 9, p })).p, p);
});

test('cookie dengan nama sama di beberapa jalur terbaca semua', () => {
  assert.deepEqual(cookieValues('a=1; awkpw=X; b=2; awkpw=Y'), ['X', 'Y']);
});

function fakeRes() {
  const r = { statusCode: 200, headers: {}, body: '' };
  r.setHeader = (k, v) => { r.headers[k.toLowerCase()] = v; };
  r.status = (c) => { r.statusCode = c; return r; };
  r.end = () => r;
  return r;
}

test('gerbang sandi: formulir, salah, benar lalu cookie', async () => {
  const payload = encodeSite({ c: '-1001234567890', m: 9, p: pwTag('kuncibuka', KEY) });
  const tag = decodeSite(payload).p;
  const o = (res) => ({ payload, tag, key: KEY, back: '/w/x/', path: '/w/x', page: (c, t, b) => { res.statusCode = c; res.body = b; } });
  // Tanpa sandi: tidak ada gerbang
  assert.equal(await pwGate({ headers: {} }, fakeRes(), { ...o(fakeRes()), tag: undefined }), true);
  // Belum masuk: formulir, tidak disimpan CDN
  let res = fakeRes();
  assert.equal(await pwGate({ method: 'GET', headers: {} }, res, o(res)), false);
  assert.equal(res.statusCode, 401);
  assert.match(res.body, /type="password"/);
  assert.equal(res.headers['cdn-cache-control'], 'no-store');
  // Salah
  res = fakeRes();
  assert.equal(await pwGate({ method: 'POST', headers: {}, body: { pw: 'salah123' } }, res, o(res)), false);
  assert.equal(res.statusCode, 401);
  assert.match(res.body, /salah/);
  // Benar: cookie terikat isi link, lalu dialihkan ke halaman yang sama
  res = fakeRes();
  assert.equal(await pwGate({ method: 'POST', headers: {}, body: 'pw=kuncibuka' }, res, o(res)), false);
  assert.equal(res.statusCode, 303);
  assert.equal(res.headers.location, '/w/x/');
  assert.match(res.headers['set-cookie'], new RegExp(`^awkpw=${okTag(payload, KEY)}; Path=/w/x;`));
  // Dengan cookie: lanjut
  res = fakeRes();
  assert.equal(await pwGate({ method: 'GET', headers: { cookie: `awkpw=${okTag(payload, KEY)}` } }, res, o(res)), true);
  // Cookie link lain tidak berlaku
  const other = encodeSite({ c: '-1001234567890', m: 10, p: tag });
  res = fakeRes();
  assert.equal(await pwGate({ method: 'GET', headers: { cookie: `awkpw=${okTag(other, KEY)}` } }, res, o(res)), false);
});
