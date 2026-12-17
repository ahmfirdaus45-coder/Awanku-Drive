// Penulis ZIP sederhana tanpa kompresi (mode "store"), dialirkan sedikit demi sedikit,
// jadi folder sebesar apa pun bisa diunduh tanpa ditampung di memori. Mendukung ZIP64 (> 4 GB).

const CRC_T = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
export function crc32(buf, crc = 0) {
  let c = ~crc >>> 0;
  for (let i = 0; i < buf.length; i++) c = CRC_T[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return ~c >>> 0;
}

const MAX32 = 0xffffffff;
const enc = new TextEncoder();

class Bytes {
  constructor(n) { this.u = new Uint8Array(n); this.v = new DataView(this.u.buffer); this.o = 0; }
  u16(x) { this.v.setUint16(this.o, x, true); this.o += 2; return this; }
  u32(x) { this.v.setUint32(this.o, x >>> 0, true); this.o += 4; return this; }
  u64(x) { this.v.setBigUint64(this.o, BigInt(x), true); this.o += 8; return this; }
  raw(b) { this.u.set(b, this.o); this.o += b.length; return this; }
}

function dosTime(d) {
  const y = Math.max(1980, d.getFullYear());
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1),
    date: ((y - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
}

/** Nama aman untuk satu bagian jalur di ZIP (tanpa garis miring, tanpa karakter kendali). */
export function zipSafe(n) {
  const s = String(n || '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/^\.+$/, '_').trim();
  return s || 'tanpa nama';
}

/** Nama unik di dalam satu folder: "foto.jpg", "foto (1).jpg", ... (tidak peka huruf besar/kecil). */
export function uniqueIn(used, name, isDir = false) {
  const dot = isDir ? -1 : name.lastIndexOf('.');
  const [base, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
  let cand = name;
  for (let i = 1; used.has(cand.toLowerCase()); i++) cand = `${base} (${i})${ext}`;
  used.add(cand.toLowerCase());
  return cand;
}

/**
 * Buat penulis ZIP. `write(Uint8Array)` boleh async dan dipanggil berurutan.
 * opts.force64 hanya untuk pengujian (paksa format ZIP64).
 */
export function createZip(write, { force64 = false } = {}) {
  let off = 0;
  const central = [];
  const out = async (b) => { await write(b); off += b.length; };

  async function entry(name, { size = 0, mtime = Date.now(), dir = false, chunks = null }) {
    const nm = enc.encode(dir && !name.endsWith('/') ? name + '/' : name);
    const { time, date } = dosTime(new Date(mtime || Date.now()));
    const z64 = force64 || size >= MAX32 || off >= MAX32;
    const start = off;
    // Ukuran sudah diketahui, CRC dihitung sambil mengalir lalu ditulis di "data descriptor" (bit 3).
    const flag = 0x0808; // bit 3: data descriptor, bit 11: nama UTF-8
    const lh = new Bytes(30 + nm.length + (z64 ? 20 : 0));
    lh.u32(0x04034b50).u16(z64 ? 45 : 20).u16(flag).u16(0).u16(time).u16(date).u32(0)
      .u32(z64 ? MAX32 : size).u32(z64 ? MAX32 : size).u16(nm.length).u16(z64 ? 20 : 0).raw(nm);
    if (z64) lh.u16(1).u16(16).u64(size).u64(size);
    await out(lh.u);
    let crc = 0, got = 0;
    if (chunks) {
      for await (const c of chunks) {
        crc = crc32(c, crc);
        got += c.length;
        if (got > size) throw new Error('Isi file lebih besar dari ukurannya');
        await out(c);
      }
    }
    if (got !== size) throw new Error('Data file tidak lengkap');
    const dd = new Bytes(z64 ? 24 : 16);
    dd.u32(0x08074b50).u32(crc);
    if (z64) dd.u64(size).u64(size); else dd.u32(size).u32(size);
    await out(dd.u);
    central.push({ nm, time, date, crc, size, start, dir, flag });
  }

  async function finish() {
    const cdStart = off;
    for (const e of central) {
      const big = force64 || e.size >= MAX32 || e.start >= MAX32;
      const ex = big ? new Bytes(4 + 24) : null;
      if (ex) ex.u16(1).u16(24).u64(e.size).u64(e.size).u64(e.start);
      const c = new Bytes(46 + e.nm.length + (ex ? ex.u.length : 0));
      c.u32(0x02014b50).u16(big ? 45 : 20).u16(big ? 45 : 20).u16(e.flag).u16(0).u16(e.time).u16(e.date).u32(e.crc)
        .u32(big ? MAX32 : e.size).u32(big ? MAX32 : e.size).u16(e.nm.length).u16(ex ? ex.u.length : 0).u16(0)
        .u16(0).u16(0).u32(e.dir ? 0x10 : 0).u32(big ? MAX32 : e.start).raw(e.nm);
      if (ex) c.raw(ex.u);
      await out(c.u);
    }
    const cdSize = off - cdStart;
    const n = central.length;
    const need64 = force64 || n >= 0xffff || cdStart >= MAX32 || cdSize >= MAX32;
    if (need64) {
      const z = new Bytes(56 + 20);
      const at = off;
      z.u32(0x06064b50).u64(44).u16(45).u16(45).u32(0).u32(0).u64(n).u64(n).u64(cdSize).u64(cdStart);
      z.u32(0x07064b50).u32(0).u64(at).u32(1);
      await out(z.u);
    }
    const e = new Bytes(22);
    e.u32(0x06054b50).u16(0).u16(0).u16(need64 ? 0xffff : n).u16(need64 ? 0xffff : n)
      .u32(need64 ? MAX32 : cdSize).u32(need64 ? MAX32 : cdStart).u16(0);
    await out(e.u);
    return off;
  }

  return {
    addFile: (name, size, mtime, chunks) => entry(name, { size, mtime, chunks }),
    addDir: (name, mtime) => entry(name, { dir: true, mtime }),
    finish,
    get written() { return off; },
  };
}

/** Perkiraan ukuran ZIP akhir (untuk progres & cek ruang). */
export function zipSize(entries) {
  let t = 22 + 76;
  for (const e of entries) {
    const nl = enc.encode(e.path).length + (e.dir ? 1 : 0);
    t += 30 + nl + 20 + (e.size || 0) + 24 + 46 + nl + 28;
  }
  return t;
}
