import test from 'node:test';
import assert from 'node:assert/strict';
import { abortable, usable } from '../src/worker/upnet.js';

test('abortable: batal langsung menggagalkan permintaan yang menggantung', async () => {
  const ac = new AbortController();
  const hang = new Promise(() => {});
  const p = abortable(hang, ac.signal);
  setTimeout(() => ac.abort(), 10);
  await assert.rejects(p, /CANCELLED/);
});

test('abortable: hasil biasa diteruskan, sinyal yang sudah batal langsung gagal', async () => {
  const ac = new AbortController();
  assert.equal(await abortable(Promise.resolve(5), ac.signal), 5);
  await assert.rejects(abortable(Promise.reject(new Error('x')), ac.signal), /x/);
  ac.abort();
  await assert.rejects(abortable(Promise.resolve(1), ac.signal), /CANCELLED/);
  assert.equal(await abortable(Promise.resolve(2)), 2);
});

test('usable: koneksi yang putus, menyambung ulang, atau mati tidak dipakai', () => {
  const s = (o) => ({ isConnected: () => true, ...o });
  assert.equal(usable(s({})), true);
  assert.equal(usable(s({ __dead: true })), false);
  assert.equal(usable(s({ isReconnecting: true })), false);
  assert.equal(usable(s({ isConnected: () => false })), false);
  assert.equal(usable(null), false);
});
