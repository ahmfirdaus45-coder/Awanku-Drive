import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tick, dur, rateText, overall, overallText } from '../src/rate.js';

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

test('overall menggabungkan persen dan kecepatan semua transfer', () => {
  const o = overall([
    { st: 'go', p: 0.5, size: 100, m: { v: 10 } },
    { st: 'go', p: 1, size: 100, m: { v: 5 } },
    { st: 'wait', p: 0, size: 200, m: { v: 99 } },
  ]);
  assert.equal(o.pct, 37);
  assert.equal(o.tot, 400);
  assert.equal(o.done, 150);
  assert.equal(o.v, 15);
  assert.equal(overallText(o, (n) => `${n} B`), '37% · 15 B/dtk · sisa 17 dtk');
});

test('overall tahan data kosong atau aneh', () => {
  assert.deepEqual(overall([]), { pct: 0, done: 0, tot: 0, v: 0 });
  const o = overall([{ st: 'go', p: 2, size: 10 }, { st: 'go', p: -1, size: 10 }]);
  assert.equal(o.pct, 50);
  assert.equal(overallText(o, String), '50%');
});

test('kecepatan lama tidak ditampilkan saat tidak ada kemajuan lebih dari 10 detik', () => {
  const m = { v: 100, b: 500, t: 1000 };
  assert.equal(rateText(m, 1500, (n) => `${n}B`, 5000), '100B/dtk · sisa 10 dtk');
  assert.equal(rateText(m, 1500, (n) => `${n}B`, 20000), '');
  assert.equal(overall([{ st: 'go', p: 0.5, size: 100, m }], 20000).v, 0);
  assert.equal(overall([{ st: 'go', p: 0.5, size: 100, m }], 2000).v, 100);
});
