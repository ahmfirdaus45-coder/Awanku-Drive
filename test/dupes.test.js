import test from 'node:test';
import assert from 'node:assert/strict';
import { dupeName, findDupes } from '../src/stats.js';

test('nama dasar duplikat', () => {
  assert.equal(dupeName('Foto (1).JPG'), 'foto.jpg');
  assert.equal(dupeName('laporan - Salinan.pdf'), 'laporan.pdf');
  assert.equal(dupeName('laporan - Salinan (2).pdf'), 'laporan.pdf');
  assert.equal(dupeName('Copy of lagu.mp3'), 'lagu.mp3');
  assert.equal(dupeName('Episode (2019).mkv'), 'episode.mkv');
  assert.equal(dupeName('README'), 'readme');
});

test('cari duplikat: nama dasar + ukuran, sarankan simpan yang asli', () => {
  const alive = (x) => !x.t;
  const L = [
    { id: 'a', k: 'file', n: 'foto (1).jpg', s: 100, c: 1 },
    { id: 'b', k: 'file', n: 'foto.jpg', s: 100, c: 5 },
    { id: 'c', k: 'file', n: 'foto.jpg', s: 101, c: 2 },
    { id: 'd', k: 'file', n: 'film.mkv', s: 5000, c: 1 },
    { id: 'e', k: 'file', n: 'film.mkv', s: 5000, c: 2, t: true },
    { id: 'f', k: 'file', n: 'film.mkv', s: 5000, c: 3, st: true },
    { id: 'g', k: 'file', n: 'kosong.txt', s: 0 },
    { id: 'h', k: 'file', n: 'kosong.txt', s: 0 },
  ];
  const r = findDupes(L, alive);
  assert.equal(r.length, 2);
  assert.deepEqual(r[0].items.map((x) => x.id), ['f', 'd']);
  assert.equal(r[0].keep.id, 'f');
  assert.deepEqual(r[1].items.map((x) => x.id), ['b', 'a']);
});
