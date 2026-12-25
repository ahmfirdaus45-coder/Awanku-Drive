// Ambil subtitel teks bawaan (yang ada di dalam file MKV) tanpa mengunduh videonya utuh, supaya bisa
// diterjemahkan otomatis seperti subtitel terpisah (lihat subtr.js / autosub.js).
//
// Cara: baca kepala file (Tracks, Info, SeekHead), lalu daftar Cues. mkvmerge (pembuat MKV paling umum,
// termasuk rilis anime) menulis posisi tiap baris subtitel di Cues, jadi tiap baris bisa dibaca langsung.
// Kalau Cues tidak memuat subtitel, cluster dijelajahi satu per satu hanya untuk file yang tidak terlalu
// besar (lihat WALK_MAX), karena cara itu membaca hampir seluruh file.
// read(offset, length) -> Promise<Uint8Array> disuntikkan pemanggil (tg.readAt), jadi bagian ini bisa dites.

import { guessLang, cueTexts } from './subtr.js';

export const WALK_MAX = 1536 * 1024 * 1024;

const ID = {
  Segment: 0x18538067, SeekHead: 0x114d9b74, Seek: 0x4dbb, SeekID: 0x53ab, SeekPos: 0x53ac,
  Info: 0x1549a966, TimeScale: 0x2ad7b1, Tracks: 0x1654ae6b, Track: 0xae, TrackNum: 0xd7, TrackType: 0x83,
  Codec: 0x86, CodecPriv: 0x63a2, Lang: 0x22b59c, LangBCP: 0x22b59d, Name: 0x536e, Default: 0x88, Forced: 0x55aa,
  Encodings: 0x6d80, Encoding: 0x6240, Compression: 0x5034, CompAlgo: 0x4254, CompSettings: 0x4255,
  Cues: 0x1c53bb6b, CuePoint: 0xbb, CueTime: 0xb3, CueTrackPos: 0xb7, CueTrack: 0xf7, CueCluster: 0xf1,
  CueRel: 0xf0, CueDur: 0xb2, Cluster: 0x1f43b675, Timestamp: 0xe7, SimpleBlock: 0xa3, BlockGroup: 0xa0,
  Block: 0xa1, BlockDur: 0x9b,
};
const TOP = new Set([ID.SeekHead, ID.Info, ID.Tracks, ID.Cues, ID.Cluster, 0x1043a770, 0x1941a469, 0x1254c367, 0xec]);
const TEXT_CODECS = { 'S_TEXT/UTF8': 'srt', 'S_TEXT/ASCII': 'srt', 'S_TEXT/ASS': 'ass', 'S_TEXT/SSA': 'ass', S_ASS: 'ass', S_SSA: 'ass', 'S_TEXT/WEBVTT': 'vtt' };
/** Subtitel gambar (Blu-ray PGS, DVD VobSub): isinya gambar, dibaca dengan OCR di server (lihat server/imgsub.js). */
export const IMAGE_CODECS = { 'S_HDMV/PGS': 'pgs', S_VOBSUB: 'vobsub' };

/** Angka panjang variabel EBML di b[p]. { len, val } atau null. unknown = semua bit 1 (ukuran tidak diketahui). */
export function vint(b, p, keepMarker = false) {
  if (p >= b.length) return null;
  const first = b[p];
  let len = 1, mask = 0x80;
  while (len <= 8 && !(first & mask)) { len++; mask >>= 1; }
  if (len > 8 || p + len > b.length) return null;
  let val = keepMarker ? first : first & (mask - 1);
  let allOnes = (first & (mask - 1)) === mask - 1;
  for (let i = 1; i < len; i++) { val = val * 256 + b[p + i]; if (b[p + i] !== 0xff) allOnes = false; }
  return { len, val, unknown: !keepMarker && allOnes };
}
/** Kepala elemen di b[p]: { id, size, head (panjang kepala), unknown }. */
export function elHead(b, p) {
  const i = vint(b, p, true);
  if (!i || i.len > 4) return null;
  const s = vint(b, p + i.len);
  if (!s) return null;
  return { id: i.val, size: s.val, head: i.len + s.len, unknown: s.unknown };
}
const uint = (b, p, n) => { let v = 0; for (let i = 0; i < n; i++) v = v * 256 + b[p + i]; return v; };
const str = (b, p, n) => new TextDecoder().decode(b.subarray(p, p + n)).replace(/\0+$/, '');

