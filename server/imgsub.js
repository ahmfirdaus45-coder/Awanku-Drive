// Subtitel gambar bawaan MKV (Blu-ray PGS, DVD VobSub) diubah jadi subtitel teks: tiap gambar subtitel digambar
// ulang jadi PNG kecil, dibaca Gemini (OCR) beberapa puluh sekaligus, lalu disusun jadi SRT. Kalau bahasanya
// sudah Indonesia, SRT itu langsung dipakai; kalau bukan, diterjemahkan seperti subtitel teks biasa.
// Dijalankan server pemindahan di GitHub Actions (lihat server/subs.js), bukan di aplikasi.
import { deflateSync } from 'node:zlib';
import { embeddedImageSub, isIndoTrack } from '../src/mkvsub.js';
import { guessLang, srtTime } from '../src/subtr.js';

/** Gambar per permintaan OCR (jatah gratis Gemini dihitung per permintaan, jadi dikirim banyak sekaligus). */
export const OCR_BATCH = 40;
/** Lebar maksimum gambar yang dikirim (subtitel 1080p diperkecil; tulisan tetap terbaca). */
const MAX_W = 960;
/** Satu subtitel paling lama tampil kalau akhirnya tidak tercatat. */
const MAX_SHOW = 8000;

const u16 = (b, p) => (b[p] << 8) | b[p + 1];

// ---------------- PGS (Blu-ray) ----------------

const ycc = (y, cr, cb) => {
  const c = (v) => Math.max(0, Math.min(255, Math.round(v)));
  return [c(y + 1.402 * (cr - 128)), c(y - 0.344136 * (cb - 128) - 0.714136 * (cr - 128)), c(y + 1.772 * (cb - 128))];
};

/** Gambar RLE PGS -> indeks warna per piksel. */
export function pgsRle(data, w, h) {
  const px = new Uint8Array(w * h);
  let x = 0, y = 0, i = 0;
  while (i < data.length && y < h) {
    const b = data[i++];
    let run = 1, col = b;
    if (b === 0) {
      const f = data[i++];
      if (f === 0) { x = 0; y++; continue; }
      if (!(f & 0x40)) run = f & 0x3f; else run = ((f & 0x3f) << 8) | data[i++];
      col = f & 0x80 ? data[i++] : 0;
    }
    for (let k = 0; k < run && x < w; k++) px[y * w + x++] = col;
  }
  return px;
}

/**
 * Blok PGS (tiap blok berisi segmen tanpa kepala "PG") -> [{ a, b, w, h, rgba }]. Satu tampilan berakhir saat
 * tampilan berikutnya mulai (biasanya tampilan kosong) atau setelah durasinya habis.
 */
