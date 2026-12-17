import { test } from 'node:test';
import assert from 'node:assert/strict';
import { group, kind, fmt, typesFor, typeFor } from '../src/ui.js';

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
  assert.equal(fmt(1536), '1.5 KB');
  assert.equal(fmt(5 * 1024 ** 3), '5.0 GB');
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
