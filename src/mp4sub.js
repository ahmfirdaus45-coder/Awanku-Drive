// Ambil subtitel teks yang tertanam di MP4/M4V/MOV tanpa mengunduh videonya utuh (pasangan src/mkvsub.js).
//
// Cara: atom "moov" (daftar isi MP4, di depan atau belakang file) memuat posisi, ukuran, dan waktu tiap baris
// subtitel, jadi tiap baris dibaca langsung. Jenis yang dikenal: tx3g (mov_text, paling umum), wvtt, dan stpp (TTML).
// Pemutar web tidak menampilkan subtitel tertanam di MP4 sama sekali, jadi trek Indonesia juga dikeluarkan
// (indo: true, cukup disimpan jadi file tanpa diterjemahkan). Judul bab (chapter) bukan subtitel dan dilewati.
import { windowed, embeddedSub } from './mkvsub.js';
import { srtTime, cueTexts, guessLang } from './subtr.js';

export const MP4 = /\.(mp4|m4v|mov)$/i;
/** Format yang subtitel tertanamnya bisa dibaca. */
export const EMBED = /\.(mkv|mp4|m4v|mov)$/i;
const MOOV_MAX = 96 * 1024 * 1024;
const SAMPLE_MAX = 256 * 1024;
const CODECS = new Set(['tx3g', 'wvtt', 'stpp']);

const view = (b) => new DataView(b.buffer, b.byteOffset, b.byteLength);
const cc = (b, p) => String.fromCharCode(b[p], b[p + 1], b[p + 2], b[p + 3]);

/** Atom di b[from, to): [{ t, at (awal data), end }]. */
function boxes(b, from = 0, to = b.length) {
  const out = [], v = view(b);
  for (let p = from; p + 8 <= to;) {
    let n = v.getUint32(p), h = 8;
    if (n === 1) { if (p + 16 > to) break; n = Number(v.getBigUint64(p + 8)); h = 16; } else if (n === 0) n = to - p;
    if (n < h || p + n > to) break;
    out.push({ t: cc(b, p + 4), at: p + h, end: p + n });
    p += n;
  }
  return out;
}
const find = (b, box, ...path) => path.reduce((x, t) => x && boxes(b, x.at, x.end).find((y) => y.t === t), box);

/** Isi atom moov, atau null kalau bukan MP4. */
async function readMoov(rd, size) {
  for (let p = 0, n = 0; p + 8 <= size && n < 200; n++) {
    const h = await rd(p, 16);
    if (h.length < 8) return null;
    let len = view(h).getUint32(0), head = 8;
    const t = cc(h, 4);
    if (!/^[\w \u00a9-]{4}$/.test(t)) return null;
    if (len === 1) { if (h.length < 16) return null; len = Number(view(h).getBigUint64(8)); head = 16; } else if (len === 0) len = size - p;
    if (len < head) return null;
    if (t === 'moov') return len > MOOV_MAX ? null : rd(p + head, len - head);
    p += len;
  }
  return null;
}

