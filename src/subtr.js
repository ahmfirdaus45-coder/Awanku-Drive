// Terjemahan subtitel otomatis ke bahasa Indonesia (seperti "Terjemahkan otomatis" di YouTube), tapi hasilnya
// disimpan sebagai file sungguhan di sebelah videonya ("Ep 01.id.srt" / "Ep 01.id.ass"), jadi cukup sekali
// diterjemahkan dan bisa dipakai lagi di HP lain, di web, atau di pemutar lain (VLC, MX Player).
// Bagian di sini murni (tanpa jaringan) supaya bisa dites; pemanggil API ada di app.js.

/** Baris per permintaan ke server (satu episode ~300-400 baris = 6-8 permintaan). */
export const BATCH = 60;
/** Batas panjang satu baris yang dikirim (baris subtitel normal jauh di bawah ini). */
export const LINE_MAX = 400;
/** Penanda file buatan terjemahan otomatis (versi gaya bahasa), dipakai untuk membuat ulang versi lama. */
export const MARK = 'Awanku Drive otomatis v2';

const pad = (n, w = 2) => String(n).padStart(w, '0');
const baseOf = (n) => { const i = n.lastIndexOf('.'); return i > 0 ? n.slice(0, i) : n; };
const clean = (t) => t.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');

function ms(h, m, s, f) {
  return ((+h * 60 + +m) * 60 + +s) * 1000 + +String(f || '0').padEnd(3, '0').slice(0, 3);
}
/** Waktu SRT "00:01:02,345". */
export function srtTime(v) {
  v = Math.max(0, Math.round(v));
  return `${pad(Math.floor(v / 3600000))}:${pad(Math.floor(v / 60000) % 60)}:${pad(Math.floor(v / 1000) % 60)},${pad(v % 1000, 3)}`;
}

/** Teks untuk penerjemah: tag gaya (<i>, {\i1}) dibuang, baris kosong dirapikan. */
export function plain(t) {
  return t.replace(/\{\\[^}]*\}/g, '').replace(/<[^>]+>/g, '').split('\n').map((l) => l.trim()).filter(Boolean).join('\n');
}

/** SRT atau WebVTT -> [{ a, b, text }] (milidetik). */
export function parseTimed(text) {
  const out = [];
  for (const block of clean(text).split(/\n{2,}/)) {
    const lines = block.split('\n');
    const ti = lines.findIndex((l) => l.includes('-->'));
    if (ti < 0) continue;
    // SRT: 00:01:02,345 / VTT: 00:01:02.345 atau 01:02.345
    const m = lines[ti].match(/(?:(\d+):)?(\d{1,2}):(\d{1,2})[,.](\d{1,3})\s*-->\s*(?:(\d+):)?(\d{1,2}):(\d{1,2})[,.](\d{1,3})/);
    if (!m) continue;
    const t = plain(lines.slice(ti + 1).join('\n'));
    if (!t) continue;
    out.push({ a: ms(m[1] || 0, m[2], m[3], m[4]), b: ms(m[5] || 0, m[6], m[7], m[8]), text: t });
  }
  return out;
}

/**
 * ASS/SSA -> { lines, cues }. lines: semua baris file apa adanya. cues: baris Dialogue yang bisa diterjemahkan
 * { i (nomor baris), pre (bagian sebelum teks), lead (tag posisi di awal, mis. {\an8}), text }.
 * Gambar vektor (\p1) dan baris tanpa teks dilewati.
 */
