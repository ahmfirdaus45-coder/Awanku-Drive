import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Writable } from 'node:stream';
import { encodePayload } from '../server/sharelink.js';
import handler, { signPayload, isBusy } from '../api/share.js';

const token = (m) => { const p = encodePayload({ c: '-1001234567', m, n: 'a.mp4', s: 100, t: 'video/mp4' }); return `${p}.${signPayload(p, 'kunci')}`; };
async function open(m) {
  const res = new Writable({ write(c, e, cb) { cb(); } });
  res.h = {};
  res.setHeader = (k, v) => { res.h[k] = v; };
  res.status = (c) => { res.statusCode = c; return res; };
  res.send = (b) => { res.body = b; return res; };
  await handler({ query: { t: token(m), dl: 'lihat' }, headers: { range: 'bytes=0-1' }, method: 'GET' }, res);
  return res;
}
/** Jalankan dengan Bot API tiruan. forward: jawaban forwardMessage. */
async function withBot(forward, fn) {
  const old = globalThis.fetch;
  const env = { b: process.env.AWK_SHARE_BOT_TOKEN, k: process.env.AWK_TRANSFER_KEY };
  process.env.AWK_SHARE_BOT_TOKEN = '1:x';
  process.env.AWK_TRANSFER_KEY = 'kunci';
  const n = { forward: 0 };
  globalThis.fetch = async (u) => {
    const json = (o) => new Response(JSON.stringify(o));
    if (/forwardMessage/.test(u)) { n.forward++; await new Promise((r) => setTimeout(r, 10)); return json(forward); }
    if (/getFile/.test(u)) return json({ ok: true, result: { file_path: 'p' } });
    if (/\/file\//.test(u)) return new Response('ab', { status: 206 });
    return json({ ok: true });
  };
  try { return await fn(n); } finally {
    globalThis.fetch = old;
    for (const [k, v] of [['AWK_SHARE_BOT_TOKEN', env.b], ['AWK_TRANSFER_KEY', env.k]]) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
}

test('Telegram sibuk: halaman "sedang sibuk", bukan "link tidak berlaku"', () => withBot({ ok: false, error_code: 429, description: 'Too Many Requests: retry after 12' }, async () => {
  const r = await open(1);
  assert.equal(r.statusCode, 503);
  assert.equal(r.h['Retry-After'], '15');
  assert.doesNotMatch(r.body, /tidak berlaku/);
}));

test('pesan memang sudah dihapus: link tidak berlaku', () => withBot({ ok: false, error_code: 400, description: 'Bad Request: message to forward not found' }, async () => {
  const r = await open(2);
  assert.equal(r.statusCode, 404);
  assert.match(r.body, /tidak berlaku/);
}));

test('permintaan bersamaan ke file yang sama hanya sekali meneruskan pesan', () => withBot({ ok: true, result: { message_id: 9, document: { file_id: 'f', file_size: 100 } } }, async (n) => {
  const all = await Promise.all(Array.from({ length: 6 }, () => open(3)));
  assert.ok(all.every((r) => r.statusCode === 206));
  assert.equal(n.forward, 1);
}));

test('isBusy membedakan gangguan sementara dan penolakan', () => {
  assert.equal(isBusy({ ok: true }), false);
  assert.equal(isBusy({ ok: false, description: 'HTTP 502' }), true);
  assert.equal(isBusy({ ok: false, error_code: 403, description: 'Forbidden' }), false);
});

async function page(m) {
  const res = new Writable({ write(c, e, cb) { cb(); } });
  res.h = {};
  res.setHeader = (k, v) => { res.h[k] = v; };
  res.status = (c) => { res.statusCode = c; return res; };
  res.send = (b) => { res.body = b; return res; };
  await handler({ query: { t: token(m) }, headers: {}, method: 'GET' }, res);
  return res;
}

test('halaman link yang sudah berhenti dibagikan: langsung tidak berlaku', () => withBot({ ok: false, error_code: 400, description: 'Bad Request: message to forward not found' }, async () => {
  const r = await page(11);
  assert.equal(r.statusCode, 404);
  assert.match(r.body, /tidak berlaku/);
}));

test('halaman link saat Telegram sibuk tetap tampil dengan tombol Unduh', () => withBot({ ok: false, error_code: 429, description: 'Too Many Requests: retry after 5' }, async () => {
  const r = await page(12);
  assert.equal(r.statusCode, 200);
  assert.match(r.body, /Unduh/);
}));

test('halaman link: jenis file, pratinjau link (og), dan tombol Lihat untuk PDF', () => withBot({ ok: true, result: { message_id: 9, document: { file_id: 'f', file_size: 100 } } }, async () => {
  const p = encodePayload({ c: '-1001234567', m: 21, n: 'Laporan.pdf', s: 2048, t: 'application/pdf' });
  const res = new Writable({ write(c, e, cb) { cb(); } });
  res.h = {};
  res.setHeader = (k, v) => { res.h[k] = v; };
  res.status = (c) => { res.statusCode = c; return res; };
  res.send = (b) => { res.body = b; return res; };
  await handler({ query: { t: `${p}.${signPayload(p, 'kunci')}` }, headers: { host: 'awanku.example' }, method: 'GET' }, res);
  assert.equal(res.statusCode, 200);
  assert.match(res.body, /og:title" content="Laporan\.pdf"/);
  assert.match(res.body, /class="k">PDF</);
  assert.match(res.body, /Lihat di browser/);
}));
