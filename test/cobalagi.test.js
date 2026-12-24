import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runQueue } from '../server/slot.js';
import { gDenied, permanent } from '../server/sources.js';

test('gagal lalu "Coba lagi" selagi server menyala: dikerjakan lagi', () => {
  const q = runQueue(), j = { jid: 'a', st: 'antre' };
  assert.ok(q.can(j)); q.start(j); assert.ok(!q.can(j));
  j.st = 'gagal'; q.end(j); assert.ok(!q.can(j));
  assert.ok(q.can({ ...j, st: 'antre' }));
});
test('yang ditahan batas unduhan tidak diputar terus, dan ada batas pengulangan', () => {
  const q = runQueue({ max: 2 }), j = { jid: 'a', st: 'antre' };
  q.start(j); q.end(j); assert.ok(!q.can(j)); // masih antre = ditahan
  const k = { jid: 'b', st: 'antre' };
  for (let i = 0; i < 2; i++) { assert.ok(q.can(k)); q.start(k); q.end({ ...k, st: 'gagal' }); }
  assert.ok(!q.can(k));
});
test('alasan Google menolak dibedakan', async () => {
  const s = (status) => ({ f: async () => ({ status }) });
  const m = async (n) => (await gDenied('x', s(n))).message;
  assert.match(await m(404), /sudah dihapus/); assert.ok(permanent(await m(404)));
  assert.match(await m(302), /ditutup pemiliknya/); assert.ok(permanent(await m(302)));
  assert.match(await m(200), /terbuka/); assert.ok(!permanent(await m(200)));
});
