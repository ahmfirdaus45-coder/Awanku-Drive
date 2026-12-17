import { test } from 'node:test';
import assert from 'node:assert/strict';
import { summarize, folderStats } from '../src/stats.js';

const L = [
  { k: 'folder', n: 'A' },
  { k: 'file', n: 'a.jpg', m: 'image/jpeg', s: 100 },
  { k: 'file', n: 'b.mp4', m: 'video/mp4', s: 900 },
  { k: 'file', n: 'c.pdf', m: 'application/pdf', s: 50, t: true },
  { k: 'file', n: 'd.png', m: 'image/png', s: 300 },
];

test('summarize memisahkan sampah dan mengelompokkan jenis', () => {
  const r = summarize(L, (it) => !it.t, 2);
  assert.equal(r.used, 1350);
  assert.equal(r.files, 4);
  assert.equal(r.trash, 50);
  assert.equal(r.trashFiles, 1);
  assert.deepEqual(r.groups, [['video', 900, 1], ['image', 400, 2]]);
  assert.deepEqual(r.biggest.map((x) => x.n), ['b.mp4', 'd.png']);
});

test('folderStats tidak menghitung isi sampah', () => {
  assert.deepEqual(folderStats(L), { folders: 1, files: 3, bytes: 1300 });
});
