import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isAuthLost, authResult, needLogin, pickSaved } from '../src/authstate.js';

test('hanya jawaban Telegram soal sesi dicabut yang dianggap logout', () => {
  for (const m of ['AUTH_KEY_UNREGISTERED', 'SESSION_REVOKED', 'SESSION_EXPIRED', 'AUTH_KEY_INVALID', 'AUTH_KEY_DUPLICATED', 'USER_DEACTIVATED', 'USER_DEACTIVATED_BAN']) {
    assert.equal(isAuthLost({ errorMessage: m }), true, m);
  }
});

test('error jaringan, timeout, server sibuk TIDAK menghapus login', () => {
  const bukan = [
    new Error('timeout'),
    new Error('Not connected'),
    { message: 'WebSocket connection failed' },
    { errorMessage: 'FLOOD_WAIT_X', seconds: 30 },
    { errorMessage: 'RPC_CALL_FAIL' },
    { errorMessage: 'INTERNAL' },
    { errorMessage: 'CHANNEL_PRIVATE' },
    { errorMessage: 'AUTH_KEY_UNREGISTERED_TAPI_PALSU' },
    null,
    undefined,
  ];
  for (const e of bukan) assert.equal(isAuthLost(e), false, JSON.stringify(e));
});

test('hasil cek sesi saat aplikasi dibuka', () => {
  assert.equal(authResult(false), 'none');
  assert.equal(authResult(true, null), 'ok');
  assert.equal(authResult(true, new Error('timeout')), 'offline');
  assert.equal(authResult(true, { errorMessage: 'FLOOD_WAIT_X' }), 'offline');
  assert.equal(authResult(true, { errorMessage: 'SESSION_REVOKED' }), 'lost');
});

test('layar masuk hanya muncul kalau belum login atau sesi benar-benar dicabut', () => {
  assert.equal(needLogin('none'), true);
  assert.equal(needLogin('lost'), true);
  assert.equal(needLogin('ok'), false);
  assert.equal(needLogin('offline'), false);
});

test('login dipulihkan dari salinan aman kalau localStorage kosong', () => {
  assert.equal(pickSaved('1AbC', null), '1AbC');
  assert.equal(pickSaved(null, '1AbC'), '1AbC');
  assert.equal(pickSaved('', '1AbC'), '1AbC');
  assert.equal(pickSaved('baru', 'lama'), 'baru');
  assert.equal(pickSaved(null, null), null);
  assert.equal(pickSaved('', ''), null);
});
