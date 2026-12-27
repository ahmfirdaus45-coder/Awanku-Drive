// ZIP sederhana (tanpa kompresi) untuk tombol "Unduh semua" di halaman folder publik (/w/).
// Dibuat di browser pengunjung dari file yang diambil satu per satu, jadi tidak kena batas waktu fungsi Vercel.
// Fungsi di sini berdiri sendiri (tanpa variabel luar) karena teksnya disisipkan apa adanya ke halaman
// lewat Function.prototype.toString, dan juga dites di Node.

/** CRC-32 (dipakai format ZIP). */
export function crc32(u8) {
  let t = crc32.t;
  if (!t) {
    t = crc32.t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      t[n] = c >>> 0;
    }
  }
  let c = 0xffffffff;
  for (let i = 0; i < u8.length; i++) c = t[(c ^ u8[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/**
 * entries: [{ name: 'folder/file.jpg', data: Uint8Array }] -> potongan Uint8Array untuk new Blob([...]).
 * Nama file UTF-8 (bit 11), metode "store". Tanpa ZIP64: total harus di bawah 4 GB (dibatasi pemanggil).
 */
export function buildZip(entries, date = new Date()) {
  const enc = new TextEncoder();
  const dt = ((date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1)) & 0xffff;
  const dd = (((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate()) & 0xffff;
  const out = [];
  const cen = [];
  let off = 0;
  for (const e of entries) {
    const name = enc.encode(e.name);
    const data = e.data;
    const crc = crc32(data);
    const h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(8, 0, true);
    h.setUint16(10, dt, true); h.setUint16(12, dd, true); h.setUint32(14, crc, true);
    h.setUint32(18, data.length, true); h.setUint32(22, data.length, true); h.setUint16(26, name.length, true); h.setUint16(28, 0, true);
    out.push(new Uint8Array(h.buffer), name, data);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true);
    c.setUint16(10, 0, true); c.setUint16(12, dt, true); c.setUint16(14, dd, true); c.setUint32(16, crc, true);
    c.setUint32(20, data.length, true); c.setUint32(24, data.length, true); c.setUint16(28, name.length, true);
    c.setUint32(42, off, true);
    cen.push(new Uint8Array(c.buffer), name);
    off += 30 + name.length + data.length;
  }
  const size = cen.reduce((a, x) => a + x.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, entries.length, true); end.setUint16(10, entries.length, true);
  end.setUint32(12, size, true); end.setUint32(16, off, true);
  return [...out, ...cen, new Uint8Array(end.buffer)];
}

/** File teks yang aman dipratinjau sebagai teks biasa (bukan dijalankan). */
export const textLike = (name) => /\.(txt|md|markdown|csv|tsv|log|json|srt|ass|ssa|vtt|xml|ya?ml|ini|cfg|conf|toml|js|mjs|ts|css|html?|py|java|kt|c|h|cpp|cs|go|rs|rb|php|sh|bat|sql|nfo)$/i.test(String(name || ''));

/** Potong teks pratinjau di batas baris dan buang karakter rusak di ujung potongan. */
export function previewText(u8, max) {
  const cut = u8.length > max;
  let s = new TextDecoder('utf-8').decode(cut ? u8.subarray(0, max) : u8);
  if (cut) { const i = s.lastIndexOf('\n'); if (i > max / 2) s = s.slice(0, i); s = s.replace(/\uFFFD+$/, ''); }
  return { text: s.replace(/^\uFEFF/, ''), cut };
}
