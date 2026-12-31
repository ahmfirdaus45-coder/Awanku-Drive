// Teks Indonesia untuk kategori ASMR (permintaan Iyos 31 Des): trek yang punya teks Inggris (.lrc/.vtt/.srt/.ass) diterjemahkan,
// yang tidak punya dibuatkan dari suaranya. Hasilnya disimpan sekali sebagai "<nama trek>.id.srt" di sebelah audionya, jadi
// tidak pernah dibuat ulang dan ikut terbaca AniDrive.
// Semuanya memakai model terbuka di server ini (server/offline.py, server/dengar.py), bukan Gemini: isi ASMR sering ditolak
// saringan Gemini, dan suara satu karya bisa berjam-jam.
import { samar } from './samar.js';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { run } from './offline.js';
import { readText, telegramReader } from './subs.js';
import { trashPatch } from '../src/trash.js';
import { sambung } from '../src/sambung.js';
import { toolsReady } from './tools.js';
import { SUB_MAX } from '../src/subs.js';
import { MARK, cueTexts, guessLang, srtTime, translateCues } from '../src/subtr.js';

const PY = fileURLToPath(new URL('./dengar.py', import.meta.url));
const AUDIO = /\.(mp3|m4a|aac|opus|ogg|oga|flac|wav)$/i;
const VIDEO = /\.(mkv|mp4|m4v|webm|avi|mov|ts|m2ts|wmv|flv)$/i;
const TEXT = /\.(lrc|vtt|srt|ass|ssa)$/i;
const INDO = /\.(?:id|ind|indo|indonesia)$/i;
/** "03 SEcut", "SEなし", "効果音なし": versi tanpa efek suara (sama dengan aturan AniDrive). */
const NOSE = /(?:\bse|効果音|sound\s*effects?)\s*[-_]?\s*(?:cut|カット|無し|なし|無|off|less)|(?:\bno|without)[\s_-]*(?:se\b|sound)/i;
const TRIES = 2;
/** File sebesar ini tidak diunduh untuk didengarkan. */
const BIG = 1.5 * 1024 ** 3;

/**
 * Teks buatan server sebelum kalimat yang terpotong disatukan (31 Des 20.00 s/d 1 Jan WIB) dibuat ulang sekali.
 * Trek yang sudah memakai cara baru ditandai meta av di file suaranya.
 */
const AV = 2, LAMA = [Date.parse('2026-12-31T20:00:00+07:00'), Date.parse('2027-01-02T00:00:00+07:00')];
const lama = (f) => f.m === 'text/plain' && f.meta?.cr >= LAMA[0] && f.meta.cr < LAMA[1];
/** Benar buatan server ini (bukan teks milik sendiri yang kebetulan masuk di rentang itu)? */
const buatanServer = (raw, n) => raw.startsWith('\uFEFF') && (/\.ass$/i.test(n) ? raw.includes(MARK) : /^\uFEFF1\r\n\d\d:\d\d:\d\d,\d{3} --> /.test(raw) && !/[^\r]\n/.test(raw));

const stem = (n) => { const i = n.lastIndexOf('.'); return i > 0 ? n.slice(0, i) : n; };
/** Kunci trek, sama dengan asKey di AniDrive: "01_Judul.mp3" dan "01 judul.lrc" satu trek. Sebagian teks bernama "01.mp3.vtt". */
export const trackKey = (n) => String(n || '').replace(TEXT, '').replace(INDO, '').replace(AUDIO, '').replace(VIDEO, '').normalize('NFKC').toLowerCase().replace(/[\s_\-.]+/g, '');
const isIndo = (n) => TEXT.test(n) && INDO.test(stem(n));
/** Folder yang hanya menyebut format/versi ("01 mp3", "wav SEなし") tidak membedakan trek; "Disc 2" atau "おまけ" membedakan. */
const place = (dirs) => dirs.map((d) => d.normalize('NFKC').toLowerCase().replace(NOSE, ' ').replace(/\b(mp3|wav|flac|m4a|aac|ogg|opus|mp4|lrc|vtt|srt|\d+\s*(k|kbps|bit|khz))(?![a-z])/g, ' ').replace(/^[\s\d._\-()[\]]+/, '').replace(/[\s_\-.()[\]]+/g, '')).filter(Boolean).join('/');
/** Berapa folder awal yang sama: teks dari cabang folder terdekat didahulukan. */
const near = (a, b) => { let i = 0; while (i < a.length && i < b.length && a[i] === b[i]) i++; return i * 100 - b.length; };