/** Anak-anak elemen di b[from, to): [{ id, at (awal data), size }]. */
function children(b, from, to) {
  const out = [];
  let p = from;
  while (p < to) {
    const h = elHead(b, p);
    if (!h) break;
    const at = p + h.head;
    const size = h.unknown ? to - at : h.size;
    out.push({ id: h.id, at, size });
    p = at + size;
  }
  return out;
}
const kids = (b, el) => children(b, el.at, Math.min(b.length, el.at + el.size));
const child = (b, el, id) => kids(b, el).find((c) => c.id === id);
const childUint = (b, el, id, def) => { const c = child(b, el, id); return c ? uint(b, c.at, c.size) : def; };

function parseTracks(b, el) {
  return kids(b, el).filter((t) => t.id === ID.Track).map((t) => {
    const codec = (() => { const c = child(b, t, ID.Codec); return c ? str(b, c.at, c.size) : ''; })();
    const priv = child(b, t, ID.CodecPriv);
    const lang = child(b, t, ID.LangBCP) || child(b, t, ID.Lang);
    const name = child(b, t, ID.Name);
    let comp = null;
    const enc = child(b, t, ID.Encodings);
    if (enc) {
      for (const e of kids(b, enc).filter((x) => x.id === ID.Encoding)) {
        const c = child(b, e, ID.Compression);
        if (!c) continue;
        const algo = childUint(b, c, ID.CompAlgo, 0);
        const st = child(b, c, ID.CompSettings);
        comp = { algo, settings: st ? b.slice(st.at, st.at + st.size) : new Uint8Array(0) };
      }
    }
    return {
      num: childUint(b, t, ID.TrackNum, 0),
      type: childUint(b, t, ID.TrackType, 0),
      codec,
      priv: priv ? b.slice(priv.at, priv.at + priv.size) : null,
      lang: lang ? str(b, lang.at, lang.size).toLowerCase() : 'eng',
      name: name ? str(b, name.at, name.size) : '',
      def: childUint(b, t, ID.Default, 1) === 1,
      forced: childUint(b, t, ID.Forced, 0) === 1,
      comp,
    };
  });
}

const isIndo = (t) => /^(id|in|ind)(-|$)/.test(t.lang) || /indo|bahasa/i.test(t.name);

/**
 * Trek subtitel teks yang paling cocok. Trek Indonesia didahulukan: cukup dikeluarkan jadi file di sebelah video
 * (tanpa diterjemahkan), supaya bisa dipakai pemutar yang tidak membaca subtitel di dalam MKV (web, AniDrive).
 * Kalau tidak ada, trek yang paling cocok diterjemahkan (Inggris, bukan "forced"/papan tulisan). null kalau tidak ada.
 */
export function chooseTrack(tracks) {
  const subs = tracks.filter((t) => t.type === 0x11 && TEXT_CODECS[t.codec]);
  if (!subs.length) return null;
  const score = (t) => (isIndo(t) ? 16 : 0) + (t.forced || /sign|song|forced/i.test(t.name) ? 0 : 4) + (/^en/.test(t.lang) ? 2 : 0) + (t.def ? 1 : 0);
  return subs.slice().sort((a, b) => score(b) - score(a))[0];
}

/**
 * Trek subtitel gambar yang paling cocok dibaca. Trek Indonesia didahulukan (cukup dibaca, tanpa diterjemahkan).
 * null kalau tidak ada, atau kalau sudah ada trek subtitel teks Indonesia (pemutar memilihnya sendiri).
 */
export function chooseImageTrack(tracks) {
  const all = tracks.filter((t) => t.type === 0x11);
  if (all.some((t) => TEXT_CODECS[t.codec] && isIndo(t))) return null;
  const subs = all.filter((t) => IMAGE_CODECS[t.codec]);
  if (!subs.length) return null;
  const score = (t) => (isIndo(t) ? 16 : 0) + (t.forced || /sign|song|forced/i.test(t.name) ? 0 : 4) + (/^en/.test(t.lang) ? 2 : 0) + (t.def ? 1 : 0);
  return subs.slice().sort((a, b) => score(b) - score(a))[0];
}
export const isIndoTrack = isIndo;

async function inflate(data) {
  if (typeof DecompressionStream !== 'function') throw new Error('zlib tidak didukung');
  const s = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate'));
  return new Uint8Array(await new Response(s).arrayBuffer());
}
async function decode(track, data) {
  const c = track.comp;
  if (!c) return data;
  if (c.algo === 3) { const o = new Uint8Array(c.settings.length + data.length); o.set(c.settings); o.set(data, c.settings.length); return o; }
  if (c.algo === 0) return inflate(data);
  throw new Error('kompresi subtitel tidak didukung');
}

