import test from 'node:test';
import assert from 'node:assert/strict';
import { addQuery, readQ, writeQ, QHIST_MAX } from '../src/qhist.js';

const mem = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };

test('riwayat pencarian: terbaru di depan, tanpa dobel, dibatasi', () => {
  let L = [];
  L = addQuery(L, 'naruto');
  L = addQuery(L, '  One   Piece ');
  L = addQuery(L, 'NARUTO');
  assert.deepEqual(L, ['NARUTO', 'One Piece']);
  assert.deepEqual(addQuery(L, 'a'), L); // terlalu pendek
  for (let i = 0; i < 20; i++) L = addQuery(L, `kata ${i}`);
  assert.equal(L.length, QHIST_MAX);
  assert.equal(L[0], 'kata 19');
});

test('riwayat pencarian tersimpan dan tahan data rusak', () => {
  const s = mem();
  writeQ(['a b', 'cd'], s);
  assert.deepEqual(readQ(s), ['a b', 'cd']);
  writeQ([], s);
  assert.deepEqual(readQ(s), []);
  s.setItem('awk_qhist', '{rusak');
  assert.deepEqual(readQ(s), []);
  s.setItem('awk_qhist', '[1,"ok"]');
  assert.deepEqual(readQ(s), ['ok']);
});
