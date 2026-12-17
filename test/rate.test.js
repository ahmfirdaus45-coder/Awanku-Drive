import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tick, dur, rateText } from '../src/rate.js';

test('tick menghitung kecepatan dan menghaluskan', () => {
  const m = {};
  tick(m, 0, 0);
  tick(m, 1000, 1000);
  assert.equal(m.v, 1000);
  tick(m, 1000, 1500); // terlalu cepat, diabaikan
  assert.equal(m.b, 1000);
  tick(m, 4000, 2000);
  assert.equal(m.v, 1000 * 0.7 + 3000 * 0.3);
});

test('tick mulai ulang bila kemajuan mundur (upload dilanjutkan dari awal bagian)', () => {
  const m = {};
  tick(m, 5000, 0); tick(m, 9000, 1000);
  tick(m, 100, 2000);
  assert.equal(m.v, 0);
});

test('dur dan rateText', () => {
  assert.equal(dur(5), '5 dtk');
  assert.equal(dur(240), '4 mnt');
  assert.equal(dur(3900), '1 jam 5 mnt');
  assert.equal(rateText({ v: 0 }, 10, String), '');
  assert.equal(rateText({ v: 100, b: 500 }, 1500, (n) => `${n}B`), '100B/dtk · sisa 10 dtk');
});
