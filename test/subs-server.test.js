import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { plan, translateAll, makeTranslator } from '../server/subs.js';
import { githubOk, GH_AUD } from '../api/translate.js';

const f = (id, n, p = 'A', extra = {}) => ({ id, n, p, s: 1000, t: false, broken: false, meta: {}, parts: [{ i: 0, size: 1000 }], ...extra });

test('rencana: lewati yang sudah punya subtitle Indonesia atau sudah dicek', () => {
  const files = [
    f('1', 'Ep 01.mkv'), f('2', 'Ep 01.id.ass'), // sudah ada Indonesia
    f('3', 'Ep 02.mkv'), // MKV tanpa subtitle terpisah -> subtitle bawaan
    f('4', 'Ep 03.mp4'), f('5', 'Ep 03.en.srt'), // subtitle terpisah Inggris
    f('6', 'Ep 04.mp4'), // MP4 tanpa subtitle terpisah -> subtitle tertanam
    f('11', 'Ep 08.avi'), // AVI: tidak ada yang bisa dilakukan
    f('7', 'Ep 05.mkv', 'A', { meta: { sb: 1, sv: 2 } }), // sudah dicek tanpa subtitle teks
    f('12', 'Ep 09.mkv', 'A', { meta: { sb: 1 } }), // dicek versi lama (trek Indonesia dulu dilewati): dicek sekali lagi
    f('13', 'Ep 10.mp4', 'A', { meta: { sb: 1 } }), // MP4 versi lama sudah mengeluarkan trek Indonesia: tidak dicek lagi
    f('8', 'Ep 06.mkv', 'A', { t: true }), // di sampah
    f('9', 'Ep 07.mkv', 'B'), f('10', 'Ep 07.srt', 'A'), // subtitle beda folder tidak dihitung
  ];
  const p = plan(files);
  assert.deepEqual(p.map((x) => [x.f.id, x.subs.length]), [['3', 0], ['4', 1], ['6', 0], ['12', 0], ['9', 0]]);
});

test('terjemahkan semua: subtitle terpisah diterjemahkan & diunggah, berhenti kalau penerjemah menolak', async () => {
  const srt = '1\n00:00:01,000 --> 00:00:02,000\nHello there\n\n2\n00:00:03,000 --> 00:00:04,000\nHow are you?\n\n3\n00:00:05,000 --> 00:00:06,000\nYou and me, it is the one we have.\n';
  const bytes = new TextEncoder().encode(srt);
  const doc = (size) => ({ id: 1, accessHash: 1, fileReference: Buffer.alloc(0), size, dcId: 2 });
  const files = new Map([
    ['v1', f('v1', 'Ep 01.mp4')],
    ['s1', f('s1', 'Ep 01.en.srt', 'A', { s: bytes.length, parts: [{ i: 0, msgId: 5, size: bytes.length }], doc: doc(bytes.length) })],
    ['v2', f('v2', 'Ep 02.mp4')],
    ['s2', f('s2', 'Ep 02.en.srt', 'A', { s: bytes.length, parts: [{ i: 0, msgId: 6, size: bytes.length }], doc: doc(bytes.length) })],
  ]);
  const uploads = [];
  const drive = {
    files,
    client: { iterDownload: async function* () { yield Buffer.from(bytes); } },
    setMeta: async () => {},
    uploadFile: async (file, o) => { uploads.push({ o, text: await (await import('node:fs/promises')).readFile(file, 'utf8') }); return {}; },
  };
  let calls = 0;
  const translate = async ({ lines }) => {
    if (++calls > 1) throw Object.assign(new Error('penerjemah menolak: ai_ditolak'), { stop: true });
    return { t: lines.map((l) => 'ID ' + l) };
  };
  const r = await translateAll(drive, { budget: 60000, translate, log: () => {}, gap: 0, work: '/tmp/awk-test-subs' });
  assert.equal(uploads.length, 1);
  assert.equal(uploads[0].o.name, 'Ep 01.id.srt');
  assert.equal(uploads[0].o.parent, 'A');
  assert.match(uploads[0].text, /ID Hello there/);
  assert.equal(r.done, 1);
  assert.equal(r.left, 1);
  assert.match(r.stopped, /ai_ditolak/);
});

test('penerjemah server: tanpa izin id-token langsung berhenti', async () => {
  const t = makeTranslator({ base: 'https://x', env: {} });
  await assert.rejects(t({ lines: ['a'] }), (e) => e.stop === true);
});

