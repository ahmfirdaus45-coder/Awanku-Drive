import { test } from 'node:test';
import assert from 'node:assert/strict';
import { otherIds, keysOf, alive, snapshot, mergeRemote, matchReopened, HB_LIMIT, upRec, fromUpRec, parseCmd, cmdText } from '../src/live.js';

test('otherIds mengumpulkan halaman lain, termasuk catatan lama', () => {
  const ids = otherIds(['awk_list', 'awk_jobs', 'awk_jobs:a', 'awk_hb:a', 'awk_live:b', 'awk_hb:me', 'awk_jobs:me', 'awk_cmd:'], 'me');
  assert.deepEqual(ids.sort(), ['', 'a', 'b']);
  assert.deepEqual(keysOf(''), ['awk_jobs']);
  assert.deepEqual(keysOf('a'), ['awk_jobs:a', 'awk_hb:a', 'awk_live:a', 'awk_cmd:a']);
});

test('alive memakai detak dan tanda selesai', () => {
  assert.equal(alive(1000, null, 2000), true);
  assert.equal(alive(1000, null, 1000 + HB_LIMIT + 1), false);
  assert.equal(alive(1000, { done: true }, 2000), false);
  assert.equal(alive(null, null, 2000), false);
});

test('snapshot tidak ikut menyalin transfer milik halaman lain', () => {
  const s = snapshot([
    { jobId: 'x', type: 'up', name: 'a.mp4', size: 10, dest: 'root', st: 'go', p: 0.5, m: { v: 3 }, f: {} },
    { jobId: 'y', remote: 'r', type: 'up', name: 'b', size: 1, st: 'go', p: 0 },
  ]);
  assert.deepEqual(s, [{ jobId: 'x', type: 'up', name: 'a.mp4', size: 10, dest: 'root', st: 'go', p: 0.5, v: 3, msg: '' }]);
});

test('mergeRemote menambah, memperbarui, menghitung yang selesai, dan membuang yang hilang', () => {
  const jobs = [{ jobId: 'mine', st: 'go' }];
  let fin = mergeRemote(jobs, 'r', [
    { jobId: 'a', type: 'up', name: 'a', size: 100, st: 'go', p: 0.2, v: 5 },
    { jobId: 'b', type: 'up', name: 'b', size: 100, st: 'wait', p: 0 },
  ]);
  assert.equal(fin, 0);
  assert.equal(jobs.length, 3);
  const a = jobs.find((j) => j.jobId === 'a');
  assert.equal(a.remote, 'r');
  assert.equal(a.m.v, 5);
  assert.equal(a.m.b, 20);
  fin = mergeRemote(jobs, 'r', [{ jobId: 'a', type: 'up', name: 'a', size: 100, st: 'ok', p: 1 }], new Set());
  assert.equal(fin, 1);
  assert.equal(a.st, 'ok');
  assert.deepEqual(jobs.map((j) => j.jobId), ['mine', 'a']);
  mergeRemote(jobs, 'r', [{ jobId: 'a', st: 'ok' }], new Set(['a']));
  assert.deepEqual(jobs.map((j) => j.jobId), ['mine']);
});

test('matchReopened melanjutkan file yang sama ukurannya saja', () => {
  const a = { st: 'lost', size: 10 }, b = { st: 'lost', size: 20 }, c = { st: 'lost', size: 30 }, d = { st: 'wait', size: 5, f: {} };
  const fa = { size: 10 }, fb = { size: 99 }, fd = { size: 5 };
  const { ok, drop } = matchReopened([a, b, c, d], [fa, fb, null, fd]);
  assert.deepEqual(ok, [[a, fa]]);
  assert.deepEqual(drop, [fb, fd]);
});

test('srcPut menyimpan, mengganti, dan membuang catatan file sumber', async () => {
  const { srcPut } = await import('../src/live.js');
  let r = srcPut(null, 'a', { uri: 'u1', name: 'a', size: 1 });
  assert.deepEqual(Object.keys(r.map), ['a']);
  assert.deepEqual(r.dropped, []);
  r = srcPut(r.map, 'a', { uri: 'u2', name: 'a', size: 1 });
  assert.equal(r.map.a.uri, 'u2');
  assert.deepEqual(r.dropped, ['u1']);
  r = srcPut(r.map, 'b', { uri: 'u2', name: 'b', size: 1 });
  r = srcPut(r.map, 'a', null);
  assert.deepEqual(r.dropped, [], 'uri yang masih dipakai catatan lain tidak dilepas');
  let m = {};
  for (let i = 0; i < 5; i++) { m = srcPut(m, `k${i}`, { uri: `x${i}` }, 3).map; m[`k${i}`].at = i; }
  r = srcPut(m, 'k9', { uri: 'x9' }, 3);
  assert.deepEqual(Object.keys(r.map).sort(), ['k3', 'k4', 'k9']);
});