/** Isi blok (SimpleBlock atau Block di dalam BlockGroup) di b[el]: { track, rel, data, dur }. */
function parseBlock(b, el) {
  let blk = el, dur = null;
  if (el.id === ID.BlockGroup) {
    blk = child(b, el, ID.Block);
    const d = child(b, el, ID.BlockDur);
    if (d) dur = uint(b, d.at, d.size);
    if (!blk) return null;
  }
  const tn = vint(b, blk.at);
  if (!tn) return null;
  const p = blk.at + tn.len;
  let rel = (b[p] << 8) | b[p + 1];
  if (rel & 0x8000) rel -= 0x10000;
  const flags = b[p + 2];
  if (flags & 0x06) return null; // lacing: tidak dipakai untuk subtitel
  return { track: tn.val, rel, data: b.subarray(p + 3, blk.at + blk.size), dur };
}

/** Pembaca dengan cache jendela 64 KB di atas read(off, len). */
export function windowed(read, size) {
  const W = 64 * 1024;
  const win = new Map();
  const get = (i) => {
    if (!win.has(i)) {
      const p = read(i * W, Math.min(W, size - i * W)).then((u) => new Uint8Array(u));
      p.catch(() => win.delete(i));
      win.set(i, p);
      if (win.size > 64) win.delete(win.keys().next().value);
    }
    return win.get(i);
  };
  return async (off, len) => {
    len = Math.max(0, Math.min(len, size - off));
    const out = new Uint8Array(len);
    for (let i = Math.floor(off / W); i * W < off + len; i++) {
      const w = await get(i);
      const a = Math.max(off, i * W), z = Math.min(off + len, i * W + w.length);
      if (z > a) out.set(w.subarray(a - i * W, z - i * W), a - off);
      if (w.length < W) break;
    }
    return out;
  };
}

/** Baca satu elemen utuh di posisi `off` file (maks `max` byte). */
async function readEl(rd, off, max = 4 * 1024 * 1024) {
  let b = await rd(off, 16);
  const h = elHead(b, 0);
  if (!h || h.unknown) return null;
  const total = h.head + h.size;
  if (total > max) return null;
  if (total > b.length) b = await rd(off, total);
  return { b, el: { id: h.id, at: h.head, size: h.size } };
}

const pad = (n, w = 2) => String(n).padStart(w, '0');
const assTime = (ms) => { const cs = Math.round(ms / 10); return `${Math.floor(cs / 360000)}:${pad(Math.floor(cs / 6000) % 60)}:${pad(Math.floor(cs / 100) % 60)}.${pad(cs % 100)}`; };
const srtTime = (ms) => { ms = Math.max(0, Math.round(ms)); return `${pad(Math.floor(ms / 3600000))}:${pad(Math.floor(ms / 60000) % 60)}:${pad(Math.floor(ms / 1000) % 60)},${pad(ms % 1000, 3)}`; };
const ASS_FMT = 'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text';

/** Susun file subtitel dari baris { a, b (ms), text (isi blok) }. Hasil { text, ext }. */
export function buildSubFile(track, cues) {
  const ext = TEXT_CODECS[track.codec];
  cues = cues.slice().sort((x, y) => x.a - y.a || x.order - y.order);
  if (ext === 'ass') {
    let head = track.priv ? new TextDecoder().decode(track.priv).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trimEnd() : '[Script Info]\nScriptType: v4.00+';
    if (!/^\[events\]/im.test(head)) head += `\n\n[Events]\n${ASS_FMT}`;
    else if (!/\[events\]\s*\n\s*format\s*:/i.test(head)) head = head.replace(/^\[events\]\s*$/im, `[Events]\n${ASS_FMT}`);
    const lines = cues.map((c) => {
      // Isi blok ASS di MKV: ReadOrder, Layer, Style, Name, MarginL, MarginR, MarginV, Effect, Text
      const f = c.text.split(',');
      if (f.length < 9) return null;
      return `Dialogue: ${f[1]},${assTime(c.a)},${assTime(c.b)},${f.slice(2).join(',')}`;
    }).filter(Boolean);
    return { ext: 'ass', text: `${head}\n${lines.join('\n')}\n` };
  }
  const body = cues.map((c, i) => `${i + 1}\n${srtTime(c.a)} --> ${srtTime(c.b)}\n${c.text.replace(/\r\n?/g, '\n').trim()}\n`);
  return { ext: 'srt', text: body.join('\n') };
}

/**
 * Blok satu trek subtitel bawaan MKV. choose(tracks) memilih treknya. Hasil { tr, out: [{ a, b (ms), data, dur }] }
 * (data sudah dibuka kompresinya; dur false = durasi tidak tercatat, b hanya perkiraan 3 detik) atau null.
 */