export function pgsFrames(blocks) {
  const pal = new Map(), obj = new Map();
  let pcs = null;
  const shows = [];
  for (const bl of blocks) {
    const d = bl.data;
    for (let p = 0; p + 3 <= d.length;) {
      const type = d[p], len = u16(d, p + 1), s = p + 3;
      p = s + len;
      if (p > d.length) break;
      if (type === 0x16) { // PCS: susunan tampilan
        const n = d[s + 10];
        const objs = [];
        for (let k = 0, q = s + 11; k < n && q + 8 <= s + len; k++) {
          objs.push({ id: u16(d, q), x: u16(d, q + 4), y: u16(d, q + 6) });
          q += d[q + 3] & 0x80 ? 16 : 8;
        }
        pcs = { pal: d[s + 9], objs, state: d[s + 7] };
        if (d[s + 7] & 0x80) { obj.clear(); } // awal "epoch" baru: objek lama tidak berlaku
      } else if (type === 0x14) { // PDS: palet
        const id = d[s];
        const m = pal.get(id) || new Map();
        for (let q = s + 2; q + 5 <= s + len; q += 5) m.set(d[q], [...ycc(d[q + 1], d[q + 2], d[q + 3]), d[q + 4]]);
        pal.set(id, m);
      } else if (type === 0x15) { // ODS: gambar (bisa terpotong ke beberapa segmen)
        const id = u16(d, s), seq = d[s + 3];
        if (seq & 0x80) obj.set(id, { w: u16(d, s + 7), h: u16(d, s + 9), parts: [d.subarray(s + 11, s + len)] });
        else obj.get(id)?.parts.push(d.subarray(s + 4, s + len));
      } else if (type === 0x80 && pcs) { // END: tampilan lengkap
        const prev = shows[shows.length - 1];
        if (prev && prev.b == null) prev.b = bl.a;
        if (pcs.objs.length) {
          const P = pal.get(pcs.pal) || new Map();
          const items = pcs.objs.map((o) => ({ ...o, ob: obj.get(o.id) })).filter((o) => o.ob && o.ob.w && o.ob.h);
          if (items.length) {
            const x0 = Math.min(...items.map((o) => o.x)), y0 = Math.min(...items.map((o) => o.y));
            const w = Math.max(...items.map((o) => o.x + o.ob.w)) - x0, h = Math.max(...items.map((o) => o.y + o.ob.h)) - y0;
            const rgba = new Uint8Array(w * h * 4);
            for (const o of items) {
              const parts = o.ob.parts, all = new Uint8Array(parts.reduce((a, x) => a + x.length, 0));
              let k = 0; for (const x of parts) { all.set(x, k); k += x.length; }
              const px = pgsRle(all, o.ob.w, o.ob.h);
              for (let yy = 0; yy < o.ob.h; yy++) for (let xx = 0; xx < o.ob.w; xx++) {
                const c = P.get(px[yy * o.ob.w + xx]);
                if (!c || !c[3]) continue;
                const t = ((o.y - y0 + yy) * w + (o.x - x0 + xx)) * 4;
                rgba[t] = c[0]; rgba[t + 1] = c[1]; rgba[t + 2] = c[2]; rgba[t + 3] = c[3];
              }
            }
            shows.push({ a: bl.a, b: null, durEnd: bl.dur ? bl.b : null, w, h, rgba });
          }
        }
        pcs = null;
      }
    }
  }
  for (const s of shows) s.b = Math.min(s.b ?? s.durEnd ?? s.a + 4000, s.durEnd ?? Infinity, s.a + MAX_SHOW);
  return shows.map(({ a, b, w, h, rgba }) => ({ a, b, w, h, rgba }));
}

// ---------------- VobSub (DVD) ----------------

/** Palet 16 warna dari CodecPrivate (.idx): [[r,g,b], ...]. */
export function vobPalette(priv) {
  const t = priv ? new TextDecoder().decode(priv) : '';
  const m = t.match(/palette:\s*([0-9a-f,\s]+)/i);
  const hex = m ? m[1].split(',').map((x) => x.trim()).filter(Boolean) : [];
  const out = hex.slice(0, 16).map((h) => [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)]);
  // Palet bawaan kalau kosong: latar, putih, hitam, abu-abu
  while (out.length < 16) out.push([[0, 0, 0], [255, 255, 255], [0, 0, 0], [128, 128, 128]][out.length % 4]);
  return out;
}

function vobRle(d, start, end, w, rows, px, row0) {
  let n = start * 2; // posisi dalam nibble
  const nib = () => { const b = d[n >> 1]; const v = n & 1 ? b & 0x0f : b >> 4; n++; return v; };
  for (let y = row0; y < rows && (n >> 1) < end; y += 2) {
    let x = 0;
    while (x < w && (n >> 1) < end) {
      let v = nib();
      if (v < 0x4) { v = (v << 4) | nib(); if (v < 0x10) { v = (v << 4) | nib(); if (v < 0x40) v = (v << 4) | nib(); } }
      const col = v & 3;
      let run = v >> 2;
      if (run === 0) run = w - x;
      for (let k = 0; k < run && x < w; k++) px[y * w + x++] = col;
    }
    if (n & 1) n++; // tiap baris mulai di batas byte
  }
}