/**
 * Daftar trek yang belum punya teks Indonesia. inCat(f): file di dalam kategori ASMR. Versi lain dari trek yang sama
 * (mp3/wav/tanpa efek) dikerjakan sekali saja, dari file terkecil. Hasil [{ f, texts }].
 */
export function planAsmr(files, folders, inCat) {
  const dirs = (f) => {
    const out = [];
    for (let d = folders.get(f.p), i = 0; d && i < 30; d = folders.get(d.p), i++) out.unshift(d);
    // Dari atas: judul karyanya sendiri sering memuat kata "ASMR"
    return out.slice(out.findIndex((d) => /asmr/i.test(d.n || '')) + 1);
  };
  const works = new Map();
  for (const f of files) {
    if (f.t || f.broken || !f.n || !(AUDIO.test(f.n) || VIDEO.test(f.n) || TEXT.test(f.n)) || !inCat(f)) continue;
    const d = dirs(f);
    const w = d[0]?.id || 'lepas';
    if (!works.has(w)) works.set(w, { n: d[0]?.n || '', aud: [], txt: [] });
    works.get(w)[TEXT.test(f.n) ? 'txt' : 'aud'].push({ f, k: trackKey(f.n), d: d.map((x) => x.n || '') });
  }
  const out = [];
  for (const w of works.values()) {
    const groups = new Map();
    for (const x of w.aud) {
      const g = `${x.k}|${place(x.d.slice(1))}`;
      if (!groups.has(g)) groups.set(g, []);
      groups.get(g).push(x);
    }
    // Nama & format sama di dua folder yang tidak bisa dibedakan ("1/01.mp3" dan "2/01.mp3") = isinya berbeda
    const sets = [...groups.values()].flatMap((g) => {
      const kind = (x) => `${x.f.n.split('.').pop().toLowerCase()}|${NOSE.test(x.d.join('/'))}`;
      if (new Set(g.map(kind)).size === g.length || new Set(g.map((x) => x.f.s)).size === 1) return [g];
      const by = new Map();
      for (const x of g) by.set(x.f.p, [...(by.get(x.f.p) || []), x]);
      return [...by.values()];
    });
    const same = new Map();
    for (const g of sets) same.set(g[0].k, (same.get(g[0].k) || 0) + 1);
    for (const g of sets) {
      const texts = w.txt.filter((t) => t.k === g[0].k);
      const here = (t) => g.some((x) => x.f.p === t.f.p);
      // Nama trek hanya ada sekali di karya ini: teks Indonesia di folder mana pun berlaku
      const indo = texts.filter((t) => isIndo(t.f.n) && (same.get(g[0].k) === 1 || here(t)));
      const baru = g.some((x) => x.f.meta?.av >= AV);
      if (indo.length && (baru || indo.some((t) => !lama(t.f)))) continue;
      g.sort((a, b) => a.f.s - b.f.s);
      const quiet = g.find((x) => NOSE.test(x.d.join('/')) && x.f.s <= g[0].f.s * 1.3);
      const main = quiet || g[0];
      const m = g.map((x) => x.f.meta || {});
      if (m.some((x) => x.ax) || m.some((x) => (x.af || 0) >= TRIES)) continue;
      const vid = VIDEO.test(main.f.n);
      // Video ditangani subtitle biasa dulu; ke sini hanya kalau terbukti tidak punya subtitle teks
      if (vid && !(main.f.meta?.sb === 1 && !texts.length)) continue;
      const at = (t) => Math.max(...g.map((x) => near(x.d, t.d)));
      out.push({ f: main.f, texts: texts.filter((t) => !isIndo(t.f.n) && t.f.s <= SUB_MAX).sort((a, b) => here(b) - here(a) || at(b) - at(a)).map((t) => t.f), old: indo.map((t) => t.f) });
    }
  }
  // Yang belum punya teks sama sekali didahulukan, baru yang dibuat ulang
  return out.sort((a, b) => (a.old.length > 0) - (b.old.length > 0) || (b.texts.length > 0) - (a.texts.length > 0) || a.f.s - b.f.s);
}

