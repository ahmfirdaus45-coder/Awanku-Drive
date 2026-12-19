import test from 'node:test';
import assert from 'node:assert/strict';
import { groupOf, versionsOf, currentOf, sameNameFiles, replacePatches, restorePatches } from '../src/versions.js';

const map = (...xs) => new Map(xs.map((x) => [x.id, x]));

test('upload nama sama: file lama jadi versi, bintang ikut', () => {
  const cur = { id: 'a', k: 'file', n: 'Laporan.pdf', st: true };
  const r = replacePatches(cur, { id: 'b' });
  assert.deepEqual(r.nu, { vg: 'a', st: true });
  assert.deepEqual(r.cur, { vh: 1, vg: 'a', st: false });
  assert.equal(groupOf({ id: 'b', vg: 'a' }), 'a');
});

test('daftar versi lama dan file yang sedang tampil', () => {
  const a = { id: 'a', k: 'file', vg: 'a', vh: 1, c: 1 };
  const b = { id: 'b', k: 'file', vg: 'a', vh: 1, c: 2 };
  const c = { id: 'c', k: 'file', vg: 'a', c: 3 };
  const x = { id: 'x', k: 'file', c: 4 };
  const m = map(a, b, c, x);
  assert.deepEqual(versionsOf(m, c).map((v) => v.id), ['b', 'a']);
  assert.deepEqual(versionsOf(m, x), []);
  assert.equal(currentOf(m, a), c);
  assert.equal(currentOf(m, c), c);
});

test('pulihkan versi lama: pindah ke folder dan nama file sekarang', () => {
  const cur = { id: 'c', vg: 'a', p: 'f1', n: 'Laporan.pdf', st: false };
  const r = restorePatches(cur, { id: 'a', p: 'lama', n: 'laporan.pdf' });
  assert.deepEqual(r.ver, { vh: 0, vg: 'a', p: 'f1', n: 'Laporan.pdf', t: false });
  assert.deepEqual(r.cur, { vh: 1, vg: 'a', st: false });
});

test('cari nama sama di folder tujuan, abaikan versi lama dan upload rusak', () => {
  const L = [
    { id: '1', k: 'file', n: 'Foto.JPG', p: 'r' },
    { id: '2', k: 'file', n: 'foto.jpg', p: 'r', vh: 1 },
    { id: '3', k: 'file', n: 'b.txt', p: 'r', broken: true },
    { id: '4', k: 'folder', n: 'c', p: 'r' },
    { id: '5', k: 'file', n: 'd.txt', p: 'lain' },
  ];
  const m = sameNameFiles(L, (x) => x.p === 'r');
  assert.deepEqual([...m.keys()], ['foto.jpg']);
  assert.equal(m.get('foto.jpg').id, '1');
});

test('hapus permanen: "Hapus versi ini" benar-benar menghapus versi itu', async () => {
  const { purgeSet } = await import('../src/versions.js');
  const old = { id: 'a', k: 'file', vg: 'a', vh: 1, p: 'f' };
  const cur = { id: 'c', k: 'file', vg: 'a', p: 'f' };
  const m = map(old, cur);
  assert.deepEqual(purgeSet(m, [old], () => []).map((x) => x.id), ['a']);
  // Hapus file: versi lamanya ikut
  assert.deepEqual(purgeSet(m, [cur], () => []).map((x) => x.id).sort(), ['a', 'c']);
  // Hapus folder lama berisi versi yang filenya kini di folder lain: versi dibiarkan
  const fold = { id: 'g', k: 'folder' };
  const left = { id: 'v', k: 'file', vg: 'a', vh: 1, p: 'g' };
  const m2 = map(old, cur, fold, left);
  assert.deepEqual(purgeSet(m2, [fold], () => [left]).map((x) => x.id), ['g']);
});
