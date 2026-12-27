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

test('akses cepat: file yang baru dibuka ikut naik', async () => {
  const { quickWhen, noteOpened } = await import('../src/quick.js');
  const items = [f('a', 100), f('b', 200), f('c', 300)];
  assert.deepEqual(quickPicks(items, () => true, 8, { a: 500 }).map((x) => x.id), ['a', 'c', 'b']);
  const now = new Date(2026, 11, 19, 12).getTime();
  const day = (t) => 'tgl' + t;
  assert.equal(quickWhen(f('a', 1), { a: now - 3600e3 }, day, now), 'Kamu buka hari ini');
  assert.equal(quickWhen(f('a', 1), { a: now - 24 * 3600e3 }, day, now), 'Kamu buka kemarin');
  assert.equal(quickWhen(f('a', now), { a: 5 }, day, now), 'Diubah hari ini');
  assert.equal(quickWhen(f('a', now - 20 * 3600e3), {}, day, now), 'Diubah kemarin');
  assert.equal(quickWhen(f('a', now - 3 * 86400e3), {}, day, now), 'tgl' + (now - 3 * 86400e3));
  let log = {};
  for (let i = 0; i < 70; i++) log = noteOpened(log, 'x' + i, i);
  assert.equal(Object.keys(log).length, 60);
  assert.ok(!('x0' in log) && 'x69' in log);
});

import { quickHidden } from '../src/quick.js';

test('isi folder AniDrive tidak muncul di Akses cepat', () => {
  const F = {
    app: { id: 'app', k: 'folder', n: 'Aplikasi', p: 'root' },
    ani: { id: 'ani', k: 'folder', n: 'AniDrive', p: 'app' },
    data: { id: 'data', k: 'folder', n: 'AniDrive Data', p: 'ani' },
    anime: { id: 'anime', k: 'folder', n: 'Anime', p: 'ani' },
    foto: { id: 'foto', k: 'folder', n: 'Foto', p: 'root' },
  };
  const up = (x) => (x.p && x.p !== 'root' ? F[x.p] : null);
  const now = Date.now();
  const files = [
    { id: 'a', k: 'file', n: 'anidrive-state.json', p: 'data', e: now },
    { id: 'b', k: 'file', n: 'ep1.mkv', p: 'anime', e: now - 1 },
    { id: 'c', k: 'file', n: 'Screenshot.jpg', p: 'foto', e: now - 2 },
    { id: 'd', k: 'file', n: 'anidrive-state-2.json', p: 'root', e: now - 3 },
    { id: 'e', k: 'file', n: 'catatan.txt', p: 'app', e: now - 4 },
  ];
  const memo = new Map();
  const picks = quickPicks(files, () => true, 8, {}, (it) => quickHidden(it, up, memo));
  assert.deepEqual(picks.map((x) => x.id), ['c', 'e']);
});
