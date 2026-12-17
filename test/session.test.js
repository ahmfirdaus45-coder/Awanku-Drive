import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

// localStorage tiruan (di web, login disimpan di sini)
const mem = new Map();
globalThis.localStorage = {
  getItem: (k) => (mem.has(k) ? mem.get(k) : null),
  setItem: (k, v) => mem.set(k, String(v)),
  removeItem: (k) => mem.delete(k),
};
const session = await import('../src/session.js');

beforeEach(() => mem.clear());

test('login tersimpan tetap ada setelah dibaca ulang (aplikasi dibuka lagi)', async () => {
  session.save('awk_session', '1SesiTelegram');
  session.save('awk_channel', '123:456');
  await session.restore();
  assert.equal(session.get('awk_session'), '1SesiTelegram');
  assert.equal(session.get('awk_channel'), '123:456');
});

test('nilai kosong tidak menimpa login yang ada', () => {
  session.save('awk_session', '1SesiTelegram');
  session.save('awk_session', '');
  assert.equal(session.get('awk_session'), '1SesiTelegram');
});

test('Keluar menghapus login', async () => {
  session.save('awk_session', '1SesiTelegram');
  session.save('awk_channel', '123:456');
  await session.forget();
  assert.equal(session.get('awk_session'), null);
  assert.equal(session.get('awk_channel'), null);
});