function parseTrack(b, trak, movScale) {
  const v = view(b);
  const mdia = find(b, trak, 'mdia'), mdhd = mdia && find(b, mdia, 'mdhd'), hdlr = mdia && find(b, mdia, 'hdlr'), stbl = mdia && find(b, mdia, 'minf', 'stbl');
  const tkhd = find(b, trak, 'tkhd'), stsd = stbl && find(b, stbl, 'stsd');
  if (!mdhd || !hdlr || !stsd || !tkhd) return null;
  const v1 = b[mdhd.at] === 1, q = mdhd.at + (v1 ? 20 : 12);
  const packed = v.getUint16(q + (v1 ? 12 : 8));
  let lang = packed >= 0x400 && packed !== 0x7fff ? String.fromCharCode(...[10, 5, 0].map((s) => ((packed >> s) & 31) + 0x60)) : 'und';
  const elng = find(b, mdia, 'elng');
  if (elng) lang = new TextDecoder().decode(b.subarray(elng.at + 4, elng.end)).replace(/\0.*$/s, '').toLowerCase() || lang;
  const refs = [];
  const tref = find(b, trak, 'tref');
  if (tref) for (const r of boxes(b, tref.at, tref.end)) if (r.t === 'chap') for (let p = r.at; p + 4 <= r.end; p += 4) refs.push(v.getUint32(p));
  // Nama trek: judul di udta/name, atau nama handler
  const nm = find(b, trak, 'udta', 'name');
  const name = new TextDecoder().decode(nm ? b.subarray(nm.at, nm.end) : b.subarray(hdlr.at + 24, hdlr.end)).replace(/[^\p{L}\p{N} ()&._-]/gu, ' ').trim();
  // Mulai tertunda / dipotong lewat daftar edit
  let shift = 0;
  const elst = find(b, trak, 'edts', 'elst');
  if (elst) {
    const e1 = b[elst.at] === 1, w = e1 ? 20 : 12;
    for (let i = 0, p = elst.at + 8, n = v.getUint32(elst.at + 4); i < n && p + w <= elst.end; i++, p += w) {
      const dur = e1 ? Number(v.getBigUint64(p)) : v.getUint32(p), mt = e1 ? Number(v.getBigInt64(p + 8)) : v.getInt32(p + 4);
      if (mt < 0) { shift += (dur / movScale) * 1000; continue; }
      shift -= (mt / v.getUint32(q)) * 1000;
      break;
    }
  }
  return {
    id: v.getUint32(tkhd.at + (b[tkhd.at] === 1 ? 20 : 12)), on: !!(b[tkhd.at + 3] & 1), codec: stsd.end - stsd.at >= 16 ? cc(b, stsd.at + 12) : '',
    scale: v.getUint32(q) || 1000, lang, name, refs, stbl, shift,
  };
}

/** Posisi & waktu tiap sampel: [{ off, len, a, b (ms) }]. */
function samples(b, tr) {
  const v = view(b), T = (t) => find(b, tr.stbl, t);
  const stsz = T('stsz'), stsc = T('stsc'), stts = T('stts'), co = T('stco') || T('co64');
  if (!stsz || !stsc || !stts || !co) return [];
  const same = v.getUint32(stsz.at + 4), total = v.getUint32(stsz.at + 8);
  if (total > 200000) return [];
  const lens = Array.from({ length: total }, (_, i) => same || v.getUint32(stsz.at + 12 + i * 4));
  const big = co.t === 'co64', nCo = v.getUint32(co.at + 4), nSc = v.getUint32(stsc.at + 4), out = [];
  for (let c = 0, k = 0, e = 0; c < nCo && k < total; c++) {
    while (e + 1 < nSc && v.getUint32(stsc.at + 8 + (e + 1) * 12) <= c + 1) e++;
    let off = big ? Number(v.getBigUint64(co.at + 8 + c * 8)) : v.getUint32(co.at + 8 + c * 4);
    for (let i = v.getUint32(stsc.at + 12 + e * 12); i > 0 && k < total; i--, k++) { out.push({ off, len: lens[k] }); off += lens[k]; }
  }
  let t = 0, k = 0;
  for (let i = 0, n = v.getUint32(stts.at + 4); i < n; i++) {
    const d = v.getUint32(stts.at + 12 + i * 8);
    for (let j = v.getUint32(stts.at + 8 + i * 8); j > 0 && k < out.length; j--, k++) {
      out[k].a = (t / tr.scale) * 1000 + tr.shift; t += d; out[k].b = (t / tr.scale) * 1000 + tr.shift;
    }
  }
  return out.slice(0, k);
}

const tidy = (t) => t.replace(/\0/g, '').split(/\r\n?|\n|\u2028/).map((l) => l.trim()).filter(Boolean).join('\n');
const ttmlTime = (s) => {
  let m = /^(\d+):(\d+):(\d+)(?:[.,](\d+))?/.exec(s || '');
  if (m) return ((+m[1] * 60 + +m[2]) * 60 + +m[3]) * 1000 + +('0.' + (m[4] || 0)) * 1000;
  m = /^([\d.]+)(ms|s)$/.exec(s || '');
  return m ? +m[1] * (m[2] === 's' ? 1000 : 1) : null;
};
const unxml = (t) => t.replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

