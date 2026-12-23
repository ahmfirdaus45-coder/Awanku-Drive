import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stallGuard, retireSender } from '../src/worker/stall.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const never = () => new Promise(() => {});

test('permintaan yang tidak pernah dijawab dianggap macet, bukan menggantung selamanya', async () => {
  const run = stallGuard({ ms: 60, tick: 10 });
  await assert.rejects(run(5, never), (e) => e.stalled === true);
});

test('koneksi lambat yang masih mengalir tidak diputus', async () => {
  const run = stallGuard({ ms: 80, tick: 10 });
  const slow = run(5, () => wait(250).then(() => 'ok'));
  for (let i = 0; i < 6; i++) await run(5, () => wait(35)); // potongan lain terus berdatangan
  assert.equal(await slow, 'ok');
});

test('galat asli dari Telegram diteruskan', async () => {
  const run = stallGuard({ ms: 60, tick: 10 });
  await assert.rejects(run(5, async () => { throw Object.assign(new Error('x'), { seconds: 7 }); }), (e) => e.seconds === 7);
});

test('sambungan macet dibuang sekali, permintaan berikutnya memakai yang baru', async () => {
  let off = 0;
  const p = Promise.resolve({ disconnect() { off++; } });
  const client = { _exportedSenderPromises: new Map([[5, p]]), _exportedSenderReleaseTimeouts: new Map([[5, setTimeout(() => {}, 1e6)]]) };
  assert.equal(retireSender(client, 5, p), true);
  assert.equal(client._exportedSenderPromises.has(5), false);
  assert.equal(client._exportedSenderReleaseTimeouts.has(5), false);
  const fresh = Promise.resolve({ disconnect() { off += 10; } });
  client._exportedSenderPromises.set(5, fresh);
  assert.equal(retireSender(client, 5, p), false); // permintaan lain yang ikut macet tidak membuang yang baru
  await wait(5);
  assert.equal(off, 1);
  assert.equal(client._exportedSenderPromises.get(5), fresh);
});
