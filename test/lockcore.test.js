import test from 'node:test';
import assert from 'node:assert/strict';
import { pinOk, newSalt, hashPin, same, needLock, waitAfter } from '../src/lockcore.js';

test('format PIN', () => {
  assert.ok(pinOk('1234'));
  assert.ok(pinOk('123456'));
  assert.ok(!pinOk('123'));
  assert.ok(!pinOk('12a4'));
});

test('hash PIN konsisten dan beda garam beda hasil', async () => {
  const s = newSalt();
  const a = await hashPin('1234', s, 1000);
  assert.ok(same(a, await hashPin('1234', s, 1000)));
  assert.ok(!same(a, await hashPin('1235', s, 1000)));
  assert.ok(!same(a, await hashPin('1234', newSalt(), 1000)));
});

test('kunci setelah ditinggal', () => {
  assert.equal(needLock({ on: true, after: 60 }, 1000, 30000), false);
  assert.equal(needLock({ on: true, after: 60 }, 1000, 62000), true);
  assert.equal(needLock({ on: true, after: 0 }, 1000, 1001), true);
  assert.equal(needLock({ on: false, after: 0 }, 1000, 99999), false);
});

test('jeda salah PIN', () => {
  assert.equal(waitAfter(4), 0);
  assert.equal(waitAfter(5), 30000);
  assert.equal(waitAfter(10), 60000);
});