/** Satu paket SPU VobSub -> { w, h, rgba, stop (ms sejak mulai) } atau null. */
export function vobFrame(d, palette) {
  if (d.length < 4) return null;
  const ctl = u16(d, 2);
  let colors = [0, 1, 2, 3], alpha = [0, 15, 15, 15], box = null, offs = null, stop = null;
  for (let at = ctl, guard = 0; at + 4 <= d.length && guard < 32; guard++) {
    const delay = u16(d, at), next = u16(d, at + 2);
    let p = at + 4;
    while (p < d.length) {
      const c = d[p++];
      if (c === 0xff) break;
      if (c === 0x02) stop = (delay * 1024) / 90;
      else if (c === 0x03) { colors = [d[p + 1] & 0x0f, d[p + 1] >> 4, d[p] & 0x0f, d[p] >> 4]; p += 2; }
      else if (c === 0x04) { alpha = [d[p + 1] & 0x0f, d[p + 1] >> 4, d[p] & 0x0f, d[p] >> 4]; p += 2; }
      else if (c === 0x05) { box = { x1: (d[p] << 4) | (d[p + 1] >> 4), x2: ((d[p + 1] & 0x0f) << 8) | d[p + 2], y1: (d[p + 3] << 4) | (d[p + 4] >> 4), y2: ((d[p + 4] & 0x0f) << 8) | d[p + 5] }; p += 6; }
      else if (c === 0x06) { offs = [u16(d, p), u16(d, p + 2)]; p += 4; }
      else if (c === 0x00 || c === 0x01) { /* mulai tampil */ }
      else break; // perintah tidak dikenal: berhenti membaca urutan ini
    }
    if (next === at || next < at) break;
    at = next;
  }
  if (!box || !offs) return null;
  const w = box.x2 - box.x1 + 1, h = box.y2 - box.y1 + 1;
  if (w <= 0 || h <= 0 || w > 2000 || h > 2000) return null;
  const px = new Uint8Array(w * h);
  vobRle(d, offs[0], ctl, w, h, px, 0);
  vobRle(d, offs[1], ctl, w, h, px, 1);
  const rgba = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const k = px[i], a = alpha[k];
    if (!a) continue;
    const c = palette[colors[k]] || [255, 255, 255];
    rgba[i * 4] = c[0]; rgba[i * 4 + 1] = c[1]; rgba[i * 4 + 2] = c[2]; rgba[i * 4 + 3] = Math.round((a * 255) / 15);
  }
  return { w, h, rgba, stop };
}

/** Blok VobSub -> [{ a, b, w, h, rgba }]. */
export function vobFrames(blocks, priv) {
  const pal = vobPalette(priv);
  const out = [];
  blocks.forEach((bl, i) => {
    const f = vobFrame(bl.data, pal);
    if (!f) return;
    const nextA = blocks[i + 1]?.a ?? Infinity;
    const end = f.stop ? bl.a + f.stop : bl.dur ? bl.b : Math.min(nextA, bl.a + 4000);
    out.push({ a: bl.a, b: Math.min(end, nextA, bl.a + MAX_SHOW), w: f.w, h: f.h, rgba: f.rgba });
  });
  return out;
}

// ---------------- gambar untuk OCR ----------------

const CRC = (() => { const t = new Int32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c; } return t; })();
const crc32 = (b) => { let c = -1; for (const x of b) c = CRC[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ -1) >>> 0; };
const chunk = (type, data) => {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'ascii');
  Buffer.from(data).copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
};
/** PNG abu-abu 8 bit dari piksel (w*h byte). */
export function pngGray(w, h, gray) {
  const raw = Buffer.alloc((w + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w + 1)] = 0; Buffer.from(gray.buffer, gray.byteOffset + y * w, w).copy(raw, y * (w + 1) + 1); }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 0;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

/**
 * Gambar subtitel -> PNG siap OCR, atau null kalau kosong. Bagian transparan dipotong, gambar besar diperkecil,
 * warna dijadikan abu-abu di atas latar yang kontras (tulisan terang di latar gelap, tulisan gelap di latar terang).
 */