async function extract(read, size, choose, { onProg, signal, walkMax = WALK_MAX, workers = 2 } = {}) {
  const rd = windowed(read, size);
  const cancelled = () => { if (signal?.aborted) throw new Error('CANCELLED'); };
  const b = await rd(0, Math.min(1024, size));
  const eb = elHead(b, 0);
  if (!eb || eb.id !== 0x1a45dfa3) return null; // bukan EBML/Matroska
  const sh = elHead(b, eb.head + eb.size);
  if (!sh || sh.id !== ID.Segment) return null;
  const seg = eb.head + eb.size + sh.head; // awal data Segment, patokan semua posisi
  const segEnd = sh.unknown ? size : Math.min(size, seg + sh.size);

  let tracks = null, scale = 1000000, cuesAt = null, firstCluster = null;
  const pos = {};
  const useSeek = (sb, el) => {
    for (const s of kids(sb, el).filter((x) => x.id === ID.Seek)) {
      const idEl = child(sb, s, ID.SeekID), pEl = child(sb, s, ID.SeekPos);
      if (idEl && pEl) pos[uint(sb, idEl.at, idEl.size)] ??= seg + uint(sb, pEl.at, pEl.size);
    }
  };
  // Elemen tingkat atas sampai cluster pertama (lampiran font bisa berukuran MB, jadi dilompati)
  for (let p = seg, n = 0; p < segEnd && n < 64; n++) {
    cancelled();
    const h = elHead(await rd(p, 16), 0);
    if (!h) break;
    if (h.id === ID.Cluster) { firstCluster = p; break; }
    if (h.unknown) break;
    if ([ID.SeekHead, ID.Info, ID.Tracks].includes(h.id) && h.size < 4 * 1024 * 1024) {
      const r = await readEl(rd, p);
      if (r) {
        if (h.id === ID.SeekHead) useSeek(r.b, r.el);
        else if (h.id === ID.Info) scale = childUint(r.b, r.el, ID.TimeScale, 1000000);
        else tracks = parseTracks(r.b, r.el);
      }
    } else if (h.id === ID.Cues) pos[ID.Cues] ??= p;
    p += h.head + h.size;
  }
  if (!tracks && pos[ID.Tracks] != null) { const r = await readEl(rd, pos[ID.Tracks]); if (r) tracks = parseTracks(r.b, r.el); }
  if (!tracks) return null;
  const tr = choose(tracks);
  if (!tr) return null;
  cuesAt = pos[ID.Cues] ?? null;
  const ms = (ticks) => (ticks * scale) / 1e6;
  const out = [];

  // 1) Lewat Cues: posisi tiap baris subtitel sudah tercatat
  let viaCues = false;
  if (cuesAt != null) {
    const r = await readEl(rd, cuesAt, 16 * 1024 * 1024);
    if (r) {
      const pts = [];
      for (const cp of kids(r.b, r.el).filter((x) => x.id === ID.CuePoint)) {
        const t = childUint(r.b, cp, ID.CueTime, 0);
        for (const tp of kids(r.b, cp).filter((x) => x.id === ID.CueTrackPos)) {
          if (childUint(r.b, tp, ID.CueTrack, 0) !== tr.num) continue;
          const rel = child(r.b, tp, ID.CueRel);
          if (!rel) continue;
          pts.push({ t, cl: childUint(r.b, tp, ID.CueCluster, 0), rel: uint(r.b, rel.at, rel.size), dur: childUint(r.b, tp, ID.CueDur, null) });
        }
      }
      if (pts.length) {
        viaCues = true;
        const heads = new Map(); // posisi cluster -> awal data cluster
        let done = 0, next = 0;
        const work = async () => {
          while (next < pts.length) {
            cancelled();
            const p = pts[next++];
            const cAt = seg + p.cl;
            if (!heads.has(cAt)) heads.set(cAt, rd(cAt, 16).then((h) => { const e = elHead(h, 0); return e && e.id === ID.Cluster ? cAt + e.head : null; }));
            const data0 = await heads.get(cAt);
            if (data0 != null) {
              const r2 = await readEl(rd, data0 + p.rel, 1024 * 1024);
              const blk = r2 && parseBlock(r2.b, r2.el);
              if (blk && blk.track === tr.num) {
                const data = await decode(tr, blk.data);
                const d = p.dur ?? blk.dur;
                out.push({ a: ms(p.t), b: ms(p.t + (d ?? 3000 * 1e6 / scale)), data, dur: d != null, order: out.length });
              }
            }
            onProg?.(++done, pts.length);
          }
        };
        // Tiap baris dibaca terpisah (lambat karena jeda tiap permintaan ke Telegram): beberapa sekaligus
        await Promise.all(Array.from({ length: workers }, work));
      }
    }
  }

  // 2) Jelajah cluster (file kecil saja)
  if (!viaCues) {
    if (size > walkMax || firstCluster == null) return null;
    let p = firstCluster;
    while (p < segEnd) {
      cancelled();
      const h = elHead(await rd(p, 16), 0);
      if (!h) break;
      if (h.id !== ID.Cluster) { if (h.unknown) break; p += h.head + h.size; continue; }
      const cEnd = h.unknown ? segEnd : p + h.head + h.size;
      let q = p + h.head, base = 0;
      while (q < cEnd) {
        const e = elHead(await rd(q, 16), 0);
        if (!e || e.unknown) break;
        if (e.id === ID.Cluster || TOP.has(e.id)) { break; }
        if (e.id === ID.Timestamp) base = uint(await rd(q + e.head, e.size), 0, e.size);
        else if (e.id === ID.SimpleBlock || e.id === ID.BlockGroup) {
          // Nomor trek ada di awal isi blok: cukup baca beberapa byte dulu
          const peek = await rd(q + e.head, 16);
          let tn = null;
          if (e.id === ID.SimpleBlock) tn = vint(peek, 0)?.val;
          else { const bh = elHead(peek, 0); if (bh?.id === ID.Block) tn = vint(peek, bh.head)?.val; }
          if (tn === tr.num && e.size < 1024 * 1024) {
            const r2 = await readEl(rd, q, 1024 * 1024);
            const blk = r2 && parseBlock(r2.b, r2.el);
            if (blk) {
              const data = await decode(tr, blk.data);
              const t = base + blk.rel;
              out.push({ a: ms(t), b: ms(t + (blk.dur ?? 3000 * 1e6 / scale)), data, dur: blk.dur != null, order: out.length });
            }
          }
        }
        q += e.head + e.size;
      }
      onProg?.(Math.min(p, size), size);
      p = h.unknown ? q : cEnd;
    }
  }
  return { tr, out };
}

