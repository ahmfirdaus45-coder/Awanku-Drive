import test from 'node:test';
import assert from 'node:assert/strict';
import { inflateSync } from 'node:zlib';
import { pgsRle, pgsFrames, vobFrame, vobPalette, toPng, mergeSame, buildSrt, readImageSub } from '../server/imgsub.js';
import { chooseImageTrack } from '../src/mkvsub.js';
import { planImages, translateAll } from '../server/subs.js';
import { makeGemini } from '../api/_gemini.js';
import { parseTimed } from '../src/subtr.js';

// ---- PGS tiruan ----
function rleEncode(px, w, h) {
  const o = [];
  for (let y = 0; y < h; y++) {
    let x = 0;
    while (x < w) {
      const c = px[y * w + x];
      let n = 1;
      while (x + n < w && px[y * w + x + n] === c) n++;
      if (c === 0) o.push(...(n < 64 ? [0, n] : [0, 0x40 | (n >> 8), n & 0xff]));
      else if (n === 1) o.push(c);
      else o.push(...(n < 64 ? [0, 0x80 | n, c] : [0, 0xc0 | (n >> 8), n & 0xff, c]));
      x += n;
    }
    o.push(0, 0);
  }
  return o;
}
const seg = (type, p) => [type, p.length >> 8, p.length & 0xff, ...p];
const be = (v) => [v >> 8, v & 0xff];
/** Gambar persegi panjang putih (lebar `bw`) dengan garis hitam di kiri, di kanvas w*h. */
function rect(w, h, bw) {
  const px = new Uint8Array(w * h);
  for (let y = 2; y < h - 2; y++) for (let x = 2; x < 2 + bw; x++) px[y * w + x] = x === 2 ? 2 : 1;
  return px;
}
function pgsShow(bw, x = 300, y = 900) {
  const w = 120, h = 20;
  const rle = rleEncode(rect(w, h, bw), w, h);
  const len = rle.length + 4;
  return new Uint8Array([
    ...seg(0x16, [...be(1920), ...be(1080), 0x10, 0, 1, 0x80, 0, 0, 1, 0, 0, 0, 0, ...be(x), ...be(y)]),
    ...seg(0x17, [1, 0, ...be(x), ...be(y), ...be(w), ...be(h)]),
    ...seg(0x14, [0, 0, 1, 235, 128, 128, 255, 2, 16, 128, 128, 255]),
    ...seg(0x15, [0, 0, 0, 0xc0, len >> 16, (len >> 8) & 0xff, len & 0xff, ...be(w), ...be(h), ...rle]),
    ...seg(0x80, []),
  ]);
}
const pgsClear = () => new Uint8Array([
  ...seg(0x16, [...be(1920), ...be(1080), 0x10, 0, 2, 0x00, 0, 0, 0]),
  ...seg(0x17, [0]),
  ...seg(0x80, []),
]);

test('PGS: RLE dibaca benar, tampilan berakhir saat layar dikosongkan', () => {
  const px = rect(120, 20, 70);
  assert.deepEqual(pgsRle(new Uint8Array(rleEncode(px, 120, 20)), 120, 20), px);
  const blocks = [
    { a: 1000, b: 4000, dur: false, data: pgsShow(70) },
    { a: 2500, b: 5500, dur: false, data: pgsClear() },
    { a: 6000, b: 9000, dur: false, data: pgsShow(40, 500, 100) },
  ];
  const fr = pgsFrames(blocks);
  assert.equal(fr.length, 2);
  assert.deepEqual([fr[0].a, fr[0].b, fr[0].w, fr[0].h], [1000, 2500, 120, 20]);
  assert.equal(fr[1].b, 10000); // tanpa akhir tercatat: perkiraan 4 detik
  const i = (5 * 120 + 10) * 4; // piksel putih
  assert.ok(fr[0].rgba[i] > 220 && fr[0].rgba[i + 3] === 255);
  assert.equal(fr[0].rgba[(5 * 120 + 100) * 4 + 3], 0); // transparan di luar persegi
});