export function parseAss(text) {
  const lines = clean(text).split('\n');
  const cues = [];
  let fmt = null, inEv = false;
  lines.forEach((line, i) => {
    const l = line.trim();
    if (/^\[.*\]$/.test(l)) { inEv = /^\[events\]$/i.test(l); return; }
    if (!inEv) return;
    if (/^format\s*:/i.test(l)) { fmt = l.replace(/^format\s*:/i, '').split(',').map((x) => x.trim().toLowerCase()); return; }
    if (!/^dialogue\s*:/i.test(l)) return;
    const f = fmt || ['layer', 'start', 'end', 'style', 'name', 'marginl', 'marginr', 'marginv', 'effect', 'text'];
    const ti = f.indexOf('text');
    if (ti < 0) return;
    // Teks = semua sesudah koma ke-(ti); koma di dalam teks tetap utuh
    let pos = line.indexOf(':') + 1;
    for (let k = 0; k < ti && pos > 0; k++) pos = line.indexOf(',', pos) + 1;
    if (pos <= 0) return;
    const body = line.slice(pos);
    if (/\\p[1-9]/.test(body)) return;
    // Baris karaoke (romaji/kanji lirik dengan tag \k) dibiarkan apa adanya: bukan untuk diterjemahkan
    if (/\\[kK][fo]?\d/.test(body)) return;
    const lead = (body.match(/^(\{[^}]*\})+/) || [''])[0];
    const t = plain(body.slice(lead.length).replace(/\\[Nn]/g, '\n').replace(/\\h/g, ' '));
    if (!t || !/\p{L}/u.test(t)) return;
    if (!/[A-Za-z]/.test(t)) return; // huruf Jepang/Mandarin/Korea saja (kanji lirik, papan nama): biarkan
    const style = (line.slice(line.indexOf(':') + 1).split(',')[f.indexOf('style')] || '').trim();
    // Tag di awal disimpan hanya kalau mengatur posisi/perataan (karaoke & warna per huruf dibuang).
    // Baris lagu (OP/ED) kehilangan \pos/\move supaya terjemahannya menumpuk rapi di bawah/atas romaji,
    // bukan menimpanya di titik yang sama.
    const song = SONG.test(style);
    const keep = (lead.match(/\\(an\d|pos\([^)]*\)|move\([^)]*\)|a\d+)/g) || []).filter((x) => !(song && /^\\(pos|move)/.test(x))).join('');
    cues.push({ i, pre: line.slice(0, pos), lead: keep ? `{${keep}}` : '', text: t, style, song });
  });
  return { lines, cues };
}

/** Gaya baris lagu (opening/ending/insert song). */
const SONG = /(^|[\s_-])(op|ed|opening|ending|song|lyric|lyrics|insert|karaoke|romaji|kanji|kara|ins)([\s_\d-]|$)/i;

const ID_WORDS = new Set('yang dan tidak aku kamu ini itu ada apa dengan untuk dia kita sudah akan bisa saja juga tapi nggak gak enggak ya kau dari ke di mau kenapa sini sana lagi jadi begitu kalau'.split(' '));
const EN_WORDS = new Set("the you and is to i it that what of a are this we don't not me my your be have was he she they do can will just know no yes so".split(' '));