test('token OIDC GitHub: hanya repo ini, branch main, audience benar, belum kedaluwarsa', async () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'k1' };
  const enc = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const sign = (claims, kid = 'k1') => {
    const h = enc({ alg: 'RS256', kid }), p = enc(claims);
    return `${h}.${p}.${crypto.sign('RSA-SHA256', Buffer.from(`${h}.${p}`), privateKey).toString('base64url')}`;
  };
  const now = Date.now();
  const good = { iss: 'https://token.actions.githubusercontent.com', aud: GH_AUD, exp: Math.floor(now / 1000) + 300, repository: 'ahmfirdaus45-coder/Awanku-Drive', ref: 'refs/heads/main' };
  const ok = (c, kid) => githubOk(sign(c, kid), { keys: [jwk], now });
  assert.equal(await ok(good), true);
  assert.equal(await ok({ ...good, repository: 'orang-lain/awanku-drive' }), false);
  assert.equal(await ok({ ...good, ref: 'refs/heads/coba' }), false);
  assert.equal(await ok({ ...good, aud: 'lain' }), false);
  assert.equal(await ok({ ...good, exp: Math.floor(now / 1000) - 5 }), false);
  assert.equal(await ok(good, 'k2'), false);
  const t = sign(good).split('.');
  assert.equal(await githubOk(`${t[0]}.${enc({ ...good, ref: 'refs/heads/main', repository: 'x/y' })}.${t[2]}`, { keys: [jwk], now }), false); // isi diubah
  assert.equal(await githubOk('bukan.token', { keys: [jwk], now }), false);
});

import { makeGemini, rankModels } from '../api/_gemini.js';

test('Gemini: pilih Flash terbaru, tunggu saat jatah per menit, berhenti saat jatah harian habis', async () => {
  assert.deepEqual(rankModels(['gemini-2.5-flash', 'gemini-3.5-flash-lite', 'gemini-3.5-flash', 'gemini-3.5-pro', 'gemini-2.5-flash-image']), ['gemini-3.5-flash', 'gemini-2.5-flash', 'gemini-3.5-flash-lite']);
  const calls = [];
  let n = 0;
  const fetchFn = async (url, init) => {
    calls.push(url);
    if (url.includes('/models?')) return new Response(JSON.stringify({ models: [{ name: 'models/gemini-3.5-flash', supportedGenerationMethods: ['generateContent'] }, { name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent'] }] }));
    n++;
    if (n === 1) return new Response(JSON.stringify({ error: { message: 'Resource exhausted per minute', details: [{ retryDelay: '3s' }] } }), { status: 429 });
    const body = JSON.parse(init.body);
    assert.match(body.systemInstruction.parts[0].text, /fansub/);
    const lines = Object.values(JSON.parse(body.contents[0].parts[0].text).lines);
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ t: lines.map((l) => 'ID ' + l) }) }] } }] }));
  };
  const waits = [];
  const g = makeGemini({ key: 'k', fetchFn, wait: async (ms) => { waits.push(ms); } });
  const r = await g({ lines: ['Hi', 'Bye'], ctx: [], after: ['Next'] });
  assert.deepEqual(r, { t: ['ID Hi', 'ID Bye'], model: 'gemini-3.5-flash' });
  assert.deepEqual(waits, [5000]);
  const quota = makeGemini({ key: 'k', model: 'gemini-3.5-flash', fetchFn: async () => new Response(JSON.stringify({ error: { message: 'Quota exceeded for GenerateRequestsPerDayPerProjectPerModel' } }), { status: 429 }), wait: async () => {} });
  await assert.rejects(quota({ lines: ['a'] }), (e) => e.stop && e.quota);
  const bad = makeGemini({ key: 'salah', model: 'gemini-3.5-flash', fetchFn: async () => new Response(JSON.stringify({ error: { message: 'API key not valid' } }), { status: 400 }), wait: async () => {} });
  await assert.rejects(bad({ lines: ['a'] }), (e) => e.stop && /kunci tidak berlaku/.test(e.message));
});

