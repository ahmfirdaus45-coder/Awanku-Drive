import test from 'node:test';
import assert from 'node:assert/strict';
import { slotAfter, retryShown, stillWaiting } from '../server/slot.js';
import { overdueWait } from '../src/jobs.js';

const T = (s) => Date.parse(s);
const MIN = 60 * 1000;

test('jadwal berkala jatuh di menit ke-23 tiap 6 jam (UTC)', () => {
  assert.equal(slotAfter(T('2026-12-18T04:25:00Z')), T('2026-12-18T06:23:00Z'));
  assert.equal(slotAfter(T('2026-12-18T06:23:00Z')), T('2026-12-18T06:23:00Z'));
  assert.equal(slotAfter(T('2026-12-18T19:00:00Z')), T('2026-12-19T00:23:00Z'));
});

test('waktu dicoba lagi yang ditampilkan ikut jadwal berikutnya, bukan akhir jeda tunggu', () => {
  // Kasus 18 Des: jeda habis 04:22 UTC (11.22 WIB), padahal server baru jalan di jadwal 06:23 UTC
  assert.equal(retryShown(T('2026-12-18T04:22:00Z')), T('2026-12-18T06:33:00Z'));
  // Jeda habis tepat sebelum jadwal: jadwal itu sudah boleh mencoba (toleransi 15 menit)
  assert.equal(retryShown(T('2026-12-18T06:30:00Z')), T('2026-12-18T06:33:00Z'));
});

test('catatan yang masih menunggu dilewati sampai jedanya hampir habis', () => {
  const now = T('2026-12-18T06:25:00Z');
  assert.equal(stillWaiting({ rr: T('2026-12-18T06:30:00Z'), ra: T('2026-12-18T06:33:00Z') }, now), false);
  assert.equal(stillWaiting({ rr: T('2026-12-18T08:00:00Z') }, now), true);
  assert.equal(stillWaiting({ ra: T('2026-12-18T06:35:00Z') }, now), false); // catatan lama tanpa rr
  assert.equal(stillWaiting({}, now), false);
  // Login Google baru disambungkan: yang ditahan saat tanpa login langsung boleh dicoba, yang ditahan saat sudah login tetap menunggu
  assert.equal(stillWaiting({ rr: T('2026-12-18T08:00:00Z') }, now, true), false);
  assert.equal(stillWaiting({ rr: T('2026-12-18T08:00:00Z'), qg: 1 }, now, true), true);
  assert.equal(stillWaiting({ rr: T('2026-12-18T08:00:00Z'), qg: 0 }, now, false), true);
});

test('aplikasi menjalankan server hanya kalau semua yang tertunda sudah lewat waktunya', () => {
  const now = T('2026-12-18T08:00:00Z');
  const late = { st: 'jalan', ra: now - 30 * MIN, upd: now - 5 * 60 * MIN };
  assert.equal(overdueWait([late], now), true);
  assert.equal(overdueWait([late, { st: 'selesai' }], now), true);
  assert.equal(overdueWait([{ ...late, ra: now + 10 * MIN }], now), false); // belum waktunya
  assert.equal(overdueWait([{ ...late, upd: now - MIN }], now), false); // server masih memberi kabar
  assert.equal(overdueWait([late, { st: 'antre' }], now), false); // antrean baru diurus jalur biasa
  assert.equal(overdueWait([], now), false);
});

test('pemutus batas unduhan: berhenti meminta ke sumber yang membatasi, tetap mencoba sesekali', async () => {
  const { quotaBreaker } = await import('../server/slot.js');
  const b = quotaBreaker({ after: 3, probe: 4 });
  for (let i = 0; i < 3; i++) { assert.equal(b.skip(`g:${i}`), false); b.quota(`g:${i}`); }
  assert.equal(b.open('g:x'), true);
  // Sumber lain tidak ikut tertahan
  assert.equal(b.skip('mega:1'), false);
  const tried = [];
  for (let i = 3; i < 15; i++) if (!b.skip(`g:${i}`)) tried.push(i);
  assert.deepEqual(tried, [6, 10, 14]); // tiap file ke-4 dicoba
  b.ok('g:14');
  assert.equal(b.open('g:15'), false);
  assert.equal(b.skip('g:15'), false);
});
