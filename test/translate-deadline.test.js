import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { makeGemini } from '../api/_gemini.js';
import handler, { githubOk, GH_AUD } from '../api/translate.js';

const okModels = () => new Response(JSON.stringify({ models: [{ name: 'models/gemini-3.5-flash', supportedGenerationMethods: ['generateContent'] }] }));
const perMinute = (delay) => new Response(JSON.stringify({ error: { message: 'Resource exhausted per minute', details: [{ retryDelay: `${delay}s` }] } }), { status: 429 });
const answer = (init) => {
  const lines = Object.values(JSON.parse(JSON.parse(init.body).contents[0].parts[0].text).lines);
  return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ t: lines.map((l) => 'ID ' + l) }) }] } }] }));
};

test('Gemini dengan tenggat: tunggu jatah per menit yang muat, berhenti "sibuk" kalau tidak muat', async () => {
  let clock = 1000;
  const waits = [];
  const wait = async (ms) => { waits.push(ms); clock += ms; };
  let n = 0;
  const inits = [];
  const fetchFn = async (url, init) => {
    inits.push(init);
    if (url.includes('/models?')) return okModels();
    return ++n <= 2 ? perMinute(20) : answer(init);
  };
  // Tenggat 30 dtk: jeda pertama 22 dtk muat, jeda kedua (22 dtk lagi) melewati tenggat -> sibuk tanpa menunggu
  const g = makeGemini({ key: 'k', fetchFn, wait, deadline: clock + 30000, now: () => clock });
  await assert.rejects(g({ lines: ['Hi'] }), (e) => e.busy && e.quota && /sibuk/.test(e.message));
  assert.deepEqual(waits, [22000]);
  assert.ok(inits.every((i) => i.signal), 'tiap permintaan diberi batas waktu');
  // Tanpa tenggat (server penerjemah massal): perilaku lama, terus menunggu sampai berhasil
  n = 0; waits.length = 0;
  const free = makeGemini({ key: 'k', fetchFn: async (url, init) => { if (url.includes('/models?')) return okModels(); assert.equal(init.signal, undefined); return ++n <= 2 ? perMinute(20) : answer(init); }, wait: async (ms) => { waits.push(ms); } });
  assert.deepEqual((await free({ lines: ['Hi'] })).t, ['ID Hi']);
  assert.deepEqual(waits, [22000, 22000]);
});

test('Gemini dengan tenggat: galat server 5xx tidak diulang melewati tenggat', async () => {
  let clock = 0;
  const waits = [];
  const g = makeGemini({
    key: 'k', model: 'gemini-3.5-flash', deadline: 12000, now: () => clock,
    wait: async (ms) => { waits.push(ms); clock += ms; },
    fetchFn: async () => { clock += 500; return new Response(JSON.stringify({ error: { message: 'internal' } }), { status: 503 }); },
  });
  await assert.rejects(g({ lines: ['a'] }), (e) => e.busy);
  assert.deepEqual(waits, [5000]); // 5 dtk muat, 10 dtk berikutnya tidak
});

function mockRes() {
  const r = { code: 0, body: null, headers: {} };
  r.setHeader = (k, v) => { r.headers[k] = v; };
  r.status = (c) => { r.code = c; return r; };
  r.json = (b) => { r.body = b; return r; };
  r.end = () => r;
  return r;
}

test('API terjemahan: Gemini kena tenggat -> 429 "sibuk" dan tidak lanjut ke AI Gateway', async () => {
  const env = { ...process.env };
  const realFetch = globalThis.fetch;
  try {
    process.env.AWK_TRANSFER_KEY = 'k1';
    process.env.GEMINI_API_KEY = 'g';
    process.env.AWK_GEMINI_MODEL = 'gemini-3.5-flash';
    const seen = [];
    globalThis.fetch = async (url) => { seen.push(String(url)); return perMinute(60); }; // jeda 62 dtk > sisa waktu 45 dtk
    const res = mockRes();
    await handler({ method: 'POST', headers: { 'x-awk-key': 'k1', 'x-vercel-oidc-token': 'oidc' }, body: { lines: ['Hi'] } }, res);
    assert.equal(res.code, 429);
    assert.equal(res.body.error, 'sibuk');
    assert.equal(seen.length, 1);
    assert.ok(!seen.some((u) => u.includes('ai-gateway')));
  } finally {
    globalThis.fetch = realFetch;
    for (const k of ['AWK_TRANSFER_KEY', 'GEMINI_API_KEY', 'AWK_GEMINI_MODEL']) { if (k in env) process.env[k] = env[k]; else delete process.env[k]; }
  }
});

test('JWKS GitHub: kid tak dikenal diambil ulang paling sering 5 menit sekali, galat tidak menghapus kunci', async () => {
  const realFetch = globalThis.fetch;
  const pair = () => crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const a = pair(), b = pair();
  const jwkA = { ...a.publicKey.export({ format: 'jwk' }), kid: 'kA' };
  const jwkB = { ...b.publicKey.export({ format: 'jwk' }), kid: 'kB' };
  const enc = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const t0 = Date.now();
  const claims = { iss: 'https://token.actions.githubusercontent.com', aud: GH_AUD, exp: Math.floor(t0 / 1000) + 3600, repository: 'ahmfirdaus45-coder/awanku-drive', ref: 'refs/heads/main' };
  const sign = (key, kid) => { const h = enc({ alg: 'RS256', kid }), p = enc(claims); return `${h}.${p}.${crypto.sign('RSA-SHA256', Buffer.from(`${h}.${p}`), key).toString('base64url')}`; };
  let reply = () => new Response(JSON.stringify({ keys: [jwkA] }));
  let calls = 0;
  globalThis.fetch = async () => { calls++; return reply(); };
  try {
    assert.equal(await githubOk(sign(a.privateKey, 'kA'), { now: t0 }), true);
    assert.equal(calls, 1);
    // kid acak: satu kali ambil ulang, lalu tidak lagi selama 5 menit
    assert.equal(await githubOk(sign(b.privateKey, 'palsu1'), { now: t0 + 1000 }), false);
    assert.equal(await githubOk(sign(b.privateKey, 'palsu2'), { now: t0 + 2000 }), false);
    assert.equal(await githubOk(sign(b.privateKey, 'palsu3'), { now: t0 + 60e3 }), false);
    assert.equal(calls, 2);
    // GitHub galat / daftar kosong: kunci lama tetap dipakai
    reply = () => new Response('oops', { status: 500 });
    assert.equal(await githubOk(sign(b.privateKey, 'kB'), { now: t0 + 6 * 60e3 }), false);
    assert.equal(calls, 3);
    reply = () => new Response(JSON.stringify({ keys: [] }));
    assert.equal(await githubOk(sign(b.privateKey, 'kB'), { now: t0 + 12 * 60e3 }), false);
    assert.equal(calls, 4);
    assert.equal(await githubOk(sign(a.privateKey, 'kA'), { now: t0 + 12 * 60e3 + 1 }), true);
    assert.equal(calls, 4);
    // Kunci baru GitHub (rotasi) terbaca setelah jeda 5 menit
    reply = () => new Response(JSON.stringify({ keys: [jwkA, jwkB] }));
    assert.equal(await githubOk(sign(b.privateKey, 'kB'), { now: t0 + 18 * 60e3 }), true);
    assert.equal(calls, 5);
  } finally {
    globalThis.fetch = realFetch;
  }
});