test('Gemini: model tanpa jatah gratis dilewati, pindah ke model berikutnya', async () => {
  const used = [];
  const fetchFn = async (url, init) => {
    if (url.includes('/models?')) return new Response(JSON.stringify({ models: ['gemini-3.8-flash', 'gemini-2.5-flash', 'gemini-2.5-flash-lite'].map((n) => ({ name: 'models/' + n, supportedGenerationMethods: ['generateContent'] })) }));
    const m = url.match(/models\/([^:]+):/)[1];
    used.push(m);
    if (m === 'gemini-3.8-flash') return new Response(JSON.stringify({ error: { message: 'You exceeded your current quota', details: [{ violations: [{ quotaId: 'GenerateRequestsPerMinutePerProjectPerModel-FreeTier', quotaValue: '0' }] }] } }), { status: 429 });
    const lines = Object.values(JSON.parse(JSON.parse(init.body).contents[0].parts[0].text).lines);
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ t: lines }) }] } }] }));
  };
  const skipped = [];
  const g = makeGemini({ key: 'k', fetchFn, wait: async () => {}, onModel: (m) => skipped.push(m) });
  assert.equal((await g({ lines: ['a'] })).model, 'gemini-2.5-flash');
  assert.equal((await g({ lines: ['b'] })).model, 'gemini-2.5-flash'); // yang mati tidak dicoba lagi
  assert.deepEqual(used, ['gemini-3.8-flash', 'gemini-2.5-flash', 'gemini-2.5-flash']);
  assert.deepEqual(skipped, ['gemini-3.8-flash']);
});

test('Gemini: semua model habis jatah atau tidak tersedia -> berhenti (bukan video gagal)', async () => {
  const fetchFn = async (url) => {
    if (url.includes('/models?')) return new Response(JSON.stringify({ models: ['gemini-3.8-flash', 'gemini-2.5-flash'].map((n) => ({ name: 'models/' + n, supportedGenerationMethods: ['generateContent'] })) }));
    if (url.includes('3.8')) return new Response(JSON.stringify({ error: { message: 'Quota exceeded for GenerateRequestsPerDayPerProjectPerModel-FreeTier' } }), { status: 429 });
    return new Response(JSON.stringify({ error: { message: 'This model is no longer available to new users' } }), { status: 404 });
  };
  const g = makeGemini({ key: 'k', fetchFn, wait: async () => {} });
  await assert.rejects(g({ lines: ['a'] }), (e) => e.stop && e.quota && /jatah gratis semua model habis/.test(e.message));
  await assert.rejects(g({ lines: ['b'] }), (e) => e.stop && e.quota);
});

/** Gemini tiruan: jawab(lines) -> teks jawaban. Mencatat nomor baris yang diminta tiap permintaan. */
function geminiTiruan(jawab) {
  const asked = [];
  const g = makeGemini({ key: 'k', model: 'gemini-3.5-flash', wait: async () => {}, fetchFn: async (_u, init) => {
    const q = JSON.parse(JSON.parse(init.body).contents[0].parts[0].text);
    asked.push(Object.keys(q.lines).map(Number));
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: jawab(q.lines, asked.length, q) }] } }] }));
  } });
  return { g, asked };
}
const L200 = Array.from({ length: 200 }, (_, i) => `Line ${i + 1}`);
const id = (lines, skip = () => false) => JSON.stringify({ t: Object.fromEntries(Object.entries(lines).filter(([k]) => !skip(Number(k))).map(([k, v]) => [k, 'ID ' + v])) });

test('Gemini: baris yang terlewat saja yang diminta ulang, bukan seluruh kiriman', async () => {
  const { g, asked } = geminiTiruan((l, n) => id(l, (k) => n === 1 && (k === 7 || k === 120)));
  const r = await g({ lines: L200 });
  assert.deepEqual(r.t, L200.map((x) => 'ID ' + x));
  assert.deepEqual(asked.map((a) => a.length), [200, 2]);
  assert.deepEqual(asked[1], [7, 120]);
});

test('Gemini: jawaban terpotong di tengah tetap dipakai', async () => {
  const { g, asked } = geminiTiruan((l, n) => (n === 1 ? id(l).slice(0, 2000) : id(l)));
  const r = await g({ lines: L200 });
  assert.deepEqual(r.t, L200.map((x) => 'ID ' + x));
  assert.equal(asked.length, 2); assert.ok(asked[1].length < 200);
});

test('Gemini: satu kalimat yang ditolak tidak menggagalkan kiriman; permintaan dibatasi', async () => {
  const { g, asked } = geminiTiruan((l) => (Object.values(l).includes('Line 3') ? '' : id(l)));
  const lines = L200.slice(0, 8);
  const r = await g({ lines });
  assert.deepEqual(r.t, lines.map((x) => (x === 'Line 3' ? x : 'ID ' + x)));
  assert.ok(asked.length <= 14);
  // ditolak semua: berhenti dalam batas wajar dan dianggap gagal
  const no = geminiTiruan(() => 'maaf');
  await assert.rejects(no.g({ lines: L200 }), /tidak cocok/);
  assert.ok(no.asked.length <= 20, String(no.asked.length));
});
