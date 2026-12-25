import test from 'node:test';
import assert from 'node:assert/strict';
import { deflateSync } from 'node:zlib';
import { embeddedSub, chooseTrack, vint, elHead } from '../src/mkvsub.js';
import { parseAss, parseTimed } from '../src/subtr.js';

// ---- penulis EBML kecil untuk membuat MKV tiruan ----
const idBytes = (id) => { const o = []; while (id > 0) { o.unshift(id & 0xff); id = Math.floor(id / 256); } return o; };
const size8 = (n) => { const o = [0x01]; for (let i = 6; i >= 0; i--) o.push(Math.floor(n / 2 ** (8 * i)) & 0xff); return o; };
const cat = (...parts) => { const n = parts.reduce((a, p) => a + p.length, 0); const o = new Uint8Array(n); let k = 0; for (const p of parts) { o.set(p, k); k += p.length; } return o; };
const el = (id, ...kids) => { const body = cat(...kids.map((k) => (k instanceof Uint8Array ? k : new Uint8Array(k)))); return cat(new Uint8Array([...idBytes(id), ...size8(body.length)]), body); };
const u = (id, v, w = 8) => { const o = []; for (let i = w - 1; i >= 0; i--) o.push(Math.floor(v / 2 ** (8 * i)) & 0xff); return el(id, o); };
const s = (id, t) => el(id, new TextEncoder().encode(t));
const block = (track, rel, data, flags = 0) => cat(new Uint8Array([0x80 | track, (rel >> 8) & 0xff, rel & 0xff, flags]), data);

const ASS_PRIV = '[Script Info]\nScriptType: v4.00+\n\n[V4+ Styles]\nFormat: Name, Fontname\nStyle: Default,Arial\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text';
const LINES = ['Hello, my friend.', 'Where are you going?', 'Wait for me!', 'I am right here.'];

function makeMkv({ withCues = true, zlib = true, codec = 'S_TEXT/ASS', lang = 'eng', bigFont = false } = {}) {
  const comp = zlib ? [el(0x6d80, el(0x6240, el(0x5034, u(0x4254, 0, 1))))] : [];
  const tracks = el(0x1654ae6b,
    el(0xae, u(0xd7, 1, 1), u(0x83, 1, 1), s(0x86, 'V_MPEG4/ISO/AVC')),
    el(0xae, u(0xd7, 2, 1), u(0x83, 0x11, 1), s(0x86, codec), s(0x22b59c, lang), s(0x536e, 'English'), ...(codec === 'S_TEXT/ASS' ? [s(0x63a2, ASS_PRIV)] : []), ...comp));
  const info = el(0x1549a966, u(0x2ad7b1, 1000000, 4));
  const attach = bigFont ? el(0x1941a469, new Uint8Array(300 * 1024)) : new Uint8Array(0);
  const seek = (cuesPos) => el(0x114d9b74, el(0x4dbb, el(0x53ab, idBytes(0x1c53bb6b)), u(0x53ac, cuesPos)));
  const headLen = seek(0).length + info.length + tracks.length + attach.length;
  const clusters = [];
  const cuePts = [];
  let off = headLen;
  LINES.forEach((line, i) => {
    const ct = i * 10000;
    const payload = codec === 'S_TEXT/ASS' ? `${i},0,Default,,0,0,0,,${line}` : line;
    let data = new TextEncoder().encode(payload);
    if (zlib) data = deflateSync(data);
    const video = el(0xa3, block(1, 0, new Uint8Array(70 * 1024)));
    const sub = el(0xa0, el(0xa1, block(2, 500, data)), u(0x9b, 1500, 2));
    const ts = u(0xe7, ct, 4);
    const body = cat(ts, video, sub);
    const cl = el(0x1f43b675, body);
    cuePts.push({ t: ct + 500, cl: off - 0, rel: ts.length + video.length });
    clusters.push(cl);
    off += cl.length;
  });
  const cuesPos = off;
  const cues = withCues ? el(0x1c53bb6b, ...cuePts.map((p) => el(0xbb, u(0xb3, p.t, 4), el(0xb7, u(0xf7, 2, 1), u(0xf1, p.cl), u(0xf0, p.rel, 4), u(0xb2, 1500, 2))))) : new Uint8Array(0);
  const segBody = cat(seek(withCues ? cuesPos : 0), info, tracks, attach, ...clusters, cues);
  const ebml = el(0x1a45dfa3, s(0x4282, 'matroska'));
  return cat(ebml, el(0x18538067, segBody));
}

