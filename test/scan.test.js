import test from 'node:test';
import assert from 'node:assert/strict';
import { jpegsToPdf, levels } from '../src/scan.js';

test('jpegsToPdf: satu halaman per gambar, tabel xref menunjuk tepat ke tiap objek', () => {
  const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 0xff, 0xd9]);
  const pdf = jpegsToPdf([{ bytes: jpg, w: 1000, h: 1414 }, { bytes: jpg, w: 1600, h: 900 }]);
  const txt = new TextDecoder('latin1').decode(pdf);
  assert.ok(txt.startsWith('%PDF-1.4'));
  assert.ok(txt.trimEnd().endsWith('%%EOF'));
  assert.match(txt, /\/Count 2/);
  const sx = +/startxref\n(\d+)/.exec(txt)[1];
  assert.equal(txt.slice(sx, sx + 4), 'xref');
  const rows = txt.slice(sx).split('\n').slice(3, 3 + 8);
  rows.forEach((r, i) => {
    const off = +r.slice(0, 10);
    assert.equal(txt.slice(off, off + `${i + 1} 0 obj`.length), `${i + 1} 0 obj`);
  });
  assert.match(txt, /\/MediaBox \[0 0 595\.28 841\.7\d\]/);
  assert.match(txt, /\/Length 9 >>/);
});

test('levels: kertas jadi putih, tinta jadi hitam; gambar datar tidak dibagi nol', () => {
  const h = new Uint32Array(256);
  h[30] = 10; h[200] = 80; h[220] = 10;
  const [a, b] = levels(h, 100);
  assert.equal(a, 30);
  assert.equal(b, 200);
  const flat = new Uint32Array(256); flat[128] = 100;
  const [c, d] = levels(flat, 100);
  assert.ok(d - c >= 24);
});