test('VobSub: paket SPU dengan palet, alfa, dan dua field', () => {
  const w = 8, h = 4;
  const px = [0, 1, 1, 1, 1, 0, 0, 0, 0, 0, 1, 1, 1, 1, 0, 0, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 1, 1];
  const field = (rows) => {
    const nib = [];
    for (const y of rows) {
      let x = 0;
      while (x < w) {
        const c = px[y * w + x];
        let n = 1;
        while (x + n < w && px[y * w + x + n] === c) n++;
        const v = (n << 2) | c;
        if (n <= 3) nib.push(v); else nib.push(v >> 4, v & 0xf);
        x += n;
      }
      if (nib.length % 2) nib.push(0);
    }
    const o = [];
    for (let k = 0; k < nib.length; k += 2) o.push((nib[k] << 4) | nib[k + 1]);
    return o;
  };
  const top = field([0, 2]), bot = field([1, 3]);
  const ctl = 4 + top.length + bot.length;
  const seq2 = ctl + 4 + 1 + 3 + 3 + 7 + 5 + 1;
  const d = [0, 0, ...be(ctl), ...top, ...bot,
    0, 0, ...be(seq2), 0x01, 0x03, 0x00, 0x10, 0x04, 0x00, 0xf0, 0x05, 0x00, 0x00, w - 1, 0x00, 0x00, h - 1, 0x06, ...be(4), ...be(4 + top.length), 0xff,
    ...be(180), ...be(seq2), 0x02, 0xff];
  d[0] = d.length >> 8; d[1] = d.length & 0xff;
  const pal = vobPalette(new TextEncoder().encode('size: 720x480\npalette: 000000, ffffff, 808080, 101010'));
  const f = vobFrame(new Uint8Array(d), pal);
  assert.equal(f.w, 8);
  assert.equal(f.h, 4);
  assert.equal(Math.round(f.stop), 2048); // 180 * 1024 / 90 ms
  const on = [...Array(w * h).keys()].map((i) => (f.rgba[i * 4 + 3] ? 1 : 0));
  assert.deepEqual(on, px);
  assert.equal(f.rgba[1 * 4], 255);
});

test('gambar untuk OCR: PNG abu-abu terpotong rapi, yang sama berurutan digabung, SRT tanpa baris kosong', () => {
  const [fr] = pgsFrames([{ a: 0, b: 1, dur: true, data: pgsShow(70) }]);
  const png = toPng(fr);
  assert.deepEqual([...png.subarray(1, 4)], [0x50, 0x4e, 0x47]);
  const W = png.readUInt32BE(16), H = png.readUInt32BE(20);
  assert.deepEqual([W, H], [70 + 16, 16 + 16]); // dipotong ke isi + bingkai 8 px
  const idat = png.subarray(png.indexOf('IDAT') + 4, png.indexOf('IEND') - 8);
  assert.equal(inflateSync(idat).length, (W + 1) * H);
  const m = mergeSame([{ a: 0, b: 1000, png }, { a: 1100, b: 2000, png }, { a: 5000, b: 6000, png }]);
  assert.deepEqual(m.map((x) => [x.a, x.b]), [[0, 2000], [5000, 6000]]);
  const srt = buildSrt([{ a: 0, b: 1000 }, { a: 2000, b: 3000 }, { a: 4000, b: 5000 }], ['Hello\n there ', '', 'Bye']);
  assert.deepEqual(parseTimed(srt).map((c) => c.text), ['Hello\nthere', 'Bye']);
});

test('pilih trek gambar: Indonesia didahulukan, dilewati kalau ada trek teks Indonesia', () => {
  const t = (num, codec, lang, extra = {}) => ({ num, type: 0x11, codec, lang, name: '', def: false, forced: false, ...extra });
  assert.equal(chooseImageTrack([t(2, 'S_HDMV/PGS', 'eng'), t(3, 'S_HDMV/PGS', 'ind')]).num, 3);
  assert.equal(chooseImageTrack([t(2, 'S_HDMV/PGS', 'eng', { forced: true }), t(3, 'S_VOBSUB', 'eng')]).num, 3);
  assert.equal(chooseImageTrack([t(2, 'S_HDMV/PGS', 'eng'), t(3, 'S_TEXT/UTF8', 'ind')]), null);
  assert.equal(chooseImageTrack([t(2, 'S_TEXT/UTF8', 'eng')]), null);
});