test('upRec/fromUpRec: tanda cadangan galeri ikut tersimpan supaya tidak diantrekan dobel', () => {
  const f = { uri: 'content://media/external/images/media/7' };
  const bk = upRec({ jobId: 'a', name: 'MVIMG_1.jpg', size: 10, dest: 'd', f, bk: true, gk: '7', gname: 'MVIMG_1.jpg', album: 'Camera' });
  assert.equal(bk.uri, f.uri);
  const j = fromUpRec(JSON.parse(JSON.stringify(bk)));
  assert.equal(j.st, 'lost');
  assert.equal(j.bk, true);
  assert.equal(j.gk, '7');
  assert.equal(j.album, 'Camera');
  assert.equal(j.uri, f.uri);
  const plain = fromUpRec(upRec({ jobId: 'b', name: 'x.pdf', size: 5, dest: 'd', uri: 'content://x' }));
  assert.equal(plain.bk, undefined);
  assert.equal(plain.uri, 'content://x');
  assert.equal(plain.p, 0);
});

test('perintah antar-halaman: batal (bentuk lama), jeda, lanjutkan', () => {
  assert.deepEqual(parseCmd('abc'), { a: 'cancel', id: 'abc' });
  assert.deepEqual(parseCmd('p:abc'), { a: 'pause', id: 'abc' });
  assert.deepEqual(parseCmd('r:abc'), { a: 'resume', id: 'abc' });
  assert.equal(parseCmd(''), null);
  assert.equal(parseCmd(null), null);
  for (const a of ['cancel', 'pause', 'resume']) assert.deepEqual(parseCmd(cmdText(a, 'k1')), { a, id: 'k1' });
});

test('upload yang dijeda tetap dijeda setelah aplikasi dibuka lagi (tidak dilanjutkan otomatis)', () => {
  const resume = { itemId: 'i1', cr: 1, piecesDone: 0, cur: { piece: 0, fileId: '5', done: 'AA' } };
  const r = upRec({ jobId: 'j', name: 'a.mp4', size: 100, dest: 'root', st: 'pause', resume, uri: 'content://x', f: { uri: 'content://x' } });
  assert.equal(r.pz, 1);
  const j = fromUpRec(JSON.parse(JSON.stringify(r)));
  assert.equal(j.st, 'pause');
  assert.equal(j.uri, 'content://x');
  assert.deepEqual(j.resume, resume);
  // yang tidak dijeda tetap "Terputus" seperti dulu, jadi tetap dilanjutkan otomatis
  const r2 = upRec({ jobId: 'k', name: 'b', size: 1, dest: 'root', st: 'go', resume: null, uri: 'content://y' });
  assert.equal(r2.pz, undefined);
  assert.equal(fromUpRec(r2).st, 'lost');
});

test('snapshot dan mergeRemote membawa penanda cadangan galeri', () => {
  const s = snapshot([{ jobId: 'b', type: 'up', name: 'IMG.jpg', size: 9, dest: 'x', st: 'go', bk: 1, gk: 'g1', gname: 'IMG.jpg', album: 'Camera' }]);
  assert.equal(s[0].gk, 'g1');
  const jobs = [];
  mergeRemote(jobs, 'r', s);
  assert.equal(jobs[0].bk, 1);
  assert.equal(jobs[0].album, 'Camera');
  assert.equal(snapshot([{ jobId: 'c', type: 'up', name: 'a', st: 'go' }])[0].bk, undefined);
});

test('fromUpRec: kemajuan upload satu bagian yang setengah jalan tidak tampil 0%', async () => {
  const { sentBytes } = await import('../src/live.js');
  const size = 10 * 512 * 1024;
  const j = fromUpRec({ jobId: 'h', name: 'v.mp4', size, dest: 'd', resume: { itemId: 'i', piecesDone: 0, cur: { piece: 0, done: '0-4' } } });
  assert.equal(j.p, 0.5);
  assert.equal(sentBytes({ piecesDone: 0, cur: { done: '0-9,11' } }, size), size); // tidak lebih dari ukuran file
  assert.equal(fromUpRec({ jobId: 'k', name: 'x', size: 0, dest: 'd' }).p, 0);
});
