// Subtitel terpisah (seperti Google Drive / VLC): file .srt / .vtt / .ass / .ssa di folder yang sama
// dengan nama depan sama seperti videonya ("Ep 01.mkv" + "Ep 01.srt" atau "Ep 01.id.srt") ikut
// dimuat saat video diputar. Pemutar bawaan APK membaca formatnya langsung; browser butuh WebVTT,
// jadi SRT/ASS diubah dulu.

export const SUB_EXTS = ['srt', 'vtt', 'ass', 'ssa'];
/** Label subtitel hasil baca hardsub; pemutar bawaan APK mengenalinya dari label ini (tampil hanya saat zoom). */
export const HARDSUB_LABEL = 'Indonesia (hardsub)';
/** Batas ukuran file subtitel yang dimuat (subtitel normal cuma puluhan sampai ratusan KB). */
export const SUB_MAX = 3 * 1024 * 1024;

const extOf = (n) => { const i = n.lastIndexOf('.'); return i > 0 ? n.slice(i + 1).toLowerCase() : ''; };
const baseOf = (n) => { const i = n.lastIndexOf('.'); return i > 0 ? n.slice(0, i) : n; };
export const isSub = (name) => SUB_EXTS.includes(extOf(name || ''));

// Penanda bahasa yang umum di nama file subtitel
const LANGS = [
  ['id', 'Indonesia', ['id', 'in', 'ind', 'indo', 'indonesia', 'indonesian', 'bahasa']],
  ['en', 'English', ['en', 'eng', 'english']],
  ['ja', 'Jepang', ['ja', 'jp', 'jpn', 'japanese', 'jepang']],
  ['ms', 'Melayu', ['ms', 'may', 'msa', 'malay', 'melayu']],
  ['zh', 'Mandarin', ['zh', 'chi', 'zho', 'chs', 'cht', 'chinese']],
  ['ko', 'Korea', ['ko', 'kor', 'korean']],
];

/** Bahasa dari bagian tengah nama ("Ep 01.id.srt" -> id). */
export function langOf(tag) {
  const t = (tag || '').toLowerCase().split(/[.\s_-]+/).filter(Boolean);
  for (const [code, label, keys] of LANGS) if (t.some((w) => keys.includes(w))) return { lang: code, label };
  return { lang: '', label: '' };
}

/**
 * Subtitel untuk `video` di antara `siblings` (item di folder yang sama). Bahasa Indonesia didahulukan.
 * Hasil: [{ item, ext, lang, label }]
 */
export function findSubs(video, siblings) {
  const base = baseOf(video.n).toLowerCase();
  const out = [];
  for (const x of siblings) {
    if (!x || x.id === video.id || x.k !== 'file' || x.broken || x.t || x.vh) continue;
    const ext = extOf(x.n);
    if (!SUB_EXTS.includes(ext) || (x.s || 0) > SUB_MAX) continue;
    const b = baseOf(x.n);
    const bl = b.toLowerCase();
    if (bl !== base && !bl.startsWith(base + '.')) continue;
    const tag = b.slice(base.length + 1);
    // "Ep 01.hardsub.srt": tulisan yang menempel di gambar (hardsub Indonesia) yang dibaca server. Hanya ditampilkan
    // saat layar di-zoom, karena tanpa zoom tulisan aslinya sudah terlihat di gambar.
    if (/(^|[.\s_-])hardsub$/i.test(tag)) { out.push({ item: x, ext, lang: 'id', label: HARDSUB_LABEL, hard: true }); continue; }
    const { lang, label } = langOf(tag);
    out.push({ item: x, ext, lang, label: label || tag || ext.toUpperCase() });
  }
  const rank = (s) => (s.hard ? 3 : s.lang === 'id' ? 0 : s.lang ? 2 : 1);
  return out.sort((a, b) => rank(a) - rank(b) || a.item.n.localeCompare(b.item.n)).slice(0, 8);
}

