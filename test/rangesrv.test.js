import { test } from 'node:test';
import assert from 'node:assert/strict';
import { serveRange, thumbTimes } from '../server/rangesrv.js';
import { docError } from '../src/docview.js';

test('server rentang: potongan tengah, akhir, dan di luar ukuran', async () => {
  const data = Uint8Array.from({ length: 5000 }, (_, i) => i % 251);
  const srv = await serveRange(async (o, n) => data.slice(o, o + n), data.length, { step: 512 });
  try {
    const get = async (r) => { const x = await fetch(srv.url, r ? { headers: { Range: r } } : {}); return [x.status, new Uint8Array(await x.arrayBuffer()), x.headers.get('content-range')]; };
    let [st, b, cr] = await get('bytes=1000-2999');
    assert.equal(st, 206); assert.deepEqual(b, data.slice(1000, 3000)); assert.equal(cr, 'bytes 1000-2999/5000');
    [st, b] = await get('bytes=4900-'); assert.deepEqual(b, data.slice(4900));
    [st, b] = await get(); assert.equal(st, 200); assert.deepEqual(b, data);
    [st] = await get('bytes=9000-'); assert.equal(st, 416);
  } finally { await srv.close(); }
});

test('titik waktu gambar kecil selalu di dalam video', () => {
  for (const d of [3, 60, 1400, 6400]) for (const t of thumbTimes(d)) assert.ok(t >= 0 && t < d);
  assert.deepEqual(thumbTimes(0), [1, 0]);
});

test('dokumen rusak: pesan bahasa Indonesia, galat koneksi tidak ikut disebut rusak', () => {
  assert.match(docError(new Error("Can't find end of central directory : is this a zip file ?")), /rusak/);
  assert.match(docError(Object.assign(new Error('Invalid PDF structure.'), { name: 'InvalidPDFException' })), /rusak/);
  assert.match(docError(Object.assign(new Error('No password given'), { name: 'PasswordException' })), /kata sandi/);
  assert.equal(docError(new Error('TIMEOUT')), '');
});
