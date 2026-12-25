import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { categoryOf, exchangeKey, seal, unseal, wrapFor, store, stats } from '../server/claude.js';
import { translateAll } from '../server/subs.js';

const folders = new Map([
  ['a', { id: 'a', n: 'Aplikasi', p: 'root' }], ['d', { id: 'd', n: 'AniDrive', p: 'a' }],
  ['an', { id: 'an', n: 'Anime', p: 'd' }], ['s1', { id: 's1', n: 'Judul A', p: 'an' }],
  ['mv', { id: 'mv', n: 'MOVIE', p: 'd' }], ['h', { id: 'h', n: 'Hentai', p: 'd' }], ['h1', { id: 'h1', n: 'Anime-ish hentai', p: 'h' }],
]);

test('kategori Claude: folder Anime/Movie di atas video, Hentai tidak', () => {
  const inCat = categoryOf({ folders });
  assert.equal(inCat({ p: 's1' }), true);
  assert.equal(inCat({ p: 'mv' }), true);
  assert.equal(inCat({ p: 'h' }), false);
  assert.equal(inCat({ p: 'h1' }), false);
  assert.equal(inCat({ p: 'root' }), false);
});

test('kiriman terenkripsi: dibuka sesi Claude dengan kunci privatnya, hasil dibuka server dengan kunci turunan', () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pub = publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
  const key = exchangeKey('sesi-rahasia');
  assert.deepEqual(exchangeKey('sesi-rahasia'), key);
  const w = wrapFor(pub, key, { jobs: [{ id: 'v1', text: 'Hello' }] });
  const k = crypto.privateDecrypt({ key: privateKey, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, Buffer.from(w.k, 'base64'));
  assert.deepEqual(unseal(w.d, k), { jobs: [{ id: 'v1', text: 'Hello' }] });
  assert.deepEqual(unseal(seal([{ id: 'v1', ext: 'srt', text: 'Halo' }], k), key)[0].text, 'Halo');
  assert.throws(() => unseal(seal({ a: 1 }, exchangeKey('lain')), key));
});

test('simpan hasil Claude: .id.srt di sebelah video, yang sudah ada dilewati', async () => {
  const files = new Map([
    ['v1', { id: 'v1', n: 'Ep 01.mkv', p: 's1', meta: { cq: Date.now() } }],
    ['v2', { id: 'v2', n: 'Ep 02.mkv', p: 's1', meta: { cq: Date.now() } }],
    ['x', { id: 'x', n: 'Ep 02.id.srt', p: 's1', meta: {} }],
  ]);
  const ups = [];
  const drive = { files, setMeta: async (f, m) => { f.meta = { ...f.meta, ...m }; } };
  const srt = '1\n00:00:01,000 --> 00:00:02,000\nHalo\n';
  const r = await store(drive, [{ id: 'v1', ext: 'srt', text: srt }, { id: 'v2', ext: 'srt', text: srt }, { id: 'nope', ext: 'srt', text: srt }], { upload: async (f, name) => ups.push(name), log: () => {} });
  assert.deepEqual(ups, ['Ep 01.id.srt']);
  assert.deepEqual(r, { saved: 1, skipped: 2 });
  assert.equal(files.get('v1').meta.cq, 0);
  const st = stats([...files.values()], categoryOf({ folders }));
  assert.equal(st.claude.video, 2);
});

