import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canEditText, noteName, nameFromText, NOTE_MAX } from '../src/note.js';

test('noteName: tambah .txt, buang karakter terlarang', () => {
  assert.equal(noteName(''), 'Catatan tanpa judul.txt');
  assert.equal(noteName('Belanja  minggu'), 'Belanja minggu.txt');
  assert.equal(noteName('ide.md'), 'ide.md');
  assert.equal(noteName('a/b:c'), 'a b c.txt');
});

test('noteName: judul angka bertitik tetap .txt supaya bisa diubah lagi', () => {
  for (const t of ['Harga 10.000', 'Rapat 25.12', 'Versi 1.2', 'foto.jpg', 'laporan.pdf']) {
    const n = noteName(t);
    assert.equal(n, t + '.txt');
    assert.ok(canEditText({ k: 'file', n, s: 10 }));
  }
  assert.equal(noteName('data.JSON'), 'data.JSON');
  assert.equal(noteName('.md'), '.md.txt');
});

test('nameFromText: baris pertama yang berisi', () => {
  assert.equal(nameFromText('\n\n  # Daftar tugas  \nisi'), 'Daftar tugas');
  assert.equal(nameFromText(''), '');
  assert.equal(nameFromText('x'.repeat(100)).length, 60);
});

test('canEditText', () => {
  const f = (n, x = {}) => ({ k: 'file', n, s: 10, ...x });
  assert.ok(canEditText(f('a.txt')));
  assert.ok(canEditText(f('Ep 1.SRT')));
  assert.ok(!canEditText(f('a.pdf')));
  assert.ok(!canEditText(f('a.txt', { s: NOTE_MAX + 1 })));
  assert.ok(!canEditText(f('a.txt', { t: 1 })));
  assert.ok(!canEditText(f('a.txt', { vh: 'x' })));
  assert.ok(!canEditText({ k: 'folder', n: 'a.txt' }));
});