// ---- MKV tiruan dengan trek PGS ----
const idBytes = (id) => { const o = []; while (id > 0) { o.unshift(id & 0xff); id = Math.floor(id / 256); } return o; };
const size8 = (n) => { const o = [0x01]; for (let i = 6; i >= 0; i--) o.push(Math.floor(n / 2 ** (8 * i)) & 0xff); return o; };
const cat = (...parts) => { const n = parts.reduce((a, p) => a + p.length, 0); const o = new Uint8Array(n); let k = 0; for (const p of parts) { o.set(p, k); k += p.length; } return o; };
const el = (id, ...kids) => { const body = cat(...kids.map((k) => (k instanceof Uint8Array ? k : new Uint8Array(k)))); return cat(new Uint8Array([...idBytes(id), ...size8(body.length)]), body); };
const u = (id, v, w = 8) => { const o = []; for (let i = w - 1; i >= 0; i--) o.push(Math.floor(v / 2 ** (8 * i)) & 0xff); return el(id, o); };
const s = (id, t) => el(id, new TextEncoder().encode(t));
const block = (track, rel, data) => cat(new Uint8Array([0x80 | track, (rel >> 8) & 0xff, rel & 0xff, 0]), data);

function pgsMkv(lang = 'eng') {
  const tracks = el(0x1654ae6b,
    el(0xae, u(0xd7, 1, 1), u(0x83, 1, 1), s(0x86, 'V_MPEG4/ISO/AVC')),
    el(0xae, u(0xd7, 2, 1), u(0x83, 0x11, 1), s(0x86, 'S_HDMV/PGS'), s(0x22b59c, lang)));
  const info = el(0x1549a966, u(0x2ad7b1, 1000000, 4));
  const clusters = [40, 60, 80, 100].map((bw, i) => el(0x1f43b675, u(0xe7, i * 10000, 4),
    el(0xa3, block(1, 0, new Uint8Array(4096))),
    el(0xa3, block(2, 500, pgsShow(bw))),
    el(0xa3, block(2, 2500, pgsClear()))));
  return cat(el(0x1a45dfa3, s(0x4282, 'matroska')), el(0x18538067, cat(info, tracks, ...clusters)));
}
const reader = (buf) => async (off, len) => buf.slice(off, off + len);

test('subtitle gambar MKV dibaca lewat OCR jadi SRT; trek Indonesia ditandai id', async () => {
  const mkv = pgsMkv();
  const seen = [];
  const ocr = async (pngs) => { seen.push(pngs.length); return { t: pngs.map((_, i) => ['Where are you going?', 'I know what you did.', '', 'You and me, the one we have.'][i]) }; };
  const r = await readImageSub(reader(mkv), mkv.length, { ocr, batch: 3 });
  assert.deepEqual(seen, [3, 1]);
  assert.equal(r.requests, 2);
  assert.equal(r.lines, 3);
  assert.equal(r.lang, 'en');
  const c = parseTimed(r.text);
  assert.deepEqual(c.map((x) => [x.a, x.b]), [[500, 2500], [10500, 12500], [30500, 32500]]);
  const id = pgsMkv('ind');
  const r2 = await readImageSub(reader(id), id.length, { ocr: async (p) => ({ t: p.map(() => 'Kamu mau ke mana?') }) });
  assert.equal(r2.lang, 'id');
});

test('Gemini OCR: gambar dikirim sebagai PNG, tanpa diterjemahkan', async () => {
  let body;
  const g = makeGemini({ key: 'k', model: 'gemini-3.5-flash-lite', wait: async () => {}, fetchFn: async (url, init) => {
    body = JSON.parse(init.body);
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"t":["Hello","Bye"]}' }] } }] }));
  } });
  const r = await g.ocr([Buffer.from('a'), Buffer.from('b')]);
  assert.deepEqual(r.t, ['Hello', 'Bye']);
  assert.match(body.systemInstruction.parts[0].text, /JANGAN menerjemahkan/);
  const imgs = body.contents[0].parts.filter((p) => p.inlineData);
  assert.equal(imgs.length, 2);
  assert.equal(imgs[0].inlineData.mimeType, 'image/png');
  assert.equal(body.generationConfig.temperature, 0);
});