/** LRC -> SRT. Baris berlaku sampai baris berikutnya (paling lama 12 detik). Tanpa tanda waktu -> ''. */
export function lrcToSrt(text) {
  const L = [];
  let off = 0;
  for (const raw of String(text || '').replace(/\r/g, '').split('\n')) {
    const o = raw.match(/^\s*\[offset:\s*([+-]?\d+)\s*\]/i);
    if (o) { off = +o[1]; continue; }
    const at = [...raw.matchAll(/\[(\d{1,3}):(\d{1,2}(?:[.:]\d{1,3})?)\]/g)];
    const t = raw.replace(/\[[^\]]*\]/g, '').replace(/<\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?>/g, '').replace(/\s{2,}/g, ' ').trim();
    for (const m of at) L.push({ a: Math.max(0, +m[1] * 60000 + parseFloat(m[2].replace(':', '.')) * 1000 - off), t });
  }
  L.sort((a, b) => a.a - b.a);
  return toSrt(L.map((x, i) => ({ ...x, b: Math.min(x.a + 12000, L[i + 1]?.a > x.a ? L[i + 1].a : x.a + 12000) })).filter((x) => x.t));
}
export const toSrt = (seg) => seg.map((x, i) => `${i + 1}\n${srtTime(x.a)} --> ${srtTime(x.b)}\n${x.t}\n`).join('\n');

/** Pendengar suara; alat dan modelnya (~1,5 GB) baru dipasang waktu pertama kali dipakai. Panggilan: (file) -> { lang, dur, seg }. */
export function makeEar({ signal, exec = run, log = () => {} }) {
  let ready = null;
  const setup = () => (ready ||= (async () => {
    log('ASMR: alat pendengar suara disiapkan');
    const pip = ['-m', 'pip', 'install', '--quiet', 'faster-whisper==1.2.*', 'numpy'];
    await exec('python3', [...pip, '--break-system-packages'], { signal, ms: 6 * 60 * 1000 }).catch((e) => { if (e.message === 'CANCELLED') throw e; return exec('python3', pip, { signal, ms: 6 * 60 * 1000 }); });
    await exec('python3', [PY, 'siapkan'], { signal, ms: 15 * 60 * 1000 });
  })());
  return async (file, ms) => {
    try { await setup(); } catch (e) { throw e.message === 'CANCELLED' ? e : Object.assign(e, { setup: true }); }
    // nice: pemindahan file tetap didahulukan
    return JSON.parse(await exec('nice', ['-n', '10', 'python3', PY, file], { signal, ms }));
  };
}

/**
 * Buat teks Indonesia sebanyak mungkin dalam `budget` ms. offline: penerjemah Inggris -> Indonesia (server/offline.js).
 * fetchTo(f, file): unduh satu file Drive. Hasil hanya angka: { ada, teks, suara, kosong, gagal, sisa }.
 */
