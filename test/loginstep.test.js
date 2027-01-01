import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readStep, saveStep, clearStep, STEP_TTL, HELPER_STEP } from '../src/loginstep.js';
const mk = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k), m }; };
const S = { step: 'code', phone: '+62811', hash: 'h', session: 's' };

test('langkah kode dilanjutkan setelah halaman ditutup Android', () => {
  const ls = mk(); saveStep(S, 1000, ls);
  assert.deepEqual(readStep(2000, ls), { ...S, t: 1000 });
  saveStep({ ...readStep(2000, ls), step: 'password' }, 3000, ls); // waktunya tetap dari saat kode diminta
  assert.equal(readStep(4000, ls).t, 1000);
  clearStep(ls); assert.equal(readStep(4000, ls), null);
});
test('langkah yang basi, rusak, atau tidak lengkap dibuang', () => {
  const ls = mk(); saveStep(S, 1000, ls);
  assert.equal(readStep(1000 + STEP_TTL, ls), null); assert.equal(ls.m.size, 0);
  ls.setItem('awk_login_step', '{rusak'); assert.equal(readStep(1, ls), null);
  saveStep({ ...S, session: '' }, 1, ls); assert.equal(readStep(2, ls), null);
});
test('login akun kedua disimpan terpisah dari login utama', () => {
  const ls = mk(); saveStep(S, 1000, ls); saveStep({ ...S, phone: '+62822' }, 1000, ls, HELPER_STEP);
  assert.equal(readStep(2000, ls).phone, '+62811'); assert.equal(readStep(2000, ls, HELPER_STEP).phone, '+62822');
  clearStep(ls, HELPER_STEP); assert.equal(readStep(2000, ls, HELPER_STEP), null); assert.ok(readStep(2000, ls));
});
