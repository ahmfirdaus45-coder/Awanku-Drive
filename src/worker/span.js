// Membaca rentang byte dari file yang disimpan sebagai beberapa pesan Telegram (bagian < 2 GB).
// Dipisah dari core.js supaya bisa dites tanpa Telegram (file 4 GB+ disimulasikan).

/**
 * Byte [start, end] inklusif dari gabungan `parts` (urut, masing-masing { size }).
 * getChunk(partIndex, alignedOffset) -> Promise<Uint8Array> potongan `chunk` byte yang diawali
 * di kelipatan `chunk` (syarat upload.getFile Telegram). `prefetch` potongan sesudahnya diminta
 * lebih dulu supaya video tidak tersendat.
 */
export async function readSpan(parts, start, end, getChunk, { prefetch = 2, chunk = 512 * 1024 } = {}) {
  const out = [];
  let pos = start;
  let base = 0;
  for (let pi = 0; pi < parts.length && pos <= end; pi++) {
    const size = parts[pi].size;
    const pEnd = base + size - 1;
    if (pos > pEnd) { base += size; continue; }
    while (pos <= Math.min(end, pEnd)) {
      const local = pos - base;
      const aligned = local - (local % chunk);
      const bytes = await getChunk(pi, aligned);
      // potongan sesudahnya, menyeberang ke bagian berikutnya kalau perlu
      let q = pi;
      let nx = aligned;
      for (let k = 0; k < prefetch; k++) {
        nx += chunk;
        if (nx >= parts[q].size) {
          q++;
          nx = 0;
          if (q >= parts.length) break;
        }
        Promise.resolve(getChunk(q, nx)).catch(() => {});
      }
      const from = local - aligned;
      const to = Math.min(bytes.length, end - base - aligned + 1);
      if (to <= from) return concat(out);
      out.push(bytes.subarray(from, to));
      pos = base + aligned + to;
    }
    base += size;
  }
  return concat(out);
}

export function concat(list) {
  if (list.length === 1) return list[0].slice();
  const n = list.reduce((a, b) => a + b.length, 0);
  const u = new Uint8Array(n);
  let o = 0;
  for (const b of list) { u.set(b, o); o += b.length; }
  return u;
}
