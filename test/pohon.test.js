import test from 'node:test';
import assert from 'node:assert/strict';
import { folderTree } from '../server/claude.js';

test('susunan satu kategori AniDrive: jalur saja, sampah dan kategori lain tidak ikut', () => {
  const d = (id, n, p, t) => ({ id, n, p, t, k: 'folder' }), f = (id, n, p, x = {}) => ({ id, n, p, s: 5, m: 'audio/mpeg', k: 'file', ...x });
  const T = folderTree([
    d('a', 'AniDrive', 'root'), d('b', 'ASMR ', 'a'), d('c', 'Karya', 'b'), d('e', 'mp3', 'c'), d('z', 'Lama', 'b', 1), d('n', 'Anime', 'a'), d('q', 'ASMR', 'root'),
    f(1, '01.mp3', 'e'), f(2, 'x.mp3', 'z'), f(3, 'y.mkv', 'n'), f(4, 'lepas.mp3', 'b'), f(5, 'rusak.mp3', 'b', { broken: true }), f(6, 'luar.mp3', 'q'),
  ], 'asmr');
  assert.deepEqual(T.dirs, ['Karya', 'Karya/mp3']);
  assert.deepEqual(T.files.map((x) => x.p), ['Karya/mp3/01.mp3', 'lepas.mp3']);
});
