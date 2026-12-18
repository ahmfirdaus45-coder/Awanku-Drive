import test from 'node:test';
import assert from 'node:assert/strict';
import { newJob, jobText, parseJob, jobView } from '../src/jobs.js';
import nacl from 'tweetnacl';
import blake from 'blakejs';
import handler, { sameKey, runInfo, fatalFrom } from '../api/transfer.js';

// Buka sealed box seperti crypto_box_seal_open libsodium (dicek cocok dengan libsodium asli)
function openSealed(b64, kp) {
  const c = Buffer.from(b64, 'base64');
  const epk = c.subarray(0, 32);
  const nonce = blake.blake2b(Buffer.concat([epk, Buffer.from(kp.publicKey)]), null, 24);
  return Buffer.from(nacl.box.open(c.subarray(32), nonce, epk, kp.secretKey)).toString();
}

test('catatan pemindahan baru bisa dibaca lagi dan ringkasannya benar', () => {
  const j = newJob({ links: ['https://drive.google.com/drive/folders/abcdefghijk'], name: 'Anime', parent: 'f1', where: 'Video' });
  assert.equal(j.st, 'antre');
  assert.equal(j.name, 'Anime');
  const back = parseJob(jobText(j));
  assert.equal(back.jid, j.jid);
  assert.equal(back.p, 'f1');
  assert.equal(jobView(back).line, 'Menunggu giliran di server');
  const run = { ...back, st: 'jalan', ft: 10, fd: 4, bt: 1000, bd: 250, upd: Date.now(), cur: { n: 'ep1.mkv', ph: 'unggah', v: 5e6 } };
  const v = jobView(run);
  assert.equal(v.pct, 0.25);
  assert.equal(v.files, '4/10 file diproses');
  assert.equal(v.line, 'Mengunggah ep1.mkv');
  assert.equal(v.speed, 5e6);
  assert.equal(jobView({ ...run, upd: Date.now() - 20 * 60 * 1000 }).stale, true);
  assert.equal(jobView({ ...run, st: 'selesai', nf: 2 }).line, 'Selesai, 2 gagal');
});

test('teks catatan selalu di bawah batas pesan Telegram', () => {
  const j = newJob({ links: Array.from({ length: 20 }, (_, i) => `https://example.com/${'x'.repeat(150)}/${i}`), name: 'n' });
  j.er = Array.from({ length: 15 }, (_, i) => ({ n: 'f'.repeat(80) + i, e: 'e'.repeat(120) }));
  assert.ok(jobText(j).length <= 4000);
  assert.ok(parseJob(jobText(j)));
});

test('helper endpoint', () => {
  assert.equal(sameKey('a', 'a'), true);
  assert.equal(sameKey('a', 'b'), false);
  assert.equal(sameKey('', ''), false);
  assert.equal(runInfo({ id: 1, status: 'queued' }).st, 'antre');
  assert.equal(runInfo({ id: 1, status: 'in_progress' }).st, 'jalan');
  assert.equal(runInfo({ id: 1, status: 'completed', conclusion: 'success' }).st, 'selesai');
  assert.equal(runInfo({ id: 1, status: 'completed', conclusion: 'failure' }).st, 'gagal');
  assert.equal(fatalFrom('x\n2024 AWK_FATAL Login server dicabut\nend'), 'Login server dicabut');
  assert.equal(fatalFrom('tidak ada'), '');
});

function res() {
  const r = { code: 0, body: null, h: {} };
  r.setHeader = (k, v) => { r.h[k] = v; };
  r.status = (c) => { r.code = c; return r; };
  r.json = (b) => { r.body = b; return r; };
  r.end = () => r;
  return r;
}