/** Isi satu sampel -> [{ a, b, text }]. */
function cuesOf(codec, d, s) {
  const dec = new TextDecoder();
  if (codec === 'tx3g') {
    if (d.length < 3) return [];
    const u = d.subarray(2, 2 + ((d[0] << 8) | d[1]));
    const text = u[0] === 0xfe && u[1] === 0xff ? new TextDecoder('utf-16be').decode(u) : u[0] === 0xff && u[1] === 0xfe ? new TextDecoder('utf-16le').decode(u) : dec.decode(u);
    return [{ a: s.a, b: s.b, text }];
  }
  if (codec === 'wvtt') {
    const t = boxes(d).filter((x) => x.t === 'vttc').map((x) => find(d, x, 'payl')).filter(Boolean).map((p) => unxml(dec.decode(d.subarray(p.at, p.end))));
    return t.length ? [{ a: s.a, b: s.b, text: t.join('\n') }] : [];
  }
  const out = [];
  for (const m of dec.decode(d).matchAll(/<(?:\w+:)?p\b([^>]*)>([\s\S]*?)<\/(?:\w+:)?p>/g)) {
    const at = (n) => new RegExp(`\\b${n}="([^"]*)"`).exec(m[1])?.[1];
    const a = ttmlTime(at('begin')), dur = ttmlTime(at('dur')), b = ttmlTime(at('end')) ?? (a != null && dur != null ? a + dur : null);
    out.push({ a: a ?? s.a, b: b ?? s.b, text: unxml(m[2].replace(/<(?:\w+:)?br\s*\/?>/g, '\n').replace(/<[^>]+>/g, '')) });
  }
  return out;
}

const isIndo = (t) => /^(id|in|ind)(-|$)/.test(t.lang) || /indo|bahasa/i.test(t.name);

/**
 * Subtitel teks tertanam di MP4. Hasil { text, ext: 'srt', label, lang, indo } atau null kalau tidak ada.
 * indoOnly: trek berbahasa asing tidak dibaca, hasilnya undefined (dipakai saat jatah penerjemah habis).
 */
export async function mp4Sub(read, size, { onProg, signal, indoOnly = false } = {}) {
  const rd = windowed(read, size);
  const b = await readMoov(rd, size);
  if (!b) return null;
  const root = { at: 0, end: b.length }, mvhd = find(b, root, 'mvhd');
  const movScale = (mvhd && view(b).getUint32(mvhd.at + (b[mvhd.at] === 1 ? 20 : 12))) || 1000;
  const all = boxes(b).filter((x) => x.t === 'trak').map((x) => parseTrack(b, x, movScale)).filter(Boolean);
  const chap = new Set(all.flatMap((t) => t.refs));
  const score = (t) => (isIndo(t) ? 16 : 0) + (/sign|song|forced/i.test(t.name) ? 0 : 4) + (/^en/.test(t.lang) ? 2 : 0) + (t.on ? 1 : 0);
  const subs = all.filter((t) => CODECS.has(t.codec) && !chap.has(t.id)).sort((x, y) => score(y) - score(x));
  for (const tr of subs) {
    if (indoOnly && !isIndo(tr) && tr.lang !== 'und') return undefined;
    const S = samples(b, tr).filter((s) => s.len > 2 && s.len <= SAMPLE_MAX && s.off + s.len <= size);
    const got = new Array(S.length);
    let next = 0, done = 0;
    const work = async () => {
      while (next < S.length) {
        if (signal?.aborted) throw new Error('CANCELLED');
        const i = next++;
        got[i] = cuesOf(tr.codec, await rd(S[i].off, S[i].len), S[i]);
        onProg?.(++done, S.length);
      }
    };
    await Promise.all([work(), work()]);
    const cues = got.flat().map((c) => ({ ...c, text: tidy(c.text) })).filter((c) => c.text && c.b > c.a && c.b > 0);
    if (cues.length < 3) continue; // trek kosong / cuma penanda: coba trek berikutnya
    const text = cues.map((c, i) => `${i + 1}\n${srtTime(c.a)} --> ${srtTime(c.b)}\n${c.text}\n`).join('\n');
    // Banyak MP4 tidak mencatat bahasanya: tebak dari isinya
    const indo = isIndo(tr) || (tr.lang === 'und' && guessLang(cueTexts(text, 'srt')) === 'id');
    if (indoOnly && !indo) return undefined;
    return { text, ext: 'srt', lang: indo ? 'id' : tr.lang, label: tr.name || 'Subtitle bawaan', indo };
  }
  return null;
}

/** Subtitel tertanam menurut jenis filenya (MKV atau MP4). */
export const embeddedText = (name, read, size, opts) => (MP4.test(name) ? mp4Sub : embeddedSub)(read, size, opts);
