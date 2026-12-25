import test from 'node:test';
import assert from 'node:assert/strict';
import { planBackup, fileKey, albumName, markDone, noteOpenFails } from '../src/backup.js';

const M = (id, name, size, added, bucket = 'b1', album = 'Camera') => ({ id, name, size, added, bucket, album });

test('lewati file lama, album lain, dan yang sudah selesai', () => {
  const media = [M('1', 'a.jpg', 10, 5), M('2', 'b.jpg', 10, 50), M('3', 'c.jpg', 10, 60, 'b2', 'WA'), M('4', 'd.jpg', 10, 70)];
  const r = planBackup(media, { since: 10, buckets: ['b1'], done: { 4: 1 } }, () => new Set());
  assert.deepEqual(r.todo.map((x) => x.id), ['2']);
});

test('file yang sudah ada di folder album dianggap selesai', () => {
  const media = [M('1', 'IMG.jpg', 99, 1), M('2', 'new.jpg', 5, 2)];
  const have = (a) => (a === 'Camera' ? new Set([fileKey('img.JPG', 99)]) : new Set());
  const r = planBackup(media, { since: 0, buckets: null, done: {} }, have);
  assert.deepEqual(r.dupes, ['1']);
  assert.deepEqual(r.todo.map((x) => x.id), ['2']);
});

test('tidak antre dua kali dan dibatasi jumlahnya', () => {
  const media = Array.from({ length: 10 }, (_, i) => M(String(i), `f${i}.jpg`, 1, i));
  const queued = new Set([`camera\n${fileKey('f0.jpg', 1)}`]);
  const r = planBackup(media, { since: 0, done: {} }, () => new Set(), queued, 3);
  assert.deepEqual(r.todo.map((x) => x.id), ['1', '2', '3']);
});

test('nama album aman', () => {
  assert.equal(albumName(''), 'Lainnya');
  assert.equal(albumName('A/B'), 'A B');
});

test('catatan selesai dibatasi', () => {
  const d = markDone({ a: 1, b: 1 }, ['c', 'd'], 3);
  assert.deepEqual(Object.keys(d), ['b', 'c', 'd']);
});

test('batas pemindaian maju hanya melewati yang sudah beres', () => {
  const media = [M('1', 'a', 1, 10), M('2', 'b', 1, 20), M('3', 'c', 1, 30), M('4', 'd', 1, 40)];
  const r = planBackup(media, { since: 0, done: { 1: 1, 2: 1, 4: 1 } }, () => new Set());
  assert.equal(r.upTo, 19);
  assert.deepEqual(r.todo.map((x) => x.id), ['3']);
  const all = planBackup(media, { since: 0, done: { 1: 1, 2: 1, 3: 1, 4: 1 } }, () => new Set());
  assert.equal(all.upTo, 39);
});

test('file yang terus gagal dibuka dilewati setelah 3 kali, yang berhasil dihapus dari hitungan', () => {
  let r = noteOpenFails({}, ['a', 'b']);
  assert.deepEqual(r, { fail: { a: 1, b: 1 }, skip: [] });
  r = noteOpenFails(r.fail, ['a'], ['b']);
  assert.deepEqual(r, { fail: { a: 2 }, skip: [] });
  r = noteOpenFails(r.fail, ['a']);
  assert.deepEqual(r, { fail: {}, skip: ['a'] });
});

test('file yang dilewati tidak menahan batas pemindaian lagi', () => {
  const media = [M('1', 'rusak', 1, 10), M('2', 'b', 1, 20)];
  const before = planBackup(media, { since: 0, done: {} }, () => new Set());
  assert.equal(before.upTo, 0);
  const { skip } = noteOpenFails({ 1: 2 }, ['1']);
  const after = planBackup(media, { since: 0, done: markDone({}, skip) }, () => new Set());
  assert.equal(after.upTo, 9); // maju melewati file rusak, berhenti di foto yang belum diunggah
  assert.deepEqual(after.todo.map((x) => x.id), ['2']);
});
