import test from 'node:test';
import assert from 'node:assert/strict';
import { makeOrder, stepPos, sleepLabel } from '../src/queue.js';

test('urutan biasa dan acak', () => {
  assert.deepEqual(makeOrder(4, 2), [0, 1, 2, 3]);
  const o = makeOrder(6, 3, true, () => 0.42);
  assert.equal(o[0], 3);
  assert.deepEqual([...o].sort(), [0, 1, 2, 3, 4, 5]);
  assert.deepEqual(makeOrder(0, 0, true), []);
});

test('maju, mundur, ulang', () => {
  assert.equal(stepPos(3, 0, 1), 1);
  assert.equal(stepPos(3, 2, 1), -1);
  assert.equal(stepPos(3, 2, 1, 'all'), 0);
  assert.equal(stepPos(3, 0, -1), 0);
  assert.equal(stepPos(3, 0, -1, 'all'), 2);
  assert.equal(stepPos(3, 1, 1, 'one', true), 1);
  assert.equal(stepPos(3, 1, 1, 'one', false), 2);
  assert.equal(stepPos(0, 0, 1), -1);
});

test('label timer tidur', () => {
  assert.equal(sleepLabel(14.2 * 60000), '15 m');
  assert.equal(sleepLabel(90 * 60000), '1 j 30 m');
  assert.equal(sleepLabel(60 * 60000), '1 j');
  assert.equal(sleepLabel(null), '');
});
