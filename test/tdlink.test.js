import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loginToken } from '../src/tdlink.js';

test('token login TDLib: base64url jadi base64 dengan padding', () => {
  const raw = Buffer.from([0xfb, 0xff, 0x01, 0x02, 0x03]);
  const url = raw.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const b = loginToken(`tg://login?token=${url}`);
  assert.deepEqual(Buffer.from(b, 'base64'), raw);
});

test('token login TDLib: link tanpa token ditolak', () => {
  assert.throws(() => loginToken('tg://login'), /tidak valid/);
  assert.throws(() => loginToken(''), /tidak valid/);
});
