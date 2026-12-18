import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clampPan, zoomAt } from '../src/zoom.js';

test('zoomAt: titik di bawah jari tetap di tempat', () => {
  const p = { x: 100, y: -40 };
  const z = zoomAt(1, { x: 0, y: 0 }, p, 2);
  // titik p pada foto asli berada di p*2 + t setelah diperbesar -> harus kembali ke p
  assert.deepEqual({ x: p.x * 2 + z.t.x, y: p.y * 2 + z.t.y }, p);
  const z2 = zoomAt(2, z.t, p, 4);
  assert.equal(Math.round((p.x - z.t.x) / 2 * 4 + z2.t.x), p.x);
});

test('clampPan: tidak bisa geser saat foto lebih kecil dari layar, dibatasi tepi saat lebih besar', () => {
  const base = { w: 400, h: 300 }, box = { w: 400, h: 800 };
  assert.deepEqual(clampPan({ x: 50, y: 50 }, 1, base, box), { x: 0, y: 0 });
  // skala 2: lebar 800 di layar 400 -> geser maks 200; tinggi 600 < 800 -> 0
  assert.deepEqual(clampPan({ x: 500, y: 50 }, 2, base, box), { x: 200, y: 0 });
  assert.deepEqual(clampPan({ x: -500, y: -50 }, 2, base, box), { x: -200, y: 0 });
});
