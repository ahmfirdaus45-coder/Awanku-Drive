import test from 'node:test';
import assert from 'node:assert/strict';
import { parseTags, parseMoov, coverScore } from '../src/cover.js';

const enc = (s) => [...new TextEncoder().encode(s)];
const be32 = (n) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const ss = (n) => [(n >> 21) & 127, (n >> 14) & 127, (n >> 7) & 127, n & 127];
const PIC = [0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4];

function id3v23() {
  const frame = (id, body) => [...enc(id), ...be32(body.length), 0, 0, ...body];
  const tit = frame('TIT2', [3, ...enc('Lagu Pagi')]);
  const tpe = frame('TPE1', [1, 0xff, 0xfe, ...[...'Ana'].flatMap((c) => [c.charCodeAt(0), 0])]);
  const apic = frame('APIC', [0, ...enc('image/jpeg'), 0, 3, ...enc('sampul'), 0, ...PIC]);
  const body = [...tit, ...tpe, ...apic];
  return new Uint8Array([...enc('ID3'), 3, 0, 0, ...ss(body.length), ...body, 0xff, 0xfb]);
}

test('ID3v2.3: judul, artis UTF-16, sampul', () => {
  const r = parseTags(id3v23());
  assert.equal(r.title, 'Lagu Pagi');
  assert.equal(r.artist, 'Ana');
  assert.equal(r.pic.mime, 'image/jpeg');
  assert.deepEqual([...r.pic.data], PIC);
});

const atom = (type, body) => [...be32(body.length + 8), ...[...type].map((c) => c.charCodeAt(0)), ...body];
const data = (t, payload) => atom('data', [...be32(t), 0, 0, 0, 0, ...payload]);
function moov() {
  const ilst = atom('ilst', [...atom('\u00a9nam', data(1, enc('Judul M4A'))), ...atom('covr', data(14, PIC))]);
  return atom('moov', [...atom('mvhd', [0, 0, 0, 0]), ...atom('udta', atom('meta', [0, 0, 0, 0, ...atom('hdlr', [0, 0]), ...ilst]))]);
}

test('M4A dengan moov di depan', () => {
  const f = new Uint8Array([...atom('ftyp', enc('M4A ')), ...moov(), ...atom('mdat', [1, 2, 3])]);
  const r = parseTags(f);
  assert.equal(r.title, 'Judul M4A');
  assert.equal(r.pic.mime, 'image/png');
  assert.deepEqual([...r.pic.data], PIC);
});

test('M4A dengan moov di belakang: kasih tahu posisinya', () => {
  const ftyp = atom('ftyp', enc('M4A '));
  const mdat = [...be32(5000), ...enc('mdat'), 1, 2, 3];
  const r = parseTags(new Uint8Array([...ftyp, ...mdat]));
  assert.equal(r.moovAt, ftyp.length + 5000);
  assert.equal(parseMoov(new Uint8Array(moov())).title, 'Judul M4A');
});

test('FLAC: komentar Vorbis dan PICTURE', () => {
  const le = (n) => [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255];
  const c = enc('TITLE=Lagu FLAC');
  const vc = [...le(3), ...enc('abc'), ...le(1), ...le(c.length), ...c];
  const mime = enc('image/png');
  const pic = [...be32(3), ...be32(mime.length), ...mime, ...be32(0), ...be32(1), ...be32(1), ...be32(24), ...be32(0), ...be32(PIC.length), ...PIC];
  const blk = (type, last, body) => [(last ? 0x80 : 0) | type, (body.length >> 16) & 255, (body.length >> 8) & 255, body.length & 255, ...body];
  const f = new Uint8Array([...enc('fLaC'), ...blk(0, false, new Array(34).fill(0)), ...blk(4, false, vc), ...blk(6, true, pic)]);
  const r = parseTags(f);
  assert.equal(r.title, 'Lagu FLAC');
  assert.equal(r.pic.mime, 'image/png');
  assert.deepEqual([...r.pic.data], PIC);
});

test('file tanpa tag / rusak tidak melempar', () => {
  assert.deepEqual(parseTags(new Uint8Array(4)), {});
  assert.deepEqual(parseTags(new Uint8Array([...enc('ID3'), 3, 0, 0, 0x7f, 0x7f, 0x7f, 0x7f, 1, 2])), {});
});

test('nama file sampul', () => {
  assert.equal(coverScore('cover.jpg'), 4);
  assert.equal(coverScore('Folder.PNG'), 4);
  assert.equal(coverScore('lagu1.jpg', 'Lagu1'), 5);
  assert.ok(coverScore('album cover 2.webp') > 0);
  assert.equal(coverScore('liburan.jpg'), 0);
  assert.equal(coverScore('cover.mp3'), 0);
});

test('FLAC rusak (panjang komentar raksasa) tidak membuat pembaca macet', () => {
  const le32 = (n) => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255];
  const body = [...le32(0), ...le32(0x7fffffff), ...le32(0x80000000), 0, 0, 0, 0];
  const b = new Uint8Array([...enc('fLaC'), 0x84, 0, 0, body.length, ...body]);
  const t0 = Date.now();
  parseTags(b);
  assert.ok(Date.now() - t0 < 500);
});

test('tagSpan: ID3 dengan sampul besar terbaca utuh setelah dibaca ulang sepanjang tag', async () => {
  const { tagSpan } = await import('../src/cover.js');
  const big = new Array(700 * 1024).fill(7);
  const frame = (id, body) => [...enc(id), ...be32(body.length), 0, 0, ...body];
  const apic = frame('APIC', [0, ...enc('image/jpeg'), 0, 3, 0, ...PIC, ...big]);
  const full = new Uint8Array([...enc('ID3'), 3, 0, 0, ...ss(apic.length), ...apic, 0xff, 0xfb, 1, 2, 3]);
  const head = full.subarray(0, 512 * 1024);
  const need = tagSpan(head);
  assert.equal(need, 10 + apic.length);
  assert.ok(parseTags(head).pic.data.length < PIC.length + big.length); // terpotong kalau hanya 512 KB
  assert.equal(parseTags(full.subarray(0, need)).pic.data.length, PIC.length + big.length);
});

test('tagSpan: FLAC menelusuri blok sampai blok terakhir, bukan format lain = 0', async () => {
  const { tagSpan } = await import('../src/cover.js');
  const blk = (type, len, last) => [(last ? 0x80 : 0) | type, (len >> 16) & 255, (len >> 8) & 255, len & 255, ...new Array(len).fill(0)];
  const b = new Uint8Array([...enc('fLaC'), ...blk(0, 34), ...blk(4, 600000), ...blk(6, 10, true), 9, 9]);
  assert.equal(tagSpan(b.subarray(0, 100)), 4 + 38 + 4 + 600000 + 4); // kepala blok berikutnya
  assert.equal(tagSpan(b), b.length - 2);
  assert.equal(tagSpan(new Uint8Array([1, 2, 3, 4, 5])), 0);
});
