import { test } from 'node:test';
import assert from 'node:assert/strict';
import { serial } from '../src/serial.js';

const tick = () => new Promise((r) => setTimeout(r, 5));

test('serial berurutan dan hanya memakai keadaan terakhir', async () => {
  const seen = [];
  let inFlight = 0, maxIn = 0;
  const push = serial(async (s) => { inFlight++; maxIn = Math.max(maxIn, inFlight); await tick(); seen.push(s); inFlight--; });
  push('mulai');
  push('10%');
  push('20%');
  push('berhenti');
  await tick(); await tick(); await tick();
  assert.deepEqual(seen, ['mulai', 'berhenti']);
  assert.equal(maxIn, 1);
});

test('serial tetap lanjut setelah galat', async () => {
  const seen = [];
  const errs = [];
  const push = serial(async (s) => { await tick(); if (s === 'x') throw new Error('gagal'); seen.push(s); }, (e) => errs.push(e.message));
  push('x');
  await tick(); await tick();
  push('y');
  await tick(); await tick();
  assert.deepEqual(seen, ['y']);
  assert.deepEqual(errs, ['gagal']);
});