/**
 * Subtitel teks bawaan MKV. Hasil { text, ext ('ass'|'srt'), label, lang } atau null kalau tidak ada / sudah ada
 * trek Indonesia. read(off, len): baca byte file. size: ukuran file. onProg(selesai, total) opsional.
 */
export async function embeddedSub(read, size, opts = {}) {
  let foreign = false;
  // indoOnly (jatah penerjemah habis): trek berbahasa asing tidak dibaca, hasilnya undefined
  const pick = (tracks) => { const t = chooseTrack(tracks); if (t && opts.indoOnly && !isIndo(t) && t.lang !== 'und') { foreign = true; return null; } return t; };
  const r = await extract(read, size, pick, opts);
  if (foreign) return undefined;
  if (!r || r.out.length < 3) return null;
  const dec = new TextDecoder();
  const f = buildSubFile(r.tr, r.out.map((c) => ({ ...c, text: dec.decode(c.data) })));
  // Banyak MKV tidak mencatat bahasanya: tebak dari isinya
  const indo = isIndo(r.tr) || (r.tr.lang === 'und' && guessLang(cueTexts(f.text, f.ext)) === 'id');
  if (opts.indoOnly && !indo) return undefined;
  return { ...f, lang: indo ? 'id' : r.tr.lang, label: r.tr.name || 'Subtitle bawaan', indo };
}

/** Daftar trek MKV saja (cukup membaca kepala file), atau null kalau bukan MKV. */
export async function mkvTracks(read, size, opts = {}) {
  let got = null;
  await extract(read, size, (t) => { got = t; return null; }, opts);
  return got;
}
/** Ada trek subtitel teks berbahasa Indonesia? (cek murah sebelum membaca isinya) */
export const hasIndoText = (tracks) => (tracks || []).some((t) => t.type === 0x11 && TEXT_CODECS[t.codec] && isIndo(t));

/**
 * Subtitel gambar bawaan MKV (PGS/VobSub), masih berupa blok mentah: { track, blocks: [{ a, b, data, dur }] }
 * urut waktu, atau null kalau tidak ada / sudah ada subtitel teks Indonesia.
 */
export async function embeddedImageSub(read, size, opts = {}) {
  const r = await extract(read, size, chooseImageTrack, opts);
  if (!r || !r.out.length) return null;
  const blocks = r.out.slice().sort((x, y) => x.a - y.a || x.order - y.order);
  return { track: r.tr, kind: IMAGE_CODECS[r.tr.codec], blocks };
}