/** MIME untuk pemutar bawaan (ExoPlayer). */
export const subMime = (ext) => ({ srt: 'application/x-subrip', vtt: 'text/vtt', ass: 'text/x-ssa', ssa: 'text/x-ssa' }[ext] || 'application/x-subrip');

const pad = (n, w = 2) => String(n).padStart(w, '0');
function vttTime(h, m, s, ms) { return `${pad(+h)}:${pad(+m)}:${pad(+s)}.${pad(+ms, 3)}`; }

/** SRT -> WebVTT. */
export function srtToVtt(text) {
  const t = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const out = ['WEBVTT', ''];
  for (const block of t.split(/\n{2,}/)) {
    const lines = block.split('\n');
    const ti = lines.findIndex((l) => l.includes('-->'));
    if (ti < 0) continue;
    const m = lines[ti].match(/(\d+):(\d{1,2}):(\d{1,2})[,.](\d{1,3})\s*-->\s*(\d+):(\d{1,2}):(\d{1,2})[,.](\d{1,3})/);
    if (!m) continue;
    const ms = (x) => x.padEnd(3, '0');
    out.push(`${vttTime(m[1], m[2], m[3], ms(m[4]))} --> ${vttTime(m[5], m[6], m[7], ms(m[8]))}`);
    out.push(...lines.slice(ti + 1).map((l) => l.replace(/\{\\[^}]*\}/g, '')));
    out.push('');
  }
  return out.join('\n');
}

/** ASS/SSA -> WebVTT (teks saja; gaya, posisi, dan efek karaoke dibuang). */
export function assToVtt(text) {
  const t = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  let fmt = null, inEv = false;
  const cues = [];
  for (const line of t.split('\n')) {
    const l = line.trim();
    if (/^\[.*\]$/.test(l)) { inEv = /^\[events\]$/i.test(l); continue; }
    if (!inEv) continue;
    if (/^format\s*:/i.test(l)) { fmt = l.replace(/^format\s*:/i, '').split(',').map((x) => x.trim().toLowerCase()); continue; }
    if (!/^dialogue\s*:/i.test(l)) continue;
    const f = fmt || ['layer', 'start', 'end', 'style', 'name', 'marginl', 'marginr', 'marginv', 'effect', 'text'];
    const parts = l.replace(/^dialogue\s*:/i, '').split(',');
    const ti = f.indexOf('text');
    if (ti < 0 || parts.length < f.length) continue;
    const get = (k) => (parts[f.indexOf(k)] || '').trim();
    const body = parts.slice(ti).join(',')
      .replace(/\{[^}]*\}/g, '')
      .replace(/\\[Nn]/g, '\n')
      .replace(/\\h/g, ' ')
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .trim();
    const a = toMs(get('start')), b = toMs(get('end'));
    if (!body || a == null || b == null || b <= a) continue;
    cues.push({ a, b, body });
  }
  cues.sort((x, y) => x.a - y.a);
  const ts = (v) => vttTime(Math.floor(v / 3600000), Math.floor(v / 60000) % 60, Math.floor(v / 1000) % 60, v % 1000);
  return ['WEBVTT', '', ...cues.map((c) => `${ts(c.a)} --> ${ts(c.b)}\n${c.body}\n`)].join('\n');
}
function toMs(s) {
  const m = /^(\d+):(\d{1,2}):(\d{1,2})(?:[.,](\d{1,3}))?$/.exec(s);
  if (!m) return null;
  const frac = (m[4] || '0').padEnd(3, '0');
  return ((+m[1] * 60 + +m[2]) * 60 + +m[3]) * 1000 + +frac;
}

/** Teks subtitel apa pun -> WebVTT untuk elemen <track> di browser. */
export function toVtt(text, ext) {
  if (ext === 'vtt') return text.replace(/^\uFEFF/, '');
  if (ext === 'ass' || ext === 'ssa') return assToVtt(text);
  return srtToVtt(text);
}