const reader = (buf, log) => async (off, len) => { log?.push([off, len]); return buf.slice(off, off + len); };

test('vint dan kepala elemen', () => {
  assert.deepEqual(vint(new Uint8Array([0x81]), 0), { len: 1, val: 1, unknown: false });
  assert.equal(vint(new Uint8Array([0x40, 0x02]), 0).val, 2);
  assert.equal(vint(new Uint8Array([0xff]), 0).unknown, true);
  assert.deepEqual(elHead(new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x84]), 0), { id: 0x1a45dfa3, size: 4, head: 5, unknown: false });
});

test('subtitel ASS bawaan MKV (zlib) dibaca lewat Cues tanpa membaca videonya', async () => {
  const mkv = makeMkv({ bigFont: true });
  const log = [];
  const r = await embeddedSub(reader(mkv, log), mkv.length);
  assert.equal(r.ext, 'ass');
  assert.equal(r.lang, 'eng');
  const cues = parseAss(r.text).cues;
  assert.deepEqual(cues.map((c) => c.text), LINES);
  assert.match(r.text, /Dialogue: 0,0:00:00\.50,0:00:02\.00,Default,,0,0,0,,Hello, my friend\./);
  assert.match(r.text, /Dialogue: 0,0:00:30\.50,0:00:32\.00,Default/);
  const read = log.reduce((a, [, n]) => a + n, 0);
  assert.ok(read < mkv.length * 0.8, `dibaca ${read} dari ${mkv.length}`);
});

test('tanpa Cues subtitel: cluster dijelajahi (file kecil) dan SRT dibuat', async () => {
  const mkv = makeMkv({ withCues: false, zlib: false, codec: 'S_TEXT/UTF8' });
  const r = await embeddedSub(reader(mkv), mkv.length);
  assert.equal(r.ext, 'srt');
  const c = parseTimed(r.text);
  assert.deepEqual(c.map((x) => x.text), LINES);
  assert.deepEqual([c[1].a, c[1].b], [10500, 12000]);
  assert.equal(await embeddedSub(reader(mkv), mkv.length, { walkMax: 1000 }), null); // terlalu besar untuk dijelajahi
});

test('trek Indonesia dikeluarkan utuh (tanpa terjemahan); bukan MKV: tidak ada', async () => {
  const mkv = makeMkv({ lang: 'ind' });
  const r = await embeddedSub(reader(mkv), mkv.length);
  assert.equal(r.indo, true);
  assert.equal(r.lang, 'id');
  assert.equal(r.ext, 'ass');
  const eng = makeMkv();
  assert.equal(await embeddedSub(reader(eng), eng.length, { indoOnly: true }), undefined); // jatah habis: trek asing ditunda
  assert.equal((await embeddedSub(reader(mkv), mkv.length, { indoOnly: true })).indo, true);
  const mp4 = new Uint8Array(2000);
  assert.equal(await embeddedSub(reader(mp4), mp4.length), null);
});

test('pilih trek: Inggris non-forced, gambar (PGS) dilewati', () => {
  const t = (num, codec, lang, extra = {}) => ({ num, type: 0x11, codec, lang, name: '', def: false, forced: false, ...extra });
  assert.equal(chooseTrack([t(3, 'S_HDMV/PGS', 'eng')]), null);
  assert.equal(chooseTrack([t(3, 'S_TEXT/ASS', 'eng', { forced: true, name: 'Signs' }), t(4, 'S_TEXT/ASS', 'eng')]).num, 4);
  assert.equal(chooseTrack([t(3, 'S_TEXT/UTF8', 'jpn'), t(4, 'S_TEXT/UTF8', 'eng')]).num, 4);
  assert.equal(chooseTrack([t(3, 'S_TEXT/UTF8', 'eng'), t(4, 'S_TEXT/UTF8', 'und', { name: 'Bahasa Indonesia' })]).num, 4);
});

import { mkvTracks, hasIndoText } from '../src/mkvsub.js';
test('daftar trek saja: cukup kepala file, tahu ada trek Indonesia atau tidak', async () => {
  const id = makeMkv({ lang: 'ind' }), en = makeMkv();
  const log = [];
  const t = await mkvTracks(reader(id, log), id.length);
  assert.equal(hasIndoText(t), true);
  assert.equal(hasIndoText(await mkvTracks(reader(en), en.length)), false);
  assert.ok(log.reduce((a, [, n]) => a + n, 0) < id.length / 2);
});
