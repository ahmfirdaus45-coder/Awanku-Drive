// Subtitel tertanam di MP4 dipisahkan jadi file. Contoh di test/fix dibuat dengan ffmpeg sungguhan (mov_text).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { mp4Sub, embeddedText, EMBED } from '../src/mp4sub.js';
import { parseTimed } from '../src/subtr.js';
import { translateAll } from '../server/subs.js';

const buf = (n) => new Uint8Array(fs.readFileSync(new URL('./fix/' + n, import.meta.url)));
const rd = (b) => async (o, l) => b.slice(o, o + l);
const get = (n, o) => { const b = buf(n); return mp4Sub(rd(b), b.length, o); };

test('mov_text Inggris: teks dan waktu tepat, judul bab tidak ikut', async () => {
  const r = await get('en.mp4');
  assert.equal(r.indo, false); assert.equal(r.lang, 'eng'); assert.equal(r.ext, 'srt');
  assert.deepEqual(parseTimed(r.text).map((c) => [c.a, c.b, c.text]), [
    [2500, 4000, 'Hello there, are you the one?'], [6500, 8000, 'I do not know what you want.'],
    [10500, 12000, 'Yes, this is it.\nBaris dua'], [14500, 16000, 'Wait for me & the others!']]);
});
test('trek Indonesia didahulukan, juga kalau bahasanya tidak tercatat', async () => {
  for (const n of ['en-id.mp4', 'und.mp4']) { const r = await get(n); assert.equal(r.indo, true, n); assert.match(r.text, /Halo, kamu yang itu ya/); }
});
test('tanpa subtitle, cuma bab, bukan MP4, atau terpotong: null', async () => {
  assert.equal(await get('bab.mp4'), null);
  assert.equal(await mp4Sub(rd(new Uint8Array(5000)), 5000), null);
  const b = buf('en.mp4').slice(0, 900); assert.equal(await mp4Sub(rd(b), b.length), null);
});
test('jatah penerjemah habis: yang asing ditunda, yang Indonesia tetap dikeluarkan', async () => {
  assert.equal(await get('en.mp4', { indoOnly: true }), undefined);
  assert.equal((await get('und.mp4', { indoOnly: true })).indo, true);
});
test('pemilihan jenis file', async () => {
  const b = buf('en.mp4'); assert.ok(await embeddedText('A.MP4', rd(b), b.length));
  assert.ok(EMBED.test('a.mkv') && EMBED.test('a.m4v') && !EMBED.test('a.avi'));
});
test('server: Indonesia dikeluarkan tanpa penerjemah, sisanya tetap menunggu', async () => {
  const files = new Map(), data = {}; let i = 0;
  for (const [n, x] of [['A 01.mp4', 'en.mp4'], ['A 02.mp4', 'en-id.mp4'], ['A 03.mp4', 'en.mp4'], ['A 04.mp4', 'bab.mp4']]) {
    const b = buf(x), id = 'v' + ++i; data[i] = b;
    files.set(id, { id, n, p: 'A', s: b.length, t: false, broken: false, meta: {}, parts: [{ i: 0, msgId: i, size: b.length }], doc: { id: i, accessHash: 1, fileReference: Buffer.alloc(0), size: b.length, dcId: 2 } });
  }
  const up = [], meta = []; let calls = 0;
  const drive = {
    files, client: { iterDownload: async function* ({ file, offset }) { yield Buffer.from(data[Number(file.id)].slice(Number(offset))); } },
    setMeta: async (f, m) => { meta.push([f.n, m]); }, uploadFile: async (p, o) => { up.push([o.name, fs.readFileSync(p, 'utf8')]); return {}; },
  };
  const translate = async () => { calls++; throw Object.assign(new Error('jatah habis'), { stop: true }); };
  const r = await translateAll(drive, { budget: 60000, translate, log: () => {}, gap: 0, work: '/tmp/awk-test-mp4' });
  assert.deepEqual(up.map((x) => x[0]), ['A 02.id.srt']); assert.match(up[0][1], /Tunggu aku dan yang lain/);
  assert.deepEqual(meta, [['A 04.mp4', { sb: 1, sv: 2 }]]); assert.equal(calls, 1); assert.equal(r.done, 1); assert.equal(r.left, 2); assert.equal(r.stopped, 'jatah habis');
});
