import test from 'node:test';
import assert from 'node:assert/strict';
import { sniffExt, nameWithExt, hasKnownExt, stripKnownExt, guessMime } from '../src/mime.js';
import { sameName } from '../server/drive.js';
import { jobView } from '../src/jobs.js';

const B = (...a) => new Uint8Array(a.flat());
const S = (s) => [...s].map((c) => c.charCodeAt(0));

test('ekstensi dikenali dari isi file', () => {
  assert.equal(sniffExt(B([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x82, 0x88], S('matroska'))), 'mkv');
  assert.equal(sniffExt(B([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x82, 0x84], S('webm'))), 'webm');
  assert.equal(sniffExt(B([0, 0, 0, 0x20], S('ftypisom'), [0, 0, 2, 0])), 'mp4');
  assert.equal(sniffExt(B([0, 0, 0, 0x14], S('ftypqt  '), [0, 0, 0, 0])), 'mov');
  assert.equal(sniffExt(B([0, 0, 0, 0x18], S('ftypheic'), [0, 0, 0, 0])), 'heic');
  assert.equal(sniffExt(B([0xff, 0xd8, 0xff, 0xe0, 0, 0x10])), 'jpg');
  assert.equal(sniffExt(B([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), 'png');
  assert.equal(sniffExt(B(S('GIF89a'))), 'gif');
  assert.equal(sniffExt(B(S('RIFF'), [0, 0, 0, 0], S('WEBPVP8 '))), 'webp');
  assert.equal(sniffExt(B(S('RIFF'), [0, 0, 0, 0], S('AVI LIST'))), 'avi');
  assert.equal(sniffExt(B(S('%PDF-1.7'))), 'pdf');
  assert.equal(sniffExt(B(S('ID3'), [4, 0, 0])), 'mp3');
  assert.equal(sniffExt(B([0xff, 0xfb, 0x90, 0x64])), 'mp3');
  assert.equal(sniffExt(B(S('Rar!'), [0x1a, 7, 1, 0])), 'rar');
  assert.equal(sniffExt(B([0x50, 0x4b, 3, 4], S('....AndroidManifest.xml'))), 'apk');
  assert.equal(sniffExt(B([0x50, 0x4b, 3, 4], S('....word/document.xml'))), 'docx');
  assert.equal(sniffExt(B([0x50, 0x4b, 3, 4], S('....foto.jpg'))), 'zip');
  const ts = new Uint8Array(400); ts[0] = ts[188] = ts[376] = 0x47;
  assert.equal(sniffExt(ts), 'ts');
  assert.equal(sniffExt(B(S('halo dunia, ini teks biasa'))), '');
  assert.equal(sniffExt(B([1, 2])), '');
});

test('nama diberi ekstensi hanya kalau belum punya', () => {
  const mkv = B([0x1a, 0x45, 0xdf, 0xa3], S('matroska'));
  assert.equal(nameWithExt('Episode 1', mkv), 'Episode 1.mkv');
  assert.equal(nameWithExt('Episode 1.mkv', mkv), 'Episode 1.mkv');
  assert.equal(nameWithExt('Film.mp4', mkv), 'Film.mp4'); // ekstensi yang ada tidak diganti
  assert.equal(nameWithExt('Ep. 12', mkv), 'Ep. 12.mkv'); // "12" bukan ekstensi
  assert.equal(nameWithExt('Catatan', B(S('teks biasa'))), 'Catatan');
  assert.equal(guessMime(nameWithExt('Episode 1', mkv)), 'video/x-matroska');
  assert.ok(hasKnownExt('a.JPG') && !hasKnownExt('Vol. 2') && !hasKnownExt('film.part001'));
  assert.equal(stripKnownExt('Episode 1.mkv'), 'Episode 1');
});

test('file lama tanpa ekstensi dikenali sama dengan nama barunya (tidak diunggah dobel)', () => {
  assert.ok(sameName('episode 1', 'episode 1.mkv'));
  assert.ok(sameName('episode 1.mkv', 'episode 1'));
  assert.ok(sameName('a.mp4', 'a.mp4'));
  assert.ok(!sameName('a.mp4', 'a.mkv'));
  assert.ok(!sameName('episode 1', 'episode 10.mkv'));
});

test('kartu tidak menampilkan kabar run lama saat server baru menyala', () => {
  const now = Date.now();
  const j = { st: 'jalan', ft: 419, fd: 4, bd: 485e6, bt: 252e9, nq: 33, upd: now - 4 * 60000, cur: { n: 'Melanjutkan di sesi server berikutnya…', ph: 'tunggu' } };
  const v = jobView(j, now, now - 3 * 60000);
  assert.ok(v.boot);
  assert.match(v.line, /bersiap/);
  assert.equal(v.speed, 0);
  // Begitu run baru mengirim kabar, keadaannya yang ditampilkan
  const v2 = jobView({ ...j, upd: now - 2000, cur: { n: 'Episode 2', ph: 'unduh', b: 1e6, s: 1.4e9 } }, now, now - 3 * 60000);
  assert.ok(!v2.boot);
  assert.equal(v2.line, 'Mengambil Episode 2');
});

test('rincian pemindahan: masuk, ditahan batas Google, gagal, sisa', () => {
  const now = Date.now();
  const v = jobView({ st: 'jalan', ft: 419, fd: 4, bd: 485e6, bt: 252e9, nq: 33, nx: 1, sk: 0, ra: now + 3600e3, upd: now }, now);
  assert.deepEqual(v.parts, { ok: 4, okB: 485e6, held: 33, heldAt: now + 3600e3, fail: 1, skip: 0, left: 381 });
  assert.equal(v.files, '38/419 file diproses');
});

test('ZIP biasa berisi folder password/ atau keyword/ tidak dikira dokumen Office', () => {
  assert.equal(sniffExt(B([0x50, 0x4b, 3, 4], S('....password/rahasia.txt'))), 'zip');
  assert.equal(sniffExt(B([0x50, 0x4b, 3, 4], S('....keyword/xl/ppt/a.txt'))), 'zip');
  assert.equal(sniffExt(B([0x50, 0x4b, 3, 4], S('....[Content_Types].xml....xl/styles.xml'))), 'xlsx');
});

test('nama tanpa titik bukan ekstensi, jenis tambahan dikenali', () => {
  assert.equal(guessMime('mp4'), 'application/octet-stream');
  assert.equal(guessMime('lagu.AAC'), 'audio/aac');
  assert.equal(guessMime('ikon.svg'), 'image/svg+xml');
  assert.equal(guessMime('a.vtt'), 'text/vtt');
});