export async function asmrAll(drive, { budget, inCat, offline, ear, fetchTo, log = console.log, signal, work = '/tmp/awk/asmr', onStatus = () => {} }) {
  const t0 = Date.now();
  const left = () => budget - (Date.now() - t0);
  const jobs = planAsmr([...drive.files.values()], drive.folders, inCat);
  const S = { tot: jobs.length, i: 0, teks: 0, suara: 0, kosong: 0, gagal: 0, menit: 0, sisa: jobs.length, fase: '' };
  log(`ASMR: ${jobs.length} trek belum punya teks Indonesia (${jobs.filter((j) => j.texts.length).length} punya teks asing)`);
  if (!jobs.length) return S;
  await fs.mkdir(work, { recursive: true });
  onStatus({ ...S });
  let speed = 1.5; // menit suara per menit kerja; diukur ulang dari trek yang sudah selesai
  let skip = 0;
  const tr = sambung(offline);
  for (const { f, texts, old } of jobs) {
    if (signal?.aborted || left() < 3 * 60 * 1000) break;
    try {
      if (old.length) {
        const raw = await Promise.all(old.map(async (o) => new TextDecoder('utf-8', { ignoreBOM: true }).decode(await telegramReader(drive, o)(0, o.s))));
        if (old.some((o, i) => !buatanServer(raw[i], o.n))) { await drive.setMeta(f, { av: AV }); S.i++; S.sisa--; continue; }
      }
      let src = null, indo = false;
      for (const x of texts) {
        const raw = await readText(drive, x);
        let ext = x.n.split('.').pop().toLowerCase();
        const text = ext === 'lrc' && !/\d\s*-->\s*\d/.test(raw) ? lrcToSrt(raw) : raw;
        if (ext === 'lrc') ext = 'srt';
        const lang = guessLang(cueTexts(text, ext));
        if (lang === 'id') { indo = true; break; }
        if (lang === 'en' && !src) src = { text, ext };
      }
      if (indo) { await drive.setMeta(f, { ax: 2 }); S.i++; S.sisa--; continue; } // sudah Indonesia walau namanya tidak menyebutkan
      let body, from = 'teks';
      if (src) {
        S.fase = 'terjemah'; onStatus({ ...S });
        body = await translateCues(src, tr, { title: '', size: 1e6 });
        if (src.ext === 'ass' || src.ext === 'ssa') from = 'teks-ass';
      } else {
        from = 'suara';
        if (f.s > BIG) { await drive.setMeta(f, { af: TRIES }); S.gagal++; S.i++; S.sisa--; continue; }
        // Perkiraan dari ukuran (MP3 128 kbps ~ 1 MB/menit; WAV/FLAC jauh lebih besar per menit). Tidak muat: tunggu run berikutnya
        const est = f.s / (/\.(wav|flac)$/i.test(f.n) ? 9 : VIDEO.test(f.n) ? 12 : 1.4) / 1048576;
        if (est / speed * 60000 > left()) { skip++; continue; }
        S.fase = 'dengar'; onStatus({ ...S });
        await toolsReady();
        const file = path.join(work, 'suara' + path.extname(f.n).toLowerCase());
        await fetchTo(f, file);
        const t = Date.now();
        const r = await ear(file, Math.max(60000, left())).finally(() => fs.rm(file, { force: true }));
        S.menit += Math.round(r.dur / 60);
        if (r.dur > 120) speed = Math.max(0.3, r.dur * 1000 / (Date.now() - t));
        if (r.seg.length < 2) { await drive.setMeta(f, { ax: 1 }); S.kosong++; S.i++; S.sisa--; log(`ASMR: tidak ada suara orang di ${samar(f.n)}`); continue; }
        const srt = toSrt(r.seg);
        S.fase = 'terjemah'; onStatus({ ...S });
        body = r.lang === 'id' ? '\uFEFF' + srt : await translateCues({ text: srt, ext: 'srt' }, tr, { title: '', size: 1e6 });
      }
      const ext = from === 'teks-ass' ? 'ass' : 'srt';
      const out = path.join(work, 'teks.' + ext);
      await fs.writeFile(out, body);
      await drive.uploadFile(out, { name: `${stem(f.n)}.id.${ext}`, parent: f.p, mime: 'text/plain', signal });
      // Yang lama masuk Sampah (masih bisa dipulihkan), bukan dihapus
      for (const o of old) { await drive.setMeta(o, trashPatch(Date.now())); o.t = true; }
      await drive.setMeta(f, { av: AV });
      S[from === 'suara' ? 'suara' : 'teks']++;
      S.i++; S.sisa--;
      log(`ASMR: teks Indonesia dibuat dari ${from === 'suara' ? 'suara' : 'teks Inggris'} (${S.i}/${S.tot}, ${speed.toFixed(1)}x): ${samar(f.n)}`);
    } catch (e) {
      if (signal?.aborted || e.message === 'CANCELLED') break;
      S.gagal++;
      log(`ASMR gagal untuk ${samar(f.n)}: ${e.errorMessage || e.message}`);
      if (e.setup) break; // alatnya yang gagal dipasang, bukan treknya
      if (left() > 60000) await drive.setMeta(f, { af: (f.meta?.af || 0) + 1 }).catch(() => {}); // kehabisan waktu bukan salah treknya
    }
    onStatus({ ...S });
  }
  if (skip) log(`ASMR: ${skip} trek menunggu run berikutnya (waktunya tidak cukup)`);
  await fs.rm(work, { recursive: true, force: true });
  S.fase = ''; onStatus({ ...S });
  return S;
}
