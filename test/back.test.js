import { test } from 'node:test';
import assert from 'node:assert/strict';
import { backStep, exitGate } from '../src/back.js';

const base = { ov: false, set: false, pv: false, jobs: false, sel: 0, q: '', type: '', tab: 'home', folder: 'root' };
const at = (o) => backStep({ ...base, ...o });

test('di halaman akar tanpa apa pun terbuka: keluar', () => {
  assert.equal(at({}), 'exit');
});

test('lapisan paling atas ditutup dulu', () => {
  // menu yang dibuka dari pratinjau ada di atas pratinjau
  assert.equal(at({ ov: true, pv: true, sel: 2, q: 'x', folder: 'f1' }), 'ov');
  assert.equal(at({ ov: true, set: true, pv: true }), 'ov'); // dialog dari halaman Pengaturan
  assert.equal(at({ set: true, pv: true, jobs: true, folder: 'f1' }), 'pv'); // pratinjau dari File offline di Pengaturan
  assert.equal(at({ set: true, jobs: true, folder: 'f1' }), 'set');
  assert.equal(at({ pv: true, jobs: true, sel: 2, folder: 'f1' }), 'pv');
  assert.equal(at({ jobs: true, sel: 2, folder: 'f1' }), 'jobs');
  assert.equal(at({ sel: 3, q: 'x', folder: 'f1' }), 'sel');
  assert.equal(at({ q: 'laporan', type: 'image', folder: 'f1' }), 'q');
  assert.equal(at({ type: 'image', folder: 'f1' }), 'type');
});

test('naik folder satu per satu, lalu tab lain kembali ke Drive Saya', () => {
  assert.equal(at({ folder: 'f2' }), 'up');
  assert.equal(at({ tab: 'trash' }), 'home');
  assert.equal(at({ tab: 'star', folder: 'f2' }), 'home');
});

test('simulasi: pratinjau di folder dalam, tekan kembali berulang', () => {
  const parent = { f2: 'f1', f1: 'root' };
  const s = { ...base, pv: true, folder: 'f2', type: 'video' };
  const seen = [];
  for (let i = 0; i < 10; i++) {
    const step = backStep(s);
    seen.push(step);
    if (step === 'exit') break;
    if (step === 'pv') s.pv = false;
    if (step === 'type') s.type = '';
    if (step === 'up') s.folder = parent[s.folder];
  }
  assert.deepEqual(seen, ['pv', 'type', 'up', 'up', 'exit']);
});

test('tekan dua kali untuk keluar', () => {
  const gate = exitGate(2000);
  assert.equal(gate(1000), false);
  assert.equal(gate(2500), true);
  assert.equal(gate(2600), false); // mulai ulang sesudah keluar
  assert.equal(gate(5000), false); // terlalu lama: hitung sebagai tekanan pertama lagi
  assert.equal(gate(6000), true);
});

test('saat terkunci, tombol kembali tidak menyentuh apa pun di balik layar kunci', () => {
  const busy = { ov: true, pv: true, sel: 3, q: 'a', tab: 'trash', folder: 'x' };
  assert.equal(backStep({ ...busy, lock: true }), 'lock');
  assert.equal(backStep({ ...busy, lock: true, ask: true }), 'ask');
  assert.equal(backStep({ ...busy, lock: false, ask: true }), 'ov');
});

test('pemutar musik layar penuh: dikecilkan dulu, musik tetap jalan di pemutar mini', () => {
  assert.equal(at({ mus: true, set: true, folder: 'f1' }), 'mus');
  assert.equal(at({ ov: true, mus: true }), 'ov'); // menu di atas pemutar
  assert.equal(at({ mus: false, folder: 'f1' }), 'up');
  assert.equal(backStep({ ...base, lock: true, mus: true }), 'lock');
});

test('riwayat pencarian ditutup sebelum mode pilih dan pencarian', () => {
  assert.equal(backStep({ qh: true, sel: 2, q: 'x', tab: 'home', folder: 'root' }), 'qh');
  assert.equal(backStep({ qh: true, jobs: true }), 'jobs');
});