test('server: subtitle gambar bergiliran setelah teks; Indonesia tidak diterjemahkan ulang', async () => {
  const eng = pgsMkv('eng'), ind = pgsMkv('ind');
  let docId = 0;
  const vid = (id, n, buf, meta = { sb: 1 }) => ({ id, n, p: 'A', s: buf.length, t: false, broken: false, meta, parts: [{ i: 0, msgId: 1, size: buf.length }], doc: { id: ++docId, accessHash: 1, fileReference: Buffer.alloc(0), size: buf.length, dcId: 2 }, buf });
  const files = new Map([
    ['e', vid('e', 'Ep 01.mkv', eng)],
    ['i', vid('i', 'Ep 02.mkv', ind)],
    ['x', vid('x', 'Ep 03.mkv', eng, { sb: 1, si: 1 })], // sudah dicek: tidak ada subtitle gambar
    ['y', vid('y', 'Ep 04.mkv', eng, { sb: 1, sf: 3 })], // gagal 3 kali: tidak dicoba lagi
  ]);
  assert.deepEqual(planImages([...files.values()]).map((f) => f.id), ['e', 'i']);
  const byDoc = (id) => [...files.values()].find((f) => Number(f.doc.id) === Number(id));
  const uploads = [];
  const drive = {
    files,
    client: { iterDownload: async function* (o) { const f = byDoc(o.file.id); const off = Number(o.offset); yield Buffer.from(f.buf.subarray(off, off + 512 * 1024)); } },
    setMeta: async (f, m) => { f.meta = { ...f.meta, ...m }; },
    uploadFile: async (file, o) => { uploads.push({ o, text: await (await import('node:fs/promises')).readFile(file, 'utf8') }); return {}; },
  };
  const translated = [];
  const translate = async ({ lines }) => { translated.push(...lines); return { t: lines.map((l) => 'ID ' + l) }; };
  const ocrCalls = [];
  translate.ocr = async (pngs) => { ocrCalls.push(pngs.length); return { t: pngs.map(() => (ocrCalls.length === 1 ? 'Where are you going?' : 'Kamu mau ke mana sih?')) }; };
  const r = await translateAll(drive, { budget: 60000, translate, log: () => {}, gap: 0, work: '/tmp/awk-test-imgsub' });
  assert.deepEqual(r.img, { done: 2, none: 0, failed: 0, left: 0, ocr: 2 });
  assert.deepEqual(uploads.map((x) => x.o.name), ['Ep 01.id.srt', 'Ep 02.id.srt']);
  assert.match(uploads[0].text, /ID Where are you going\?/);
  assert.match(uploads[1].text, /Kamu mau ke mana sih\?/);
  assert.doesNotMatch(uploads[1].text, /ID /);
  assert.equal(translated.length, 4); // hanya subtitle Inggris yang diterjemahkan
  assert.equal(files.get('e').meta.si, 2);
});

test('server: subtitle gambar tidak jalan kalau jatah habis di terjemahan teks', async () => {
  const translate = async () => { throw Object.assign(new Error('Gemini: jatah habis'), { stop: true, quota: true }); };
  let ocr = 0;
  translate.ocr = async () => { ocr++; return { t: [] }; };
  const srt = new TextEncoder().encode('1\n00:00:01,000 --> 00:00:02,000\nHello there\n\n2\n00:00:03,000 --> 00:00:04,000\nHow are you?\n\n3\n00:00:05,000 --> 00:00:06,000\nYou and me.\n');
  const doc = { id: 9, accessHash: 1, fileReference: Buffer.alloc(0), size: srt.length, dcId: 2 };
  const files = new Map([
    ['v', { id: 'v', n: 'Ep 01.mp4', p: 'A', s: 10, meta: {}, parts: [] }],
    ['s', { id: 's', n: 'Ep 01.en.srt', p: 'A', s: srt.length, meta: {}, parts: [{ i: 0, msgId: 1, size: srt.length }], doc }],
    ['m', { id: 'm', n: 'Ep 02.mkv', p: 'A', s: 10, meta: { sb: 1 }, parts: [] }],
  ]);
  const drive = { files, client: { iterDownload: async function* () { yield Buffer.from(srt); } }, setMeta: async () => {}, uploadFile: async () => ({}) };
  const r = await translateAll(drive, { budget: 60000, translate, log: () => {}, gap: 0, work: '/tmp/awk-test-imgsub2' });
  assert.match(r.stopped, /jatah habis/);
  assert.equal(ocr, 0);
  assert.equal(r.img.left, 1);
});
