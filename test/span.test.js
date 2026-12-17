import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readSpan } from '../src/worker/span.js';

const MB = 1024 * 1024;
const CHUNK = 512 * 1024;
const PART = 1950 * MB; // sama dengan PART_SIZE di core.js
// isi byte palsu yang bergantung pada posisi global, supaya salah geser langsung ketahuan
const byteAt = (g) => (Math.floor(g / 7) * 31 + (g % 251)) & 255;

function fakeFile(sizes) {
  const parts = sizes.map((size) => ({ size }));
  const bases = [];
  let b = 0;
  for (const p of parts) { bases.push(b); b += p.size; }
  const calls = [];
  const getChunk = async (pi, off) => {
    calls.push([pi, off]);
    // syarat upload.getFile Telegram: offset kelipatan potongan, tidak lewat ukuran bagian
    assert.equal(off % CHUNK, 0, 'offset harus rata 512 KB');
    assert.ok(off >= 0 && off < parts[pi].size, `offset ${off} di luar bagian ${pi}`);
    assert.ok(Number.isSafeInteger(bases[pi] + off));
    const n = Math.min(CHUNK, parts[pi].size - off);
    const u = new Uint8Array(n);
    const g0 = bases[pi] + off;
    for (let i = 0; i < n; i++) u[i] = byteAt(g0 + i);
    return u;
  };
  return { parts, total: b, calls, getChunk };
}

function check(u, start, end) {
  assert.equal(u.length, end - start + 1);
  for (let i = 0; i < u.length; i += 997) assert.equal(u[i], byteAt(start + i), `byte ke-${start + i}`);
  assert.equal(u[u.length - 1], byteAt(end));
}

test('file 4,4 GB (3 pesan Telegram): rentang di awal, tengah, batas bagian, dan akhir', async () => {
  const f = fakeFile([PART, PART, 512 * MB + 12345]);
  assert.ok(f.total > 4 * 1024 * MB);
  const ranges = [
    [0, MB - 1],                       // header video
    [PART - 300_000, PART + 700_000],  // menyeberang bagian 1 -> 2
    [2 * PART - 1, 2 * PART],          // tepat di batas bagian 2 -> 3
    [3_000_000_000, 3_000_000_000 + MB - 1], // seek ke tengah (> 2^31)
    [f.total - 4096, f.total - 1],     // indeks MKV/MP4 sering di akhir file
    [f.total - 1, f.total - 1],
    [4_200_000_123, 4_200_000_123],
  ];
  for (const [s, e] of ranges) check(await readSpan(f.parts, s, e, f.getChunk, { prefetch: 0 }), s, e);
});

test('seek tidak mengunduh seluruh file', async () => {
  const f = fakeFile([PART, PART, 300 * MB]);
  await readSpan(f.parts, 3_500_000_000, 3_500_000_000 + MB - 1, f.getChunk, { prefetch: 6 });
  // 1 MB (maks 3 potongan kalau tidak rata) + 6 potongan prefetch; di core.js potongan yang sama di-cache
  const uniq = new Set(f.calls.map(([p, o]) => `${p}:${o}`));
  assert.ok(uniq.size <= 9, `terlalu banyak potongan: ${uniq.size}`);
  assert.ok(f.calls.every(([pi]) => pi === 1));
});

test('prefetch menyeberang ke bagian berikutnya dan berhenti di akhir file', async () => {
  const f = fakeFile([PART, 3 * CHUNK]);
  await readSpan(f.parts, PART - 10, PART - 1, f.getChunk, { prefetch: 6 });
  await new Promise((r) => setTimeout(r, 0));
  const keys = f.calls.map(([p, o]) => `${p}:${o}`);
  assert.ok(keys.includes(`0:${PART - CHUNK}`));
  assert.ok(keys.includes('1:0') && keys.includes(`1:${2 * CHUNK}`));
  assert.ok(!keys.some((k) => k.startsWith('2:')));
});

test('pembacaan berurutan per jendela 1 MB menghasilkan file utuh (bagian kecil)', async () => {
  const f = fakeFile([5 * CHUNK + 100, 3 * CHUNK, 77]);
  const out = new Uint8Array(f.total);
  for (let s = 0; s < f.total; s += MB) {
    const e = Math.min(f.total, s + MB) - 1;
    out.set(await readSpan(f.parts, s, e, f.getChunk), s);
  }
  for (let i = 0; i < f.total; i++) assert.equal(out[i], byteAt(i));
});