test('Gemini melewati kategori Claude: subtitle asing diantrekan (cq), bukan diterjemahkan', async () => {
  const srt = new TextEncoder().encode('1\n00:00:01,000 --> 00:00:02,000\nHello there\n\n2\n00:00:03,000 --> 00:00:04,000\nHow are you?\n\n3\n00:00:05,000 --> 00:00:06,000\nYou and me, it is the one we have.\n');
  const doc = (id) => ({ id, accessHash: 1, fileReference: Buffer.alloc(0), size: srt.length, dcId: 2 });
  const files = new Map([
    ['v1', { id: 'v1', n: 'Ep 01.mp4', p: 's1', s: 10, meta: {}, parts: [] }],
    ['s1', { id: 's1', n: 'Ep 01.en.srt', p: 's1', s: srt.length, meta: {}, parts: [{ i: 0, msgId: 1, size: srt.length }], doc: doc(1) }],
    ['v2', { id: 'v2', n: 'Ep 01.mp4', p: 'h', s: 10, meta: {}, parts: [] }],
    ['s2', { id: 's2', n: 'Ep 01.en.srt', p: 'h', s: srt.length, meta: {}, parts: [{ i: 0, msgId: 2, size: srt.length }], doc: doc(2) }],
  ]);
  const ups = [];
  const drive = { files, folders, client: { iterDownload: async function* () { yield Buffer.from(srt); } }, setMeta: async (f, m) => { f.meta = { ...f.meta, ...m }; }, uploadFile: async (file, o) => { ups.push([o.parent, o.name]); return {}; } };
  let calls = 0;
  const translate = async ({ lines }) => { calls++; return { t: lines.map((l) => 'ID ' + l) }; };
  await translateAll(drive, { budget: 60000, translate, log: () => {}, gap: 0, work: '/tmp/awk-test-claude', claudeOnly: categoryOf(drive) });
  assert.deepEqual(ups, [['h', 'Ep 01.id.srt']]);
  assert.ok(files.get('v1').meta.cq > 0);
  assert.equal(calls, 1);
  // Lewat 2 hari tanpa diambil Claude: Gemini mengerjakannya
  files.get('v1').meta.cq = Date.now() - 3 * 24 * 3600 * 1000;
  await translateAll(drive, { budget: 60000, translate, log: () => {}, gap: 0, work: '/tmp/awk-test-claude', claudeOnly: categoryOf(drive) });
  assert.ok(ups.some(([p, n]) => p === 's1' && n === 'Ep 01.id.srt'));
});

test('wilayah subtitle: video di luar folder AniDrive tidak disentuh', async () => {
  const srt = new TextEncoder().encode('1\n00:00:01,000 --> 00:00:02,000\nHello there\n\n2\n00:00:03,000 --> 00:00:04,000\nHow are you?\n\n3\n00:00:05,000 --> 00:00:06,000\nYou and me, it is the one we have.\n');
  const doc = (id) => ({ id, accessHash: 1, fileReference: Buffer.alloc(0), size: srt.length, dcId: 2 });
  const F = new Map([...folders, ['bk', { id: 'bk', n: 'Cadangan', p: 'root' }]]);
  const files = new Map([
    ['v1', { id: 'v1', n: 'Ep 01.mp4', p: 'h', s: 10, meta: {}, parts: [] }],
    ['s1', { id: 's1', n: 'Ep 01.en.srt', p: 'h', s: srt.length, meta: {}, parts: [{ i: 0, msgId: 1, size: srt.length }], doc: doc(1) }],
    ['v2', { id: 'v2', n: 'Ep 01.mp4', p: 'bk', s: 10, meta: {}, parts: [] }],
    ['s2', { id: 's2', n: 'Ep 01.en.srt', p: 'bk', s: srt.length, meta: {}, parts: [{ i: 0, msgId: 2, size: srt.length }], doc: doc(2) }],
  ]);
  const ups = [];
  const drive = { files, folders: F, client: { iterDownload: async function* () { yield Buffer.from(srt); } }, setMeta: async (f, m) => { f.meta = { ...f.meta, ...m }; }, uploadFile: async (file, o) => { ups.push(o.parent); return {}; } };
  const translate = async ({ lines }) => ({ t: lines.map((l) => 'ID ' + l) });
  await translateAll(drive, { budget: 60000, translate, log: () => {}, gap: 0, work: '/tmp/awk-test-scope', scope: categoryOf(drive, /^\s*(anidrive)\s*$/i) });
  assert.deepEqual(ups, ['h']);
});
