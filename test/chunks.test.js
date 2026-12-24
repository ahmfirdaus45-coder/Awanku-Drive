import { test } from 'node:test';
import assert from 'node:assert/strict';
import { plan } from '../src/chunks.js';

test('potongan daftar menyambung tepat tanpa ada yang hilang atau dobel', () => {
  const sizes = [3, 0, 100, 7];
  const seen = [];
  for (let from = 0; from < 110; from += 25) for (const [i, a, b] of plan(sizes, from, Math.min(110, from + 25))) for (let k = a; k < b; k++) seen.push(`${i}:${k}`);
  const want = sizes.flatMap((n, i) => Array.from({ length: n }, (_, k) => `${i}:${k}`));
  assert.deepEqual(seen, want);
  assert.deepEqual(plan([], 0, 10), []);
});