/** Tebak bahasa dari isi: 'id', 'en', atau '' (tidak yakin / huruf non-Latin). */
export function guessLang(texts) {
  let id = 0, en = 0;
  for (const t of texts.slice(0, 200)) {
    for (const w of t.toLowerCase().match(/[a-z']+/g) || []) {
      if (ID_WORDS.has(w)) id++;
      if (EN_WORDS.has(w)) en++;
    }
  }
  if (id + en < 8) return '';
  return id > en * 1.5 ? 'id' : en > id * 1.5 ? 'en' : '';
}

/** Teks subtitel apa pun -> daftar teks yang perlu diterjemahkan (urut). */
export function cueTexts(text, ext) {
  return ext === 'ass' || ext === 'ssa' ? parseAss(text).cues.map((c) => c.text) : parseTimed(text).map((c) => c.text);
}

/**
 * Perlu diterjemahkan? subs: [{ item, ext, lang, text }] (hasil subsFor). Hasil: subtitel sumber terbaik, atau
 * null kalau sudah ada subtitel Indonesia (dari nama file atau isinya) atau tidak ada yang bisa dipakai.
 */
export function pickSource(subs) {
  if (!subs?.length) return null;
  const scored = subs.map((s) => {
    const texts = cueTexts(s.text || '', s.ext);
    return { s, n: texts.length, lang: s.lang || guessLang(texts) };
  });
  if (scored.some((x) => x.lang === 'id')) return null;
  const ok = scored.filter((x) => x.n >= 3);
  if (!ok.length) return null;
  // Inggris didahulukan (terjemahan paling bagus), lalu yang barisnya paling banyak
  ok.sort((x, y) => (y.lang === 'en') - (x.lang === 'en') || y.n - x.n);
  return ok[0].s;
}

/** Nama file hasil: "Ep 01.mkv" + sumber .ass -> "Ep 01.id.ass", selain itu "Ep 01.id.srt". */
export function targetName(videoName, srcExt) {
  return `${baseOf(videoName)}.id.${srcExt === 'ass' || srcExt === 'ssa' ? 'ass' : 'srt'}`;
}

/** Potong jadi kelompok untuk dikirim; tiap kelompok membawa 3 baris sebelum & sesudahnya sebagai konteks. */
export function batches(texts, size = BATCH) {
  const out = [];
  for (let i = 0; i < texts.length; i += size) {
    out.push({
      at: i,
      lines: texts.slice(i, i + size).map((t) => t.slice(0, LINE_MAX)),
      ctx: texts.slice(Math.max(0, i - 3), i).map((t) => t.slice(0, LINE_MAX)),
      after: texts.slice(i + size, i + size + 3).map((t) => t.slice(0, LINE_MAX)),
    });
  }
  return out;
}

/**
 * Susun file terjemahan. tr: hasil terjemahan, urut sama dengan cueTexts(text, ext).
 * ASS: file asli dengan teks Dialogue diganti (gaya, posisi, dan waktu tetap). SRT/VTT: SRT baru.
 */
export function buildFile(text, ext, tr) {
  if (ext === 'ass' || ext === 'ssa') {
    const { lines, cues } = parseAss(text);
    cues.forEach((c, k) => {
      const t = (tr[k] || c.text).trim().replace(/\{|\}/g, '').split('\n').map((x) => x.trim()).filter(Boolean).join('\\N');
      lines[c.i] = c.pre + c.lead + t;
    });
    // Penanda bahasa di bagian info skrip (diabaikan pemutar, membantu kalau file dibuka manual)
    const si = lines.findIndex((l) => /^\[script info\]$/i.test(l.trim()));
    if (si >= 0) {
      const add = [];
      if (!lines.some((l) => /^language\s*:/i.test(l))) add.push('Language: id');
      add.push(`Translation: ${MARK}`);
      lines.splice(si + 1, 0, ...add);
    }
    return '\uFEFF' + lines.join('\r\n');
  }
  const cues = parseTimed(text);
  return '\uFEFF' + cues.map((c, k) => `${k + 1}\r\n${srtTime(c.a)} --> ${srtTime(c.b)}\r\n${(tr[k] || c.text).trim().split('\n').map((x) => x.trim()).filter(Boolean).join('\r\n')}\r\n`).join('\r\n');
}

/**
 * Isi file untuk subtitel yang sudah bahasa Indonesia (tanpa diterjemahkan). ASS disimpan utuh supaya gaya, posisi,
 * dan karaokenya tetap; SRT/VTT dirapikan jadi SRT.
 */
export function keepFile(src) {
  if (src.ext === 'ass' || src.ext === 'ssa') return '\uFEFF' + src.text.replace(/^\uFEFF/, '');
  return buildFile(src.text, src.ext, []);
}

/** Rapikan jawaban server: jumlah harus sama, tiap item teks. null kalau tidak cocok. */
export function fitAnswer(src, out) {
  if (!Array.isArray(out) || out.length !== src.length) return null;
  return out.map((t, i) => (typeof t === 'string' && t.trim() ? t.trim() : src[i]));
}

/**
 * Terjemahkan isi subtitel `src` ({ text, ext }) lewat call({ lines, ctx, title }) -> { t: [...] } (dua permintaan
 * sekaligus). Hasil: isi file baru (SRT, atau ASS kalau sumbernya ASS). Dipakai aplikasi dan server.
 */
export async function translateCues(src, call, { title = '', onProg, size = BATCH } = {}) {
  const texts = cueTexts(src.text, src.ext);
  const parts = batches(texts, size);
  const out = new Array(texts.length);
  let done = 0, next = 0;
  const worker = async () => {
    while (next < parts.length) {
      const p = parts[next++];
      const j = await call({ lines: p.lines, ctx: p.ctx, after: p.after, title });
      const t = fitAnswer(p.lines, j?.t) || p.lines;
      t.forEach((x, k) => { out[p.at + k] = x; });
      onProg?.(++done, parts.length);
    }
  };
  await Promise.all([worker(), worker()]);
  return buildFile(src.text, src.ext, out);
}
