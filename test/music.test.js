import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tfmt, hues } from '../src/queue.js';

test('format waktu lagu', () => {
  assert.equal(tfmt(0), '0:00');
  assert.equal(tfmt(65.9), '1:05');
  assert.equal(tfmt(3725), '1:02:05');
  assert.equal(tfmt(NaN), '0:00');
});

test('warna sampul pengganti tetap sama untuk nama yang sama', () => {
  assert.deepEqual(hues('Lagu A.mp3'), hues('Lagu A.mp3'));
  const [a, b] = hues('x');
  assert.ok(a >= 0 && a < 360 && b >= 0 && b < 360);
});

test('gaya pemutar mini tidak bertabrakan dengan kelas .mini milik tombol Baru dan kepala menu', async () => {
  const { readFileSync } = await import('node:fs');
  const css = readFileSync(new URL('../src/music.css', import.meta.url), 'utf8');
  assert.equal(/\.mini(?![-\w])/.test(css), false);
});
