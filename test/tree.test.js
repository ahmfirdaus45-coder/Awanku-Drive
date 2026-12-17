import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeTree, effectiveParents } from '../src/tree.js';

const M = (...L) => new Map(L.map((x) => [x.id, x]));
const F = (id, p = 'root', extra = {}) => ({ id, k: 'folder', n: id, p, ...extra });
const f = (id, p = 'root', extra = {}) => ({ id, k: 'file', n: id, p, ...extra });

test('pohon biasa', () => {
  const items = M(F('a'), F('b', 'a'), f('x', 'b'), f('y'));
  const t = makeTree(items);
  assert.equal(t.pid(items.get('x')), 'b');
  assert.deepEqual(t.desc('a').map((i) => i.id).sort(), ['b', 'x']);
  assert.deepEqual(t.path('x').map((i) => i.id), ['a', 'b', 'x']);
});

test('induk hilang atau bukan folder: tampil di root', () => {
  const items = M(f('x', 'hilang'), f('y', 'x'));
  const t = makeTree(items);
  assert.equal(t.pid(items.get('x')), 'root');
  assert.equal(t.pid(items.get('y')), 'root');
});

test('siklus dua folder tidak membuat macet dan tidak menghilangkan isi', () => {
  const items = M(F('a', 'b'), F('b', 'a'), f('x', 'a'), F('c', 'c'));
  const eff = effectiveParents(items);
  // tepat satu folder dari siklus a<->b tampil di root, yang lain di dalamnya
  const roots = ['a', 'b'].filter((id) => eff.get(id) === 'root');
  assert.equal(roots.length, 1);
  assert.equal(eff.get('c'), 'root'); // folder yang menunjuk dirinya sendiri
  const t = makeTree(items);
  const all = t.desc(roots[0]).map((i) => i.id).sort();
  assert.deepEqual(all, roots[0] === 'a' ? ['b', 'x'] : ['a', 'x']);
  assert.ok(t.path('x').length <= 3);
});

test('alive: folder induk di sampah', () => {
  const items = M(F('a', 'root', { t: true }), f('x', 'a'), f('y'));
  const t = makeTree(items);
  assert.equal(t.alive(items.get('x')), false);
  assert.equal(t.alive(items.get('y')), true);
});

test('pohon besar dan dalam tetap cepat', () => {
  const L = [F('d0')];
  for (let i = 1; i < 3000; i++) L.push(F('d' + i, 'd' + (i - 1)));
  const items = M(...L);
  const t = makeTree(items);
  assert.equal(t.desc('d0').length, 2999);
});