export function toPng(f) {
  const { w, h, rgba } = f;
  let x0 = w, y0 = h, x1 = -1, y1 = -1, lum = 0, wt = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4, a = rgba[i + 3];
    if (a < 24) continue;
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    lum += (0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2]) * a; wt += a;
  }
  if (x1 < 0 || (x1 - x0 + 1) * (y1 - y0 + 1) < 12) return null;
  const bg = wt && lum / wt < 110 ? 255 : 0;
  const pad = 8;
  const cw = x1 - x0 + 1, ch = y1 - y0 + 1;
  const sc = Math.min(1, (MAX_W - 2 * pad) / cw);
  const W = Math.max(1, Math.round(cw * sc)) + 2 * pad, H = Math.max(1, Math.round(ch * sc)) + 2 * pad;
  const g = new Uint8Array(W * H).fill(bg);
  for (let y = 0; y < H - 2 * pad; y++) for (let x = 0; x < W - 2 * pad; x++) {
    // rata-rata kotak sumber (pengecilan halus)
    const sx0 = x0 + Math.floor(x / sc), sx1 = Math.max(sx0 + 1, x0 + Math.floor((x + 1) / sc));
    const sy0 = y0 + Math.floor(y / sc), sy1 = Math.max(sy0 + 1, y0 + Math.floor((y + 1) / sc));
    let v = 0, n = 0;
    for (let yy = sy0; yy < Math.min(sy1, y1 + 1); yy++) for (let xx = sx0; xx < Math.min(sx1, x1 + 1); xx++) {
      const i = (yy * w + xx) * 4, a = rgba[i + 3] / 255;
      const l = 0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2];
      v += l * a + bg * (1 - a); n++;
    }
    g[(y + pad) * W + x + pad] = n ? Math.round(v / n) : bg;
  }
  return pngGray(W, H, g);
}

/** Tampilan berurutan dengan gambar sama (PGS sering mengirim ulang gambar yang sama) digabung jadi satu. */
export function mergeSame(frames) {
  const out = [];
  for (const f of frames) {
    const last = out[out.length - 1];
    if (last && last.png.equals(f.png) && f.a - last.b < 250) last.b = Math.max(last.b, f.b);
    else out.push({ ...f });
  }
  return out;
}

/** Susun SRT dari tampilan [{ a, b }] dan teksnya (yang kosong dilewati). */
export function buildSrt(frames, texts) {
  const rows = [];
  frames.forEach((f, i) => {
    const t = String(texts[i] || '').replace(/\r\n?/g, '\n').split('\n').map((x) => x.trim()).filter(Boolean).join('\n');
    if (t) rows.push(`${rows.length + 1}\n${srtTime(f.a)} --> ${srtTime(Math.max(f.b, f.a + 300))}\n${t}\n`);
  });
  return rows.join('\n');
}

/**
 * Baca subtitel gambar video MKV. ocr(pngs) -> { t: [...] } (satu teks per gambar). Hasil { text (SRT), ext: 'srt',
 * lang ('id' kalau sudah Indonesia), lines, requests } atau null kalau tidak ada subtitel gambar.
 */
export async function readImageSub(read, size, { ocr, signal, batch = OCR_BATCH, onProg } = {}) {
  const src = await embeddedImageSub(read, size, { signal });
  if (!src) return null;
  const raw = src.kind === 'pgs' ? pgsFrames(src.blocks) : vobFrames(src.blocks, src.track.priv);
  const frames = mergeSame(raw.map((f) => ({ a: f.a, b: f.b, png: toPng(f) })).filter((f) => f.png));
  if (frames.length < 3) return { text: '', ext: 'srt', lang: '', lines: 0, requests: 0, empty: true };
  const texts = new Array(frames.length).fill('');
  let requests = 0;
  for (let i = 0; i < frames.length; i += batch) {
    if (signal?.aborted) throw new Error('CANCELLED');
    const part = frames.slice(i, i + batch);
    const j = await ocr(part.map((f) => f.png));
    requests++;
    (j?.t || []).forEach((t, k) => { texts[i + k] = t; });
    onProg?.(Math.min(i + batch, frames.length), frames.length);
  }
  const text = buildSrt(frames, texts);
  const lines = texts.filter((t) => String(t).trim()).length;
  const lang = isIndoTrack(src.track) || guessLang(texts) === 'id' ? 'id' : guessLang(texts) || src.track.lang;
  return { text, ext: 'srt', lang, lines, requests, label: src.track.name || 'Subtitle gambar' };
}

/** Gambar subtitel siap dibaca (tanpa OCR): { frames: [{ a, b, png }], lang (bahasa trek) } atau null. */
export async function imageFrames(read, size, { signal, workers } = {}) {
  const src = await embeddedImageSub(read, size, { signal, workers });
  if (!src) return null;
  const raw = src.kind === 'pgs' ? pgsFrames(src.blocks) : vobFrames(src.blocks, src.track.priv);
  const frames = mergeSame(raw.map((f) => ({ a: f.a, b: f.b, png: toPng(f) })).filter((f) => f.png));
  return { frames, lang: isIndoTrack(src.track) ? 'id' : src.track.lang };
}
