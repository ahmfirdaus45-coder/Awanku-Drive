import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isNewer, shouldOffer, dueAuto, progressText, SNOOZE } from '../src/updver.js';
import { pickRelease, cleanNotes } from '../api/update.js';

test('versi baru hanya kalau nomor build lebih besar', () => {
  assert.equal(isNewer({ code: 50 }, 49), true);
  assert.equal(isNewer({ code: 49 }, 49), false);
  assert.equal(isNewer({ code: 40 }, 49), false);
  assert.equal(isNewer(null, 49), false);
  assert.equal(isNewer({ code: 'x' }, 49), false);
});

test('"Nanti" menunda versi yang sama, tapi versi lebih baru tetap ditawarkan', () => {
  const now = 1_000_000;
  const skip = { code: 50, until: now + SNOOZE };
  assert.equal(shouldOffer({ code: 50 }, 49, { skip, now }), false);
  assert.equal(shouldOffer({ code: 51 }, 49, { skip, now }), true);
  assert.equal(shouldOffer({ code: 50 }, 49, { skip, now: now + SNOOZE + 1 }), true);
  // Dari tombol "Periksa pembaruan": selalu tampil
  assert.equal(shouldOffer({ code: 50 }, 49, { skip, now, manual: true }), true);
  assert.equal(shouldOffer({ code: 49 }, 49, { manual: true }), false);
});

test('cek otomatis tidak terlalu sering', () => {
  assert.equal(dueAuto(0, 5), true);
  assert.equal(dueAuto(1000, 1000 + 3600e3), false);
  assert.equal(dueAuto(1000, 1000 + 6 * 3600e3), true);
});

test('teks progres unduhan', () => {
  assert.match(progressText(0, 0), /Memulai/);
  assert.match(progressText(2202009, 5395607), /^2,1 MB dari 5,1 MB · 40%$/);
  assert.match(progressText(5395607, 5395607), /100%$/);
});

test('rilis GitHub dibaca jadi info versi', () => {
  const rel = {
    tag_name: 'v1.0.52', published_at: '2026-12-18T01:00:00Z',
    body: 'Fitur baru\n\nAPK otomatis dari commit 20ec0adf9a53f547f1fb5a7f9f35288dd499f84d. Unduh AwankuDrive.apk lalu pasang di HP.',
    assets: [{ id: 1, name: 'lain.txt', size: 3 }, { id: 9, name: 'AwankuDrive.apk', size: 5395607 }],
  };
  assert.deepEqual(pickRelease(rel), { version: '1.0.52', code: 52, notes: 'Fitur baru', date: '2026-12-18T01:00:00Z', size: 5395607, assetId: 9 });
  assert.equal(pickRelease({ ...rel, assets: [] }), null);
  assert.equal(pickRelease({ ...rel, tag_name: 'nightly' }), null);
  assert.equal(pickRelease({ ...rel, prerelease: true }), null);
});

test('catatan rilis dibersihkan dan dibatasi', () => {
  assert.equal(cleanNotes('APK otomatis dari commit abcdef1. Unduh AwankuDrive.apk lalu pasang di HP.'), '');
  assert.equal(cleanNotes('x'.repeat(700)).length, 598);
});

test('catatan dari pesan commit squash jadi rapi', () => {
  const msg = 'Update dari dalam aplikasi (#16)\n\n* Cek versi baru\n* Unduh dan pasang\n\nCo-Authored-By: Claude <noreply@anthropic.com>';
  assert.equal(cleanNotes(msg), 'Update dari dalam aplikasi\n\n- Cek versi baru\n- Unduh dan pasang');
});
