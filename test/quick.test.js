import test from 'node:test';
import assert from 'node:assert/strict';
import { quickPicks, quickWorth } from '../src/quick.js';

const f = (id, e, x = {}) => ({ id, k: 'file', e, ...x });
test('quickPicks: terbaru dulu, buang folder, versi lama, rusak, sampah', () => {
  const items = [f('a', 1), f('b', 5), { id: 'd', k: 'folder', e: 9 }, f('v', 8, { vh: 1 }), f('x', 7, { broken: true }), f('t', 6, { t: 1 }), f('c', 3), f('p', 10)];
  const alive = (it) => it.id !== 'p'; // p ada di folder yang dibuang
  assert.deepEqual(quickPicks(items, alive).map((x) => x.id), ['b', 'c', 'a']);
  assert.deepEqual(quickPicks(items, () => true, 2).map((x) => x.id), ['p', 'b']);
});
test('quickWorth: butuh cukup file', () => {
  assert.equal(quickWorth(3, [1, 2, 3]), false);
  assert.equal(quickWorth(10, [1, 2]), false);
  assert.equal(quickWorth(10, [1, 2, 3]), true);
});
