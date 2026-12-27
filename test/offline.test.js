import { test } from 'node:test';
import assert from 'node:assert/strict';
import { translateAll, plan } from '../server/subs.js';
import { makeOffline } from '../server/offline.js';
import { categoryOf } from '../server/claude.js';

const srt = '1\n00:00:01,000 --> 00:00:02,000\nHello my friend, how are you doing today?\n\n2\n00:00:03,000 --> 00:00:04,000\nI know that you have the book.\n\n3\n00:00:05,000 --> 00:00:06,000\nWe will be there.\n';
const b = new TextEncoder().encode(srt);
const F = (id, n, p, meta = {}) => ({ id, n, p, s: b.length, parts: [{ msgId: 1, size: b.length }], doc: {}, meta });
const setup = (metaH = {}, metaA = {}) => {
  const files = new Map([F('h', 'H.mp4', 'H', metaH), F('hs', 'H.en.srt', 'H'), F('a', 'A.mp4', 'A', metaA), F('as', 'A.en.srt', 'A')].map((f) => [f.id, f]));
  const up = [];
  const drive = { files, peer: 'x', client: { getMessages: async () => [], async *iterDownload() { yield b; } }, setMeta: async (f, p) => { f.meta = { ...f.meta, ...p }; }, uploadFile: async (file, o) => { up.push([o.name, await (await import('node:fs/promises')).readFile(file, 'utf8')]); } };
  return { drive, files, up };
};
const opt = { budget: 60000, gap: 0, log: () => {}, work: '/tmp/awk-test-offline', offlineFor: (f) => f.p === 'H' };
const offline = async ({ lines }) => ({ t: lines.map((x) => 'CAD ' + x) });

test('Gemini tetap dipakai kalau berhasil; cadangan tidak disentuh', async () => {
  const { drive, up } = setup();
  const r = await translateAll(drive, { ...opt, translate: async ({ lines }) => ({ t: lines.map((x) => 'GEM ' + x) }), offline: async () => { throw new Error('jangan'); } });
  assert.equal(r.done, 2); assert.equal(r.spare, 0);
  assert.ok(up.every(([, t]) => /GEM Hello/.test(t)));
});

test('ditolak Gemini: hanya kategori yang dipilih memakai cadangan', async () => {
  const { drive, files, up } = setup();
  const r = await translateAll(drive, { ...opt, translate: async () => { throw new Error('Gemini: jawaban tidak cocok'); }, offline });
  assert.deepEqual(up.map(([n]) => n), ['H.id.srt']);
  assert.match(up[0][1], /CAD Hello/);
  assert.equal(r.spare, 1); assert.equal(files.get('a').meta.tf, 1);
});

test('yang dulu gagal berkali-kali dikerjakan cadangan walau jatah Gemini habis', async () => {
  const { drive, files, up } = setup({ tf: 3 });
  assert.deepEqual(plan([...files.values()]).map((j) => j.f.id), ['a']);
  let n = 0;
  const r = await translateAll(drive, { ...opt, translate: async () => { n++; throw Object.assign(new Error('jatah habis'), { stop: true }); }, offline });
  assert.equal(n > 0, true); assert.deepEqual(up.map(([x]) => x), ['H.id.srt']); assert.equal(r.left, 1);
});

test('cadangan gagal dipasang tidak dihitung ke videonya; galat lain dihitung', async () => {
  const x = setup({ tf: 3 });
  const bad = makeOffline({ dir: '/x', exec: async () => { throw new Error('pip'); } });
  await translateAll(x.drive, { ...opt, translate: offline, offline: bad });
  assert.equal(x.files.get('h').meta.of, undefined);
  await translateAll(x.drive, { ...opt, translate: offline, offline: async () => { throw new Error('rusak'); } });
  assert.equal(x.files.get('h').meta.of, 1);
});

test('kategori hentai dikenali tanpa memengaruhi kategori lain', () => {
  const drive = { folders: new Map([['1', { n: 'AniDrive', p: 'root' }], ['2', { n: 'Hentai', p: '1' }], ['3', { n: 'Judul', p: '2' }], ['4', { n: 'Anime', p: '1' }]]) };
  const h = categoryOf(drive, /hentai/i, null);
  assert.deepEqual([h({ p: '3' }), h({ p: '4' }), categoryOf(drive)({ p: '3' }), categoryOf(drive)({ p: '4' })], [true, false, false, true]);
});
