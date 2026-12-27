import { test } from 'node:test';
import assert from 'node:assert/strict';
import { group, kind, fmt, typesFor, typeFor, nextOf } from '../src/ui.js';

test('kelompok jenis file', () => {
  assert.equal(group({ k: 'folder', n: 'A' }), 'folder');
  assert.equal(group({ k: 'file', n: 'a.jpg', m: 'image/jpeg' }), 'image');
  assert.equal(group({ k: 'file', n: 'film.mkv', m: 'video/x-matroska' }), 'video');
  assert.equal(group({ k: 'file', n: 'lagu.mp3', m: 'audio/mpeg' }), 'audio');
  assert.equal(group({ k: 'file', n: 'skripsi.docx', m: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }), 'doc');
  assert.equal(group({ k: 'file', n: 'Data.XLSX', m: 'application/octet-stream' }), 'doc');
  assert.equal(group({ k: 'file', n: 'a.pdf', m: 'application/pdf' }), 'doc');
  assert.equal(group({ k: 'file', n: 'a.zip', m: 'application/zip' }), 'archive');
  assert.equal(group({ k: 'file', n: 'app.apk', m: 'application/vnd.android.package-archive' }), 'other');
});

test('format ukuran', () => {
  assert.equal(fmt(0), '0 B');
  assert.equal(fmt(1536), '1,5 KB');
  assert.equal(fmt(5 * 1024 ** 3), '5,0 GB');
  assert.equal(fmt(733.4521), '733 B');
  assert.equal(fmt(NaN), '');
  assert.equal(fmt(1048575), '1,0 MB');
  assert.equal(fmt(1023.7), '1,0 KB');
  assert.equal(kind({ k: 'file', n: 'x.srt' }), 'text');
});

test('saringan jenis ikut pindah tab hanya kalau chipnya ada', () => {
  assert.ok(!typesFor('recent').some((g) => g[0] === 'folder'));
  assert.ok(typesFor('home').some((g) => g[0] === 'folder'));
  assert.equal(typeFor('folder', 'recent'), '');
  assert.equal(typeFor('folder', 'home'), 'folder');
  assert.equal(typeFor('image', 'recent'), 'image');
  assert.equal(typeFor('', 'star'), '');
});

test('episode berikutnya: video pertama sesudah yang sedang diputar', () => {
  const L = [{ n: 'Episode 1.mkv' }, { n: 'cover.jpg' }, { n: 'Episode 2.mkv' }, { n: 'Episode 3.mkv' }];
  const vid = (x) => kind({ k: 'file', n: x.n }) === 'video';
  assert.equal(nextOf(L, 0, vid).n, 'Episode 2.mkv');
  assert.equal(nextOf(L, 2, vid).n, 'Episode 3.mkv');
  assert.equal(nextOf(L, 3, vid), null);
});

test('jenis ikon kartu: Word, Excel, PowerPoint, kode, APK', async () => {
  const { look } = await import('../src/ui.js');
  const f = (n, m = '') => look({ k: 'file', n, m });
  assert.equal(f('Laporan.docx'), 'doc');
  assert.equal(f('Anggaran.XLSX'), 'sheet');
  assert.equal(f('data.csv', 'text/csv'), 'sheet');
  assert.equal(f('Slide.pptx'), 'slide');
  assert.equal(f('app.apk'), 'apk');
  assert.equal(f('main.py'), 'code');
  assert.equal(f('catatan.txt', 'text/plain'), 'text');
  assert.equal(f('foto.jpg', 'image/jpeg'), 'image');
  assert.equal(f('buku.pdf', 'application/pdf'), 'pdf');
  assert.equal(look({ k: 'folder', n: 'a.docx' }), 'folder');
});

test('nama jenis yang mudah dibaca untuk Detail', async () => {
  const { typeName } = await import('../src/ui.js');
  assert.equal(typeName({ k: 'folder', n: 'A' }), 'Folder');
  assert.equal(typeName({ k: 'file', n: 'Anggaran.xlsx', m: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), 'Spreadsheet Excel');
  assert.equal(typeName({ k: 'file', n: 'foto.jpg', m: 'image/jpeg' }), 'Gambar JPG');
  assert.equal(typeName({ k: 'file', n: 'film.mkv', m: '' }), 'Video MKV');
  assert.equal(typeName({ k: 'file', n: 'buku.pdf', m: 'application/pdf' }), 'Dokumen PDF');
  assert.equal(typeName({ k: 'file', n: 'tanpa-ekstensi', m: '' }), 'File');
  assert.equal(typeName({ k: 'file', n: 'app.apk', m: '' }), 'Aplikasi Android APK');
});

test('EPUB dihitung dokumen, bukan arsip', () => {
  assert.equal(kind({ k: 'file', n: 'buku.epub', m: 'application/epub+zip' }), 'file');
  assert.equal(kind({ k: 'file', n: 'a.zip', m: 'application/zip' }), 'archive');
});