test('endpoint menolak tanpa kunci, memicu workflow, dan menyimpan secret terenkripsi', async () => {
  const env = { ...process.env };
  const realFetch = globalThis.fetch;
  const calls = [];
  try {
    delete process.env.AWK_TRANSFER_KEY;
    let r = res();
    await handler({ method: 'GET', headers: {} }, r);
    assert.equal(r.code, 503);

    process.env.AWK_TRANSFER_KEY = 'awk_rahasia_123456789012345';
    process.env.AWK_GITHUB_TOKEN = 'tok';
    r = res();
    await handler({ method: 'GET', headers: { 'x-awk-key': 'salah' } }, r);
    assert.equal(r.code, 401);

    const kp = nacl.box.keyPair();
    globalThis.fetch = async (url, init = {}) => {
      calls.push({ url, init });
      const json = (b, status = 200) => ({ ok: status < 300, status, json: async () => b, text: async () => '' });
      if (url.endsWith('/runs?per_page=15')) return json({ workflow_runs: [{ id: 9, status: 'completed', conclusion: 'success' }] });
      if (url.endsWith('/dispatches')) return json({}, 204);
      if (url.endsWith('/secrets/public-key')) return json({ key: Buffer.from(kp.publicKey).toString('base64'), key_id: 'k1' });
      if (url.includes('/secrets/AWK_TG_SESSION')) return json({}, 201);
      return json({}, 404);
    };
    const H = { 'x-awk-key': 'awk_rahasia_123456789012345' };
    r = res();
    await handler({ method: 'POST', headers: H, body: { act: 'kick', note: '42', channel: 'x' } }, r);
    assert.equal(r.code, 202);
    const d = JSON.parse(calls.find((c) => c.url.endsWith('/dispatches')).init.body);
    assert.deepEqual(d.inputs, { channel: '', note: '42', lanjut: '0' });
    assert.equal(calls.find((c) => c.url.endsWith('/dispatches')).init.headers.Authorization, 'Bearer tok');

    // Dijalankan otomatis dari aplikasi: tidak antre di belakang run yang sedang jalan
    const before = calls.length;
    const fetch0 = globalThis.fetch;
    globalThis.fetch = async (url, init) => (url.endsWith('/runs?per_page=15')
      ? { ok: true, status: 200, json: async () => ({ workflow_runs: [{ id: 10, status: 'in_progress' }] }) }
      : fetch0(url, init));
    r = res();
    await handler({ method: 'POST', headers: H, body: { act: 'kick', ifIdle: true } }, r);
    assert.equal(r.code, 200);
    assert.equal(r.body.busy, true);
    assert.ok(!calls.slice(before).some((c) => c.url.endsWith('/dispatches')));
    globalThis.fetch = fetch0;

    const session = '1' + 'A'.repeat(300);
    r = res();
    await handler({ method: 'POST', headers: H, body: { act: 'setup', session } }, r);
    assert.equal(r.code, 200);
    const put = JSON.parse(calls.find((c) => c.url.includes('/secrets/AWK_TG_SESSION')).init.body);
    assert.equal(put.key_id, 'k1');
    assert.ok(!JSON.stringify(put).includes(session));
    assert.equal(openSealed(put.encrypted_value, kp), session);

    r = res();
    await handler({ method: 'POST', headers: H, body: { act: 'setup', session: 'bukan sesi' } }, r);
    assert.equal(r.code, 400);
  } finally {
    globalThis.fetch = realFetch;
    process.env = env;
  }
});

test('sisa waktu dari kecepatan beberapa menit terakhir, bukan rata-rata sejak mulai', () => {
  const now = Date.now();
  const GB = 1024 ** 3;
  // Mulai 49 menit lalu tapi lama macet: rata-rata sejak mulai kecil sekali
  const j = { k: 'j', jid: 'x', st: 'jalan', t0: now - 49 * 60e3, upd: now, ft: 419, fd: 4, bt: 252 * GB, bd: 19 * 1024 ** 2, v: 3.1 * 1024 ** 2, cur: { n: 'ep1.mkv', ph: 'unggah', b: 0, s: 1.38 * GB, v: 3e6 } };
  const v = jobView(j, now);
  const jam = v.eta / 3600;
  assert.ok(jam > 20 && jam < 25, `sisa ${jam} jam`);
  assert.equal(v.speed, j.v);
  // Belum ada kecepatan terukur: sisa waktu disembunyikan, bukan ditebak
  assert.equal(jobView({ ...j, v: undefined }, now).eta, 0);
  // Menunggu batas unduhan: tidak dianggap macet, tanpa sisa waktu
  const w = jobView({ ...j, upd: now - 3 * 3600e3, ra: now + 3600e3, cur: { n: '2 file menunggu batas unduhan Google pulih', ph: 'tunggu' } }, now);
  assert.equal(w.stale, false);
  assert.equal(w.eta, 0);
  assert.match(w.line, /menunggu batas unduhan/);
});

test('di antara kabar server, byte file yang diunggah bergerak sesuai kecepatan terakhir', () => {
  const now = Date.now();
  const j = { k: 'j', jid: 'y', st: 'jalan', upd: now - 5000, ft: 2, fd: 0, bt: 100e6, bd: 0, v: 2e6, cur: { n: 'a', ph: 'unggah', b: 10e6, s: 50e6 } };
  const v = jobView(j, now);
  assert.equal(v.cur.b, 20e6);
  assert.equal(v.pct, 0.2);
  // Tidak melewati ukuran file, dan berhenti menebak kalau server lama diam
  assert.equal(jobView({ ...j, upd: now - 60000 }, now).cur.b, 50e6);
  assert.equal(jobView({ ...j, upd: now - 120000 }, now).cur.b, 10e6);
});
