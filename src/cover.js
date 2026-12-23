// Baca info lagu (judul, artis, album) dan sampul tertanam dari awal file audio, tanpa mengunduh utuh:
// ID3v2 (MP3, AAC), atom iTunes di MP4/M4A, dan blok metadata FLAC.

const dec = (enc, b) => {
  try {
    const label = enc === 0 ? 'latin1' : enc === 1 ? (b[0] === 0xfe && b[1] === 0xff ? 'utf-16be' : 'utf-16le') : enc === 2 ? 'utf-16be' : 'utf-8';
    const s = new TextDecoder(label).decode(enc === 1 && ((b[0] === 0xff && b[1] === 0xfe) || (b[0] === 0xfe && b[1] === 0xff)) ? b.subarray(2) : b);
    return s.replace(/\0+$/, '').replace(/\0/g, ' / ').trim();
  } catch {
    return '';
  }
};

const u32 = (b, o) => ((b[o] << 24) >>> 0) + (b[o + 1] << 16) + (b[o + 2] << 8) + b[o + 3];
const syncsafe = (b, o) => (b[o] << 21) | (b[o + 1] << 14) | (b[o + 2] << 7) | b[o + 3];
const str = (b, o, n) => String.fromCharCode(...b.subarray(o, o + n));

/** Posisi akhir teks bertanda nol (lebar 1 atau 2 byte) mulai dari o. */
function zEnd(b, o, wide) {
  if (!wide) {
    while (o < b.length && b[o] !== 0) o++;
    return o;
  }
  while (o + 1 < b.length && (b[o] !== 0 || b[o + 1] !== 0)) o += 2;
  return o;
}

function id3(b) {
  const ver = b[3];
  const flags = b[5];
  const size = syncsafe(b, 6);
  const end = Math.min(b.length, 10 + size);
  let o = 10;
  if (flags & 0x40) o += ver === 4 ? syncsafe(b, 10) : u32(b, 10) + 4;
  const out = {};
  const T = ver === 2
    ? { TT2: 'title', TP1: 'artist', TAL: 'album' }
    : { TIT2: 'title', TPE1: 'artist', TALB: 'album' };
  while (o + (ver === 2 ? 6 : 10) <= end) {
    let id, len;
    if (ver === 2) {
      id = str(b, o, 3);
      len = (b[o + 3] << 16) | (b[o + 4] << 8) | b[o + 5];
      o += 6;
    } else {
      id = str(b, o, 4);
      len = ver === 4 ? syncsafe(b, o + 4) : u32(b, o + 4);
      o += 10;
    }
    if (!/^[A-Z0-9]+$/.test(id) || len <= 0) break;
    const f = b.subarray(o, Math.min(o + len, end));
    o += len;
    if (T[id] && f.length > 1) {
      const v = dec(f[0], f.subarray(1));
      if (v) out[T[id]] = v;
    } else if ((id === 'APIC' || id === 'PIC') && !out.pic && f.length > 4) {
      const enc = f[0];
      let p = 1;
      let mime;
      if (id === 'PIC') {
        const fmt = str(f, 1, 3).toLowerCase();
        mime = fmt === 'png' ? 'image/png' : 'image/jpeg';
        p = 4;
      } else {
        const z = zEnd(f, 1, false);
        mime = str(f, 1, z - 1).toLowerCase() || 'image/jpeg';
        if (!mime.includes('/')) mime = 'image/' + (mime === 'jpg' ? 'jpeg' : mime);
        p = z + 1;
      }
      p += 1; // jenis gambar
      const wide = enc === 1 || enc === 2;
      p = zEnd(f, p, wide) + (wide ? 2 : 1);
      if (p < f.length) out.pic = { mime, data: f.subarray(p) };
    }
  }
  return out;
}

/** Atom-atom berurutan di [o, end): { type, start, size, body }. size bisa melebihi buffer. */
function atoms(b, o, end) {
  const L = [];
  while (o + 8 <= end) {
    let size = u32(b, o);
    const type = str(b, o + 4, 4);
    let hdr = 8;
    if (size === 1 && o + 16 <= end) {
      size = u32(b, o + 8) * 2 ** 32 + u32(b, o + 12);
      hdr = 16;
    } else if (size === 0) {
      size = end - o;
    }
    if (size < hdr) break;
    L.push({ type, start: o, size, body: o + hdr });
    o += size;
  }
  return L;
}

const MP4_TAGS = { '\u00a9nam': 'title', '\u00a9ART': 'artist', aART: 'artist', '\u00a9alb': 'album' };

function moovTags(b, start, size) {
  const out = {};
  const end = Math.min(b.length, start + size);
  const find = (o, e, t) => atoms(b, o, e).find((x) => x.type === t);
  const udta = find(start + 8, end, 'udta');
  if (!udta) return out;
  const meta = find(udta.body, Math.min(end, udta.start + udta.size), 'meta');
  if (!meta) return out;
  const ilst = find(meta.body + 4, Math.min(end, meta.start + meta.size), 'ilst');
  if (!ilst) return out;
  for (const it of atoms(b, ilst.body, Math.min(end, ilst.start + ilst.size))) {
    const data = find(it.body, Math.min(end, it.start + it.size), 'data');
    if (!data) continue;
    const type = u32(b, data.body) & 0xffffff;
    const payload = b.subarray(data.body + 8, Math.min(end, data.start + data.size));
    if (it.type === 'covr' && !out.pic && payload.length) out.pic = { mime: type === 14 ? 'image/png' : 'image/jpeg', data: payload };
    else if (MP4_TAGS[it.type] && !out[MP4_TAGS[it.type]]) {
      const v = dec(3, payload);
      if (v) out[MP4_TAGS[it.type]] = v;
    }
  }
  return out;
}

