import { test } from 'node:test';
import assert from 'node:assert/strict';
import { slots, progressWatch, watchJob, retry, sentError } from '../src/tdguard.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const never = () => new Promise(() => {});

test('slot upload native: maksimal 3, dilepas lagi', () => {
  const s = slots(3);
  assert.ok(s.take() && s.take() && s.take());
  assert.equal(s.take(), false, 'yang keempat lewat cara lama');
  s.free();
  assert.ok(s.take());
  s.free(); s.free(); s.free(); s.free();
  assert.equal(s.used, 0, 'tidak pernah minus');
});

test('kemajuan: macet hanya kalau angka tidak bertambah', () => {
  let t = 0;
  const w = progressWatch(100, () => t);
  t = 90; w.seen(0);
  t = 150; assert.equal(w.stalled(), false, 'event pertama dihitung kemajuan');
  w.seen(0);
  t = 189; assert.equal(w.stalled(), false);
  t = 190; assert.equal(w.stalled(), true, 'event dengan angka sama bukan kemajuan');
  w.seen(10);
  assert.equal(w.stalled(), false);
  assert.equal(w.done, 10);
});

test('job selesai biasa: hasilnya diteruskan, cancel tidak dipanggil', async () => {
  let cancelled = 0;
  const v = await watchJob(wait(20).then(() => 7), { why: () => null, cancel: () => cancelled++, tick: 5, grace: 5 });
  assert.equal(v, 7);
  assert.equal(cancelled, 0);
});

test('job gagal biasa: galatnya diteruskan apa adanya', async () => {
  await assert.rejects(watchJob(Promise.reject(new Error('CANCELLED')), { why: () => null, cancel() {}, tick: 5 }), /CANCELLED/);
});

test('job macet: dibatalkan lalu ditolak dengan alasan penjaga', async () => {
  let cancelled = 0;
  await assert.rejects(
    watchJob(never(), { why: () => new Error('macet'), cancel: () => cancelled++, tick: 5, grace: 10 }),
    /macet/,
  );
  assert.equal(cancelled, 1);
});

test('job macet yang ternyata selesai saat dibatalkan: hasilnya tetap dipakai (tidak diunggah ulang)', async () => {
  let done;
  const job = new Promise((r) => { done = r; });
  const p = watchJob(job, { why: () => new Error('macet'), cancel: () => setTimeout(() => done({ msgId: 5 }), 2), tick: 5, grace: 50 });
  assert.deepEqual(await p, { msgId: 5 });
});

test('job macet yang ditolak Java (CANCELLED) memakai alasan penjaga, bukan CANCELLED', async () => {
  let fail;
  const job = new Promise((_, r) => { fail = r; });
  job.catch(() => {});
  const p = watchJob(job, { why: () => sentError('mungkin terkirim'), cancel: () => fail(new Error('CANCELLED')), tick: 5, grace: 50 });
  await assert.rejects(p, (e) => e.sent === true && !/CANCELLED/.test(e.message));
});

test('coba ulang: berhasil di percobaan ketiga', async () => {
  let n = 0;
  const v = await retry(async () => { if (++n < 3) throw new Error('x'); return 'ok'; }, { wait: async () => {} });
  assert.equal(v, 'ok');
  assert.equal(n, 3);
});

test('coba ulang: galat terakhir dilempar setelah habis', async () => {
  let n = 0;
  await assert.rejects(retry(async () => { throw new Error(`gagal ${++n}`); }, { tries: 4, wait: async () => {} }), /gagal 4/);
});

test('galat terkirim bertanda sent dan membawa sebabnya', () => {
  const c = new Error('db');
  const e = sentError('sudah terkirim', c);
  assert.equal(e.sent, true);
  assert.equal(e.cause, c);
});
