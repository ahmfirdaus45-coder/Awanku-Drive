// Lihat isi ZIP tanpa mengunduh seluruhnya (seperti Google Drive): hanya direktori pusat di ujung file yang dibaca,
// lalu satu file di dalamnya bisa diambil sendiri. read(offset, length) -> Promise<Uint8Array>.

const u16 = (b, p) => b[p] | (b[p + 1] << 8);
const u32 = (b, p) => (b[p] | (b[p + 1] << 8) | (b[p + 2] << 16) | (b[p + 3] << 24)) >>> 0;
const u64 = (b, p) => u32(b, p) + u32(b, p + 4) * 2 ** 32;
const STEP = 512 * 1024;

/** Baca `len` byte mulai `off`, dipecah per 512 KB. */
export async function readRange(read, off, len) {
  const out = new Uint8Array(len);
  let got = 0;
  while (got < len) {
    const part = new Uint8Array(await read(off + got, Math.min(STEP, len - got)));
    if (!part.length) throw new Error('File terpotong');
    out.set(part.subarray(0, len - got), got);
    got += part.length;
  }
  return out;
}

const decName = (bytes, utf8) => {
  try { return new TextDecoder('utf-8', { fatal: !utf8 }).decode(bytes); }
  catch { return [...bytes].map((c) => String.fromCharCode(c)).join(''); } // nama lama (CP437) dibaca apa adanya
};

/**
 * Daftar isi ZIP (termasuk ZIP64). Hasil: [{ name, dir, usize, csize, method, off, enc }].
 * Melempar Error yang mudah dibaca kalau bukan ZIP.
 */
export async function readZipIndex(read, size) {
  const tailLen = Math.min(size, 65557 + 20);
  const tail = await readRange(read, size - tailLen, tailLen);
  let e = -1;
  for (let i = tail.length - 22; i >= 0; i--) if (u32(tail, i) === 0x06054b50) { e = i; break; }
  if (e < 0) throw new Error('Bukan file ZIP, atau file ZIP-nya rusak');
  let count = u16(tail, e + 10);
  let cdSize = u32(tail, e + 12);
  let cdOff = u32(tail, e + 16);
  // ZIP64: angka di atas diisi 0xFFFF.. dan yang asli ada di catatan ZIP64 sebelum EOCD
  if (count === 0xffff || cdSize === 0xffffffff || cdOff === 0xffffffff) {
    const loc = e - 20;
    if (loc >= 0 && u32(tail, loc) === 0x07064b50) {
      const z64 = u64(tail, loc + 8);
      const rec = z64 >= size - tailLen ? tail.subarray(z64 - (size - tailLen)) : await readRange(read, z64, 56);
      if (u32(rec, 0) === 0x06064b50) { count = u64(rec, 32); cdSize = u64(rec, 40); cdOff = u64(rec, 48); }
    }
  }
  if (cdOff + cdSize > size || cdSize > 64 * 1024 * 1024) throw new Error('Daftar isi ZIP rusak');
  const cd = cdOff >= size - tailLen ? tail.subarray(cdOff - (size - tailLen), cdOff - (size - tailLen) + cdSize) : await readRange(read, cdOff, cdSize);
  const out = [];
  let p = 0;
  for (let i = 0; i < count && p + 46 <= cd.length; i++) {
    if (u32(cd, p) !== 0x02014b50) break;
    const flags = u16(cd, p + 8), method = u16(cd, p + 10);
    let csize = u32(cd, p + 20), usize = u32(cd, p + 24);
    const nl = u16(cd, p + 28), xl = u16(cd, p + 30), cl = u16(cd, p + 32);
    let off = u32(cd, p + 42);
    const name = decName(cd.subarray(p + 46, p + 46 + nl), flags & 0x800);
    // Bidang tambahan ZIP64 (id 0x0001): ukuran/posisi asli untuk yang bernilai 0xFFFFFFFF
    let x = p + 46 + nl;
    const xe = x + xl;
    while (x + 4 <= xe) {
      const id = u16(cd, x), len = u16(cd, x + 2);
      if (id === 1) {
        let q = x + 4;
        if (usize === 0xffffffff && q + 8 <= x + 4 + len) { usize = u64(cd, q); q += 8; }
        if (csize === 0xffffffff && q + 8 <= x + 4 + len) { csize = u64(cd, q); q += 8; }
        if (off === 0xffffffff && q + 8 <= x + 4 + len) { off = u64(cd, q); }
      }
      x += 4 + len;
    }
    out.push({ name, dir: name.endsWith('/'), usize, csize, method, off, enc: !!(flags & 1) });
    p += 46 + nl + xl + cl;
  }
  return out;
}

/** Ambil isi satu file dari ZIP (tanpa kompresi atau deflate). */
export async function extractEntry(read, e) {
  if (e.enc) throw new Error('File ini dikunci kata sandi');
  if (e.method !== 0 && e.method !== 8) throw new Error('Jenis kompresi ini belum didukung');
  const head = await readRange(read, e.off, 30);
  if (u32(head, 0) !== 0x04034b50) throw new Error('Isi ZIP rusak');
  const start = e.off + 30 + u16(head, 26) + u16(head, 28);
  const data = e.csize ? await readRange(read, start, e.csize) : new Uint8Array(0);
  if (e.method === 0) return data;
  const s = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(s).arrayBuffer());
}

/** File di dalam ZIP yang layak ditampilkan (tanpa folder kosong, sampah macOS, atau jalur ../): [{...e, path, base}]. */
export function zipTree(entries) {
  const files = entries.filter((e) => !e.dir && !/(^|\/)(__MACOSX|\.DS_Store$)/.test(e.name)).map((e) => {
    const path = e.name.replace(/^\/+/, '').replace(/\\/g, '/');
    return { ...e, path, base: path.split('/').pop() };
  }).filter((e) => e.base && !e.path.split('/').includes('..'));
  return files.sort((a, b) => a.path.localeCompare(b.path));
}