function flac(b) {
  const out = {};
  let o = 4;
  for (;;) {
    if (o + 4 > b.length) break;
    const last = b[o] & 0x80;
    const type = b[o] & 0x7f;
    const len = (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3];
    const s = o + 4;
    if (type === 4 && s + len <= b.length) {
      // >>> 0: panjang selalu positif; file rusak tidak boleh membuat penunjuk mundur dan pemutar macet
      const le = (p) => (b[p] | (b[p + 1] << 8) | (b[p + 2] << 16) | (b[p + 3] << 24)) >>> 0;
      let p = s + 4 + le(s);
      const n = le(p);
      p += 4;
      for (let i = 0; i < n && p + 4 <= s + len; i++) {
        const l = le(p);
        if (p + 4 + l > s + len) break;
        const kv = dec(3, b.subarray(p + 4, p + 4 + l));
        p += 4 + l;
        const eq = kv.indexOf('=');
        const k = kv.slice(0, eq).toUpperCase();
        const v = kv.slice(eq + 1).trim();
        const key = k === 'TITLE' ? 'title' : k === 'ARTIST' ? 'artist' : k === 'ALBUM' ? 'album' : '';
        if (key && v && !out[key]) out[key] = v;
      }
    } else if (type === 6 && !out.pic && s + 32 <= b.length) {
      let p = s + 4;
      const ml = u32(b, p);
      const mime = str(b, p + 4, ml) || 'image/jpeg';
      p += 4 + ml;
      p += 4 + u32(b, p) + 16;
      const dl = u32(b, p);
      p += 4;
      if (p < b.length) out.pic = { mime, data: b.subarray(p, Math.min(b.length, p + dl)) };
    }
    o = s + len;
    if (last) break;
  }
  return out;
}

/**
 * Info lagu dari potongan awal file. Hasil: { title?, artist?, album?, pic?: { mime, data } }.
 * Untuk MP4 yang atom moov-nya di belakang, hasilnya { moovAt } supaya pemanggil membaca bagian itu
 * lalu memanggil parseMoov.
 */
/**
 * Berapa byte dari awal file yang perlu dibaca supaya seluruh tag (beserta gambar sampulnya) ikut terbaca.
 * 0 kalau formatnya bukan ID3/FLAC. Untuk FLAC yang blok berikutnya belum terbaca, hasilnya cukup untuk membaca
 * kepala blok itu; panggil lagi setelah membaca ulang.
 */
export function tagSpan(b) {
  if (b.length >= 10 && b[0] === 0x49 && b[1] === 0x44 && b[2] === 0x33) return 10 + syncsafe(b, 6) + (b[5] & 0x10 ? 10 : 0);
  if (b.length >= 4 && str(b, 0, 4) === 'fLaC') {
    let o = 4;
    for (let k = 0; k < 64; k++) {
      if (o + 4 > b.length) return o + 4;
      const last = b[o] & 0x80;
      o += 4 + ((b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]);
      if (last) return o;
    }
    return o;
  }
  return 0;
}

export function parseTags(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (b.length < 12) return {};
  try {
    if (str(b, 0, 3) === 'ID3') return id3(b);
    if (str(b, 0, 4) === 'fLaC') return flac(b);
    if (str(b, 4, 4) === 'ftyp') {
      const top = atoms(b, 0, b.length);
      const moov = top.find((x) => x.type === 'moov');
      if (moov) return moov.start + moov.size <= b.length ? moovTags(b, moov.start, moov.size) : { moovAt: moov.start, moovSize: moov.size };
      const last = top[top.length - 1];
      if (last && last.start + last.size > b.length) return { moovAt: last.start + last.size };
    }
  } catch {
    /* tag rusak: abaikan */
  }
  return {};
}

/** Info dari atom moov yang dibaca terpisah (dimulai tepat di awal atom). */
export function parseMoov(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  try {
    if (b.length < 8 || str(b, 4, 4) !== 'moov') return {};
    return moovTags(b, 0, u32(b, 0));
  } catch {
    return {};
  }
}

/** Nama file sampul yang lazim di folder musik, urut dari yang paling cocok. */
export function coverScore(name, audioBase) {
  const n = String(name).toLowerCase();
  const m = n.match(/^(.*)\.(jpe?g|png|webp)$/);
  if (!m) return 0;
  const base = m[1];
  if (audioBase && base === String(audioBase).toLowerCase()) return 5;
  if (/^(cover|folder)$/.test(base)) return 4;
  if (/^(front|album ?art|albumart.*|artwork)$/.test(base)) return 3;
  if (/(cover|folder|front|artwork)/.test(base)) return 2;
  return 0;
}
