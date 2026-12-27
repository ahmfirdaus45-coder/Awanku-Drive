import { test } from 'node:test';
import assert from 'node:assert/strict';
import { encodePayload, decodePayload, splitToken, botChatId, dispo, sigText, sigEncode } from '../server/sharelink.js';
import { signPayload, checkToken, fmtSize } from '../api/share.js';

const KEY = 'awk_test-key_123';
const info = { c: botChatId('1234567890'), m: 42, n: 'Foto liburan ✨.jpg', s: 1234567, t: 'image/jpeg' };

async function webSign(payload, key) {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return sigEncode(new Uint8Array(await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(sigText(payload)))));
}

test('payload bolak-balik dengan nama UTF-8', () => {
  const p = encodePayload(info);
  assert.match(p, /^[\w-]+$/);
  assert.deepEqual(decodePayload(p), info);
});

test('id channel Bot API', () => {
  assert.equal(botChatId('1234567890'), '-1001234567890');
  assert.equal(botChatId('-1001234567890'), '-1001234567890');
});

test('tanda tangan aplikasi (Web Crypto) sama dengan server (node:crypto)', async () => {
  const p = encodePayload(info);
  assert.equal(await webSign(p, KEY), signPayload(p, KEY));
});

test('link sah diterima, link diubah atau kunci lain ditolak', async () => {
  const p = encodePayload(info);
  const tok = `${p}.${await webSign(p, KEY)}`;
  assert.deepEqual(checkToken(tok, KEY), info);
  assert.equal(checkToken(tok, 'kunci-lain'), null);
  const other = encodePayload({ ...info, m: 43 });
  assert.equal(checkToken(`${other}.${tok.split('.')[1]}`, KEY), null);
  assert.equal(checkToken(`${p}.AAAAAAAAAAAAAAAAAAAAAAAAAAA`, KEY), null);
  assert.equal(checkToken('', KEY), null);
  assert.equal(checkToken(tok, ''), null);
  assert.equal(splitToken('bukan link'), null);
});

test('payload rusak ditolak', () => {
  const bad = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  assert.equal(decodePayload(bad({ c: '12345', m: 1 })), null);
  assert.equal(decodePayload(bad({ c: '-1001234567', m: 0 })), null);
  assert.equal(decodePayload('!!!'), null);
});

test('nama file di header unduhan aman', () => {
  const d = dispo('a"b\r\nc ✨.jpg');
  assert.ok(!/[\r\n]/.test(d));
  assert.match(d, /^attachment; filename="a_b__c _\.jpg"; filename\*=UTF-8''/);
  assert.match(dispo('x.mp4', true), /^inline;/);
});

test('ukuran file', () => {
  assert.equal(fmtSize(1234567), '1,2 MB');
  assert.equal(fmtSize(500), '500 B');
  assert.equal(fmtSize(1048500), '1,0 MB');
  assert.equal(fmtSize(10485000), '10 MB');
  assert.equal(fmtSize(1024 * 1024 * 1024 - 5), '1,0 GB');
});

test('nama dengan tanda kutip tetap utuh di versi UTF-8', () => {
  const d = dispo('Lagu "Baru" (1).mp3');
  assert.match(d, /filename="Lagu _Baru_ \(1\)\.mp3"/);
  assert.match(d, /filename\*=UTF-8''Lagu%20%22Baru%22%20%281%29\.mp3$/);
});

test('link bot: hanya jenis tanpa skrip yang ditampilkan langsung', async () => {
  const { safeInline } = await import('../api/share.js');
  for (const t of ['image/jpeg', 'image/png', 'video/mp4', 'audio/mpeg', 'application/pdf', 'video/webm; codecs=vp9']) assert.equal(safeInline(t), true, t);
  for (const t of ['text/html', 'image/svg+xml', 'application/xhtml+xml', 'text/xml', '', 'application/javascript']) assert.equal(safeInline(t), false, t);
});

test('putar video lewat link: seek berikutnya tidak meneruskan pesan lagi', async () => {
  const { default: handler } = await import('../api/share.js');
  const env = { ...process.env };
  const realFetch = globalThis.fetch;
  process.env.AWK_TRANSFER_KEY = KEY;
  process.env.AWK_SHARE_BOT_TOKEN = '123:abc';
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    calls.push(url);
    const json = (b) => ({ ok: true, status: 200, json: async () => b });
    if (url.endsWith('/forwardMessage')) return json({ ok: true, result: { message_id: 99, video: { file_id: 'F', file_size: 5000, mime_type: 'video/mp4' } } });
    if (url.endsWith('/deleteMessage')) return json({ ok: true });
    if (url.endsWith('/getFile')) return json({ ok: true, result: { file_path: 'videos/a.mp4' } });
    if (url.includes('/file/bot')) return { ok: true, status: 206, body: null, headers: new Headers({ 'content-range': `bytes ${init.headers.Range.slice(6)}/5000` }) };
    return json({ ok: false });
  };
  try {
    const v = { c: botChatId('1234567890'), m: 7, n: 'ep.mp4', s: 5000, t: 'video/mp4' };
    const p = encodePayload(v);
    const t = `${p}.${signPayload(p, KEY)}`;
    for (const range of ['bytes=0-', 'bytes=4000-']) {
      const r = { code: 0, h: {}, setHeader(k, x) { this.h[k] = x; }, status(c) { this.code = c; return this; }, send() { return this; }, end() { return this; }, destroy() {} };
      await handler({ method: 'HEAD', query: { t, dl: 'lihat' }, headers: { range } }, r);
      assert.equal(r.statusCode, 206, `kode ${r.code} ${calls.join(" ")}`);
    }
    assert.equal(calls.filter((u) => u.endsWith('/forwardMessage')).length, 1);
    assert.equal(calls.filter((u) => u.includes('/file/bot')).length, 2);
  } finally {
    globalThis.fetch = realFetch;
    process.env = env;
  }
});

test('masa berlaku link ikut ditandatangani dan diperiksa', async () => {
  const { expired, expiryAt } = await import('../server/sharelink.js');
  const x = expiryAt('7d', 1000);
  assert.equal(x, 1000 + 7 * 864e5);
  assert.equal(expiryAt('', 1000), 0);
  const p = encodePayload({ ...info, x });
  const got = decodePayload(p);
  assert.equal(got.x, x);
  assert.equal(expired(got, x - 1), false);
  assert.equal(expired(got, x + 1), true);
  assert.equal(expired(decodePayload(encodePayload(info))), false);
  // Mengubah masa berlaku membatalkan tanda tangan
  const tok = `${p}.${signPayload(p, KEY)}`;
  assert.deepEqual(checkToken(tok, KEY), got);
  assert.equal(checkToken(`${encodePayload({ ...info, x: x * 2 })}.${tok.split('.')[1]}`, KEY), null);
});

test('link kedaluwarsa lebih dari sehari baru dibersihkan', async () => {
  const { longExpired } = await import('../server/sharelink.js');
  const x = 10 * 864e5;
  assert.equal(longExpired({ x }, x + 1000), false);
  assert.equal(longExpired({ x }, x + 864e5 + 1), true);
  assert.equal(longExpired({}, x * 9), false);
  assert.equal(longExpired({ x: 0 }, x * 9), false);
});
