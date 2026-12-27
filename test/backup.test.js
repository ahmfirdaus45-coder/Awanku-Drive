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

import { nextSince, mergePage, staleBackups } from '../src/backup.js';

test('pemindaian berhalaman: halaman penuh lanjut dari detik terakhir, halaman pendek berhenti', () => {
  const page = [M('1', 'a', 1, 10), M('2', 'b', 1, 20), M('3', 'c', 1, 30)];
  assert.equal(nextSince(0, page, 3), 29);
  assert.equal(nextSince(0, page, 5), null);
  // Satu halaman penuh berisi satu detik: lompati detik itu, jangan berputar di tempat
  const same = [M('1', 'a', 1, 30), M('2', 'b', 1, 30)];
  assert.equal(nextSince(29, same, 2), 30);
  assert.equal(nextSince(30, same, 2), null);
});

test('halaman bertumpuk tidak membuat foto dobel', () => {
  const all = [];
  const seen = new Set();
  mergePage(all, [M('1', 'a', 1, 10), M('2', 'b', 1, 20)], seen);
  mergePage(all, [M('2', 'b', 1, 20), M('3', 'c', 1, 30)], seen);
  assert.deepEqual(all.map((x) => x.id), ['1', '2', '3']);
});

test('foto baru tetap ketemu walau ribuan foto lama sudah beres di depan', () => {
  const lib = Array.from({ length: 4500 }, (_, i) => M(String(i), `f${i}.jpg`, 1, i + 1));
  const done = Object.fromEntries(lib.slice(0, 4400).map((m) => [m.id, 1]));
  delete done['5']; // satu foto lama masih antre (upload terputus): penanda tertahan di sini
  const queued = new Set([`camera\n${fileKey('f5.jpg', 1)}`]);
  const scan = (since, limit) => lib.filter((m) => m.added > since).slice(0, limit);
  const media = [], seen = new Set();
  let plan;
  for (let p = 0, at = 0; p < 10 && at != null; p++) {
    const page = scan(at, 2000);
    mergePage(media, page, seen);
    plan = planBackup(media, { since: 0, done }, () => new Set(), queued, 30);
    if (plan.todo.length >= 30) break;
    at = nextSince(at, page, 2000);
  }
  assert.equal(plan.todo[0].id, '4400');
  assert.equal(plan.todo.length, 30);
  assert.ok(plan.upTo < 6); // penanda tetap tidak melewati foto yang belum beres
});

test('upload cadangan yang tertinggal dipilah: buka ulang, coba lagi, atau dibuang', () => {
  const jobs = [
    { type: 'up', bk: true, jobId: 'a', st: 'lost', f: null },
    { type: 'up', bk: true, jobId: 'b', st: 'bad', f: {}, msg: 'Koneksi putus. Bisa dilanjutkan.' },
    { type: 'up', bk: true, jobId: 'c', st: 'bad', f: null, msg: 'File kosong (0 byte)' },
    { type: 'up', bk: true, jobId: 'd', st: 'go', f: {} },
    { type: 'up', bk: true, jobId: 'e', st: 'lost', remote: true },
    { type: 'up', jobId: 'f', st: 'lost' },
    { type: 'up', bk: true, jobId: 'g', st: 'lost', f: null },
  ];
  const tried = new Map([['g', 1000]]);
  const r = staleBackups(jobs, tried, 2000);
  assert.deepEqual(r.reopen.map((j) => j.jobId), ['a']);
  assert.deepEqual(r.retry.map((j) => j.jobId), ['b']);
  assert.deepEqual(r.drop.map((j) => j.jobId), ['c']);
  // Setelah jeda cukup lama, yang tadi dicoba boleh dicoba lagi
  assert.deepEqual(staleBackups(jobs, tried, 1000 + 11 * 60 * 1000).reopen.map((j) => j.jobId), ['a', 'g']);
});
