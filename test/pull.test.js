import test from 'node:test';
import assert from 'node:assert/strict';
const { pullDist, PULL_AT } = await import('../src/pull.js');

test('pullDist: hambatan setengah, batas 120, tak negatif', () => {
  assert.equal(pullDist(-20), 0);
  assert.equal(pullDist(100), 50);
  assert.equal(pullDist(1000), 120);
  assert.ok(pullDist(PULL_AT * 2) >= PULL_AT);
});
