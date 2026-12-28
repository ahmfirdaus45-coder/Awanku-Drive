// Terjemahkan subtitel semua video di Drive lebih dulu (tanpa menunggu videonya dibuka), dijalankan server
// pemindahan di GitHub Actions bersamaan dengan pemindahan & perapian, lewat login Telegram yang sama.
// Hasilnya sama persis dengan terjemahan di aplikasi: "<nama video>.id.ass" / ".id.srt" di folder yang sama.
//   - subtitel terpisah bahasa asing (.srt/.vtt/.ass bernama sama) diterjemahkan;
//   - kalau tidak ada, subtitel teks yang tertanam di MKV/MP4 diambil (lihat src/mkvsub.js & src/mp4sub.js); yang
//     sudah bahasa Indonesia di MP4 cukup dikeluarkan jadi file, karena pemutar web tidak bisa menampilkannya;
//   - video yang sudah punya subtitel Indonesia dilewati; video tanpa subtitel teks ditandai (meta sb) supaya
//     tidak diperiksa ulang tiap run;
//   - MKV tanpa subtitel teks tapi punya subtitel gambar (PGS/VobSub) dibaca dengan OCR Gemini (server/imgsub.js),
//     lalu diterjemahkan kalau bukan bahasa Indonesia. Ini bergiliran dengan terjemahan teks (lihat IMG_SHARE)
//     supaya jatah gratis harian Gemini tetap didahulukan untuk subtitel teks.
import { samar } from './samar.js';
import fs from 'node:fs/promises';
import path from 'node:path';
import tg from 'telegram';
import bigIntMod from 'big-integer';
import { findSubs, SUB_MAX } from '../src/subs.js';
import { pickSource, targetName, translateCues, buildFile, keepFile } from '../src/subtr.js';
import { embeddedText, EMBED, MP4 } from '../src/mp4sub.js';
import { readImageSub } from './imgsub.js';
import { readHardsub, hardsubName } from './hardsub.js';
import { toolsReady } from './tools.js';
import { mkvTracks, hasIndoText } from '../src/mkvsub.js';
import { cueTexts, guessLang } from '../src/subtr.js';
export { makeGemini } from '../api/_gemini.js';

const { Api } = tg;
const bigInt = bigIntMod;
const CHUNK = 512 * 1024;
const VIDEO = /\.(mkv|mp4|m4v|webm|avi|mov|ts|m2ts|wmv|flv)$/i;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Item Drive server -> bentuk item aplikasi (untuk findSubs). */
const asItem = (f) => ({ id: f.id, n: f.n, k: 'file', s: f.s, t: f.t, broken: f.broken });

/**
 * Daftar pekerjaan: video yang belum punya subtitel Indonesia, urut per folder & nama.
 * offline(f): video yang boleh memakai penerjemah cadangan, jadi yang berkali-kali gagal di Gemini tetap ikut.
 * Hasil [{ f, subs }]: subs = subtitel terpisah yang ditemukan (bisa kosong -> coba subtitel bawaan MKV/MP4).
 */
export function plan(files, offline = () => false) {
  const live = files.filter((f) => !f.broken && !f.t && f.n);
  const byParent = new Map();
  for (const f of live) { const l = byParent.get(f.p) || []; l.push(asItem(f)); byParent.set(f.p, l); }
  const out = [];
  for (const f of live) {
    if (!VIDEO.test(f.n)) continue;
    const subs = findSubs(asItem(f), byParent.get(f.p) || []);
    if (subs.some((s) => s.lang === 'id')) continue;
    if (!subs.length && (!EMBED.test(f.n) || (f.meta?.sb && !rescan(f)))) continue;
    if ((f.meta?.tf || 0) >= TEXT_TRIES && !(offline(f) && (f.meta?.of || 0) < TEXT_TRIES)) continue;
    if (claudeWaiting(f)) continue; // menunggu diterjemahkan Claude (server/claude.js)
    if (subs.length && f.meta?.sb === 2) continue; // subtitel terpisahnya sudah dicek: bukan bahasa asing / kosong
    out.push({ f, subs });
  }
  return out.sort((a, b) => String(a.f.p).localeCompare(String(b.f.p)) || a.f.n.localeCompare(b.f.n, undefined, { numeric: true }));
}

/**
 * MKV yang dulu ditandai "tanpa subtitel teks" padahal punya trek Indonesia (dulu dilewati karena pemutar HP memilihnya
 * sendiri). Dicek sekali lagi supaya trek Indonesianya dikeluarkan jadi file; sesudah dicek ditandai sv 2.
 */
const rescan = (f) => f.meta?.sb === 1 && f.meta?.sv !== 2 && /\.mkv$/i.test(f.n);

/**
 * Video kategori Claude menunggu diterjemahkan Claude paling lama 2 hari sejak diantrekan (meta cq = waktu antre);
 * sesudah itu Gemini gratis mengambilnya, supaya video baru tetap dapat subtitle walau tidak ada sesi Claude.
 */
export const CLAUDE_WAIT = 2 * 24 * 3600 * 1000;
export const claudeWaiting = (f, now = Date.now()) => !!f.meta?.cq && now - f.meta.cq < CLAUDE_WAIT;

/** Video yang terjemahannya ditolak/tidak cocok sebanyak ini tidak dicoba lagi: tiap percobaan memakan jatah harian. */
const TEXT_TRIES = 3;

/** Bagian waktu tiap run untuk subtitel gambar kalau masih ada antrean subtitel teks. */
export const IMG_SHARE = 0.25;
/** Video yang OCR-nya gagal sebanyak ini tidak dicoba lagi otomatis. */
const IMG_TRIES = 3;
/** Bagian waktu run untuk membaca hardsub kalau ada yang mengantre (tiap video beberapa menit: unduh + ffmpeg). */
export const HS_SHARE = 0.5;
const HS_TRIES = 2;

/**
 * Video yang tulisannya menempel di gambar (hardsub): tidak punya subtitel teks maupun gambar (meta sb 1, MKV juga si 1)
 * dan belum punya subtitel Indonesia, di wilayah `pick` (kategori Anime/Movie). Meta hs: 1 = tidak ada tulisan terbaca,
 * 2 = sudah dibaca; hf = berapa kali gagal.
 */
export function planHardsub(files, pick = () => true) {
  const live = files.filter((f) => !f.broken && !f.t && f.n);
  const byParent = new Map();
  for (const f of live) { const l = byParent.get(f.p) || []; l.push(asItem(f)); byParent.set(f.p, l); }
  return live
    .filter((f) => VIDEO.test(f.n) && pick(f) && f.meta?.sb === 1 && !f.meta?.hs && (f.meta?.hf || 0) < HS_TRIES)
    .filter((f) => !/\.mkv$/i.test(f.n) || f.meta?.si === 1)
    .filter((f) => !claudeWaiting(f))
    .filter((f) => !findSubs(asItem(f), byParent.get(f.p) || []).some((x) => x.lang === 'id'))
    .sort((a, b) => String(a.p).localeCompare(String(b.p)) || a.n.localeCompare(b.n, undefined, { numeric: true }));
}

/**
 * Daftar video untuk subtitel gambar: MKV yang sudah dicek tidak punya subtitel teks (meta sb 1), belum dicek
 * subtitel gambarnya (meta si), belum gagal berkali-kali, dan belum punya subtitel Indonesia.
 */
export function planImages(files) {
  const live = files.filter((f) => !f.broken && !f.t && f.n);
  const byParent = new Map();
  for (const f of live) { const l = byParent.get(f.p) || []; l.push(asItem(f)); byParent.set(f.p, l); }
  return live
    .filter((f) => /\.mkv$/i.test(f.n) && f.meta?.sb === 1 && !f.meta?.si && (f.meta?.sf || 0) < IMG_TRIES)
    .filter((f) => !findSubs(asItem(f), byParent.get(f.p) || []).some((x) => x.lang === 'id'))
    .sort((a, b) => String(a.p).localeCompare(String(b.p)) || a.n.localeCompare(b.n, undefined, { numeric: true }));
}

/** Berapa video di Drive, dan berapa yang sudah punya subtitle Indonesia. */
export function countSubs(files) {
  const live = files.filter((f) => !f.broken && !f.t && f.n);
  const byParent = new Map();
  for (const f of live) { const l = byParent.get(f.p) || []; l.push(asItem(f)); byParent.set(f.p, l); }
  const vids = live.filter((f) => VIDEO.test(f.n));
  return { vid: vids.length, have: vids.filter((f) => findSubs(asItem(f), byParent.get(f.p) || []).some((x) => x.lang === 'id')).length };
}

/** Pembaca byte file Drive di Telegram (potongan 512 KB, menyeberangi bagian file 1,95 GB). */
/**
 * Unduh file Drive utuh ke `file` secepatnya. Tiap bagian dipecah jadi potongan 32 MB yang diambil bergiliran oleh
 * beberapa "jalur" (sambungan Telegram), masing-masing sebagai satu aliran 1 MB per permintaan. Satu sambungan hanya
 * bisa satu permintaan sekaligus, dan Telegram membatasi kecepatan per akun, jadi jalurnya memakai semua sambungan
 * akun utama dan (kalau ada) akun kedua. lanes: [{ client, peer, acct }] (acct membedakan akun: referensi file per akun).
 */
export async function telegramDownload(drive, f, file, { signal, lanes = null, onBytes, piece = 32 * 1024 * 1024 } = {}) {
  const REQ = 1024 * 1024;
  const L = lanes?.length ? lanes : [{ client: drive.client, peer: drive.peer, acct: 'utama' }];
  const docs = new Map(f.foreign ? [] : [[`utama:0`, f.doc]]);
  const docOf = async (lane, i, fresh = false) => {
    const k = `${lane.acct}:${i}`;
    if (!fresh && docs.has(k)) return docs.get(k);
    const [m] = await lane.client.getMessages(lane.peer, { ids: [f.parts[i].msgId] });
    if (!m?.media?.document) throw new Error('bagian file tidak ditemukan');
    docs.set(k, m.media.document);
    return m.media.document;
  };
  // Daftar potongan: [bagian, mulai, akhir, letak di file hasil]
  const todo = [];
  let base = 0;
  for (let i = 0; i < f.parts.length; i++) {
    const size = f.parts[i].size;
    for (let a = 0; a < size; a += piece) todo.push([i, a, Math.min(size, a + piece), base]);
    base += size;
  }
  const fh = await fs.open(file, 'w');
  let got = 0;
  const fetchPiece = async (lane, [i, a, b, at]) => {
    let pos = a;
    for (let t = 0; pos < b; t++) {
      if (signal?.aborted) throw new Error('CANCELLED');
      const d = await docOf(lane, i, t > 0);
      try {
        const it = lane.client.iterDownload({
          file: new Api.InputDocumentFileLocation({ id: d.id, accessHash: d.accessHash, fileReference: d.fileReference, thumbSize: '' }),
          offset: bigInt(pos), requestSize: REQ, limit: Math.ceil((b - pos) / REQ), fileSize: bigInt(d.size), dcId: d.dcId,
        });
        for await (const c of it) {
          if (signal?.aborted) throw new Error('CANCELLED');
          const u = new Uint8Array(c).subarray(0, b - pos);
          if (!u.length) break;
          await fh.write(u, 0, u.length, at + pos);
          pos += u.length;
          got += u.length;
          onBytes?.(got);
          t = 0;
          if (pos >= b) break;
        }
        if (pos < b) throw new Error('unduhan terputus');
      } catch (e) {
        if (e.message === 'CANCELLED') throw e;
        if (e.seconds) { await sleep(e.seconds * 1000 + 500); continue; }
        if (t >= 4) throw e;
        await sleep(1500 * (t + 1));
      }
    }
  };
  try {
    await Promise.all(L.map(async (lane) => {
      for (let p = todo.shift(); p; p = todo.shift()) await fetchPiece(lane, p);
    }));
  } finally { await fh.close(); }
}

export function telegramReader(drive, f) {
  const docs = new Map(f.foreign ? [] : [[0, f.doc]]) // dibaca akun kedua: diambil ulang lewat akun utama
  const cache = new Map();
  const docOf = async (i, fresh = false) => {
    if (!fresh && docs.has(i)) return docs.get(i);
    const [m] = await drive.client.getMessages(drive.peer, { ids: [f.parts[i].msgId] });
    if (!m?.media?.document) throw new Error('bagian file tidak ditemukan');
    docs.set(i, m.media.document);
    return m.media.document;
  };
  const chunk = (i, off) => {
    const key = `${i}:${off}`;
    if (cache.has(key)) return cache.get(key);
    const p = (async () => {
      for (let a = 0; ; a++) {
        const d = await docOf(i, a > 0);
        try {
          const it = drive.client.iterDownload({
            file: new Api.InputDocumentFileLocation({ id: d.id, accessHash: d.accessHash, fileReference: d.fileReference, thumbSize: '' }),
            offset: bigInt(off), requestSize: CHUNK, limit: 1, fileSize: bigInt(d.size), dcId: d.dcId,
          });
          for await (const c of it) return new Uint8Array(c);
          return new Uint8Array(0);
        } catch (e) {
          if (e.seconds) { await sleep(e.seconds * 1000 + 500); continue; }
          if (a >= 4) throw e;
          await sleep(1500 * (a + 1));
        }
      }
    })();
    p.catch(() => cache.delete(key));
    cache.set(key, p);
    while (cache.size > 24) cache.delete(cache.keys().next().value);
    return p;
  };
  return async (off, len) => {
    const out = new Uint8Array(Math.max(0, len));
    let got = 0, base = 0;
    for (let i = 0; i < f.parts.length && got < len; i++) {
      const size = f.parts[i].size;
      const pos = off + got;
      if (pos >= base + size) { base += size; continue; }
      while (got < len && off + got < base + size) {
        const local = off + got - base;
        const aligned = local - (local % CHUNK);
        const c = await chunk(i, aligned);
        const take = c.subarray(local - aligned, Math.min(c.length, local - aligned + (len - got)));
        if (!take.length) return out.subarray(0, got);
        out.set(take, got);
        got += take.length;
      }
      base += size;
    }
    return out.subarray(0, got);
  };
}

/** Isi file kecil (subtitel terpisah) sebagai teks. */
export async function readText(drive, f) {
  const u = await telegramReader(drive, f)(0, f.s);
  return new TextDecoder().decode(u).replace(/^\uFEFF/, '');
}

/**
 * Terjemahkan sebanyak mungkin dalam `budget` ms. translate(body) -> { t } memanggil /api/translate atau Gemini;
 * kalau translate.ocr ada (Gemini), subtitel gambar juga dibaca. Hasil { done, none, failed, left, stopped, img }.
 * Berhenti lebih awal kalau penerjemah menolak (mis. jatah habis).
 */
export async function translateAll(drive, { budget, translate, log = console.log, signal, gap = 2500, work = '/tmp/awk/subtitle', batch, imgShare = IMG_SHARE, hsShare = HS_SHARE, onStatus, claudeOnly = () => false, scope = () => true, hardsub = () => false, dlLanes = null, offline = null, offlineFor = () => false }) {
  const t0 = Date.now();
  const left = () => budget - (Date.now() - t0);
  const ocrOn = typeof translate.ocr === 'function';
  // Hanya video di dalam wilayah yang dipilih (folder AniDrive); subtitel di sebelahnya ada di folder yang sama
  const pool = () => [...drive.files.values()].filter(scope);
  const canOff = (f) => !!offline && offlineFor(f);
  // Gemini tetap dicoba lebih dulu. Yang ditolaknya (jawaban kosong/tidak cocok) atau sudah berkali-kali gagal diterjemahkan
  // penerjemah cadangan di server sendiri, kalau kategorinya dipilih dan sumbernya bahasa Inggris.
  const toIndo = async (f, src) => {
    const title = f.n.replace(/\.[^.]+$/, '');
    const o = { title, onProg: prog(f.n, 'terjemah') };
    const spare = canOff(f) && guessLang(cueTexts(src.text, src.ext)) === 'en';
    if (!spare || (f.meta?.tf || 0) < TEXT_TRIES) {
      try { return await translateCues(src, translate, { ...o, ...(batch ? { size: batch } : {}) }); } catch (e) {
        if (!spare || !/tidak cocok/.test(e.message)) throw e;
      }
    }
    // Satu kiriman untuk seluruh isi: modelnya cukup dimuat sekali
    const text = await translateCues(src, offline, { ...o, size: 1e6 });
    spareN++;
    return text;
  };
  let spareN = 0;
  // Yang tinggal menunggu penerjemah cadangan didahulukan: tidak memakai jatah Gemini dan sudah lama tertunda
  const spareFirst = (f) => (canOff(f) && (f.meta?.tf || 0) >= TEXT_TRIES ? 0 : 1);
  const jobs = plan(pool(), canOff).sort((a, b) => spareFirst(a.f) - spareFirst(b.f));
  const imgCount = ocrOn ? planImages(pool()).filter((f) => !claudeOnly(f)).length : 0;
  const hsCount = ocrOn ? planHardsub(pool(), hardsub).length : 0;
  // Kabar untuk aplikasi: sampai video ke berapa, sedang apa, dan hasil terakhir
  const S = { st: 'jalan', t: t0, tot: jobs.length + imgCount, i: 0, done: 0, none: 0, failed: 0, ...countSubs(pool()), cur: null, last: [], why: '', hs: { done: 0, none: 0, failed: 0, found: 0, lines: 0 } };
  const tell = (p = {}) => { Object.assign(S, p); onStatus?.({ ...S, last: [...S.last], hs: { ...S.hs } }); };
  const step = (kind, n) => { // satu video beres: dibuat / tanpa subtitle / gagal
    S[kind]++;
    if (kind === 'done') S.have++;
    if (kind !== 'none') S.last = [{ n, ok: kind === 'done' ? 1 : 0 }, ...S.last].slice(0, 5);
    tell({ i: Math.min(S.tot, S.i + 1), cur: null });
  };
  const prog = (n, ph) => (a, b) => tell({ cur: { n, ph, a, b } });
  tell();
  log(`Subtitle: ${S.have} dari ${S.vid} video sudah punya subtitle Indonesia; ${jobs.length} video dicek/diterjemahkan di run ini${imgCount ? `, ${imgCount} video dengan subtitle gambar menunggu dibaca` : ''}${hsCount ? `, ${hsCount} video hardsub menunggu dibaca` : ''}`);
  // Subtitel teks didahulukan; kalau subtitel gambar juga mengantre, teks memakai sebagian waktu run saja
  // Hardsub (paling lama per video) memakai bagian terakhir run kalau ada yang mengantre
  const restBudget = hsCount ? budget * (1 - hsShare) : budget;
  const textBudget = imgCount ? restBudget * (1 - imgShare) : restBudget;
  await fs.mkdir(work, { recursive: true });
  const exists = (f, name) => [...drive.files.values()].some((x) => x.p === f.p && !x.t && x.n?.toLowerCase() === name.toLowerCase());
  const upload = async (f, name, ext, text) => {
    const file = path.join(work, 'sub.' + ext);
    await fs.writeFile(file, text);
    await drive.uploadFile(file, { name, parent: f.p, mime: 'text/plain', signal });
  };
  let done = 0, none = 0, failed = 0, k = 0, stopped = '', wait = 0;
  for (; k < jobs.length; k++) {
    if (Date.now() - t0 > textBudget || signal?.aborted) break;
    const { f, subs } = jobs[k];
    // Penerjemah sudah menolak (jatah habis): sisanya hanya MKV/MP4 yang subtitelnya sudah Indonesia, itu tidak perlu penerjemah
    const direct = canOff(f) && (f.meta?.tf || 0) >= TEXT_TRIES; // langsung ke penerjemah cadangan, tidak perlu Gemini
    if (stopped && !direct && (subs.length || !EMBED.test(f.n))) { wait++; continue; }
    tell({ cur: { n: f.n, ph: 'cek' } });
    try {
      // Hasilnya sudah ada di folder itu walau tidak dikenali dari namanya: tandai, jangan baca videonya lagi. Dulu video
      // seperti ini dibaca penuh (~7 menit) tiap server menyala, tanpa hasil.
      if (['srt', 'ass', 'ssa'].some((x) => exists(f, targetName(f.n, x)))) { await drive.setMeta(f, { sb: 2 }); step('none', f.n); await sleep(gap); continue; }
      let src = null;
      if (subs.length) {
        const L = [];
        for (const s of subs) {
          const sf = drive.files.get(s.item.id);
          if (sf && sf.s <= SUB_MAX) L.push({ ...s, text: await readText(drive, sf) });
        }
        src = pickSource(L);
        if (!src) { await drive.setMeta(f, { sb: 2 }); none++; step('none', f.n); await sleep(gap); continue; }
      } else {
        // Cek ulang MKV lama: cukup lihat daftar treknya; kalau tidak ada trek Indonesia, tidak perlu dibaca lagi
        if (rescan(f) && !hasIndoText(await mkvTracks(telegramReader(drive, f), f.s, { signal }))) { await drive.setMeta(f, { sv: 2 }); step('none', f.n); continue; }
        src = await embeddedText(f.n, telegramReader(drive, f), f.s, { signal, indoOnly: !!stopped && !direct });
        if (src === undefined) { wait++; await sleep(gap); continue; }
        if (!src) { await drive.setMeta(f, { sb: 1, sv: 2 }); none++; step('none', f.n); log(`Subtitle: tidak ada subtitle teks di ${samar(f.n)}`); await sleep(gap); continue; }
      }
      const name = targetName(f.n, src.ext);
      if (exists(f, name)) { await drive.setMeta(f, { sb: 2 }); step('none', f.n); continue; }
      // Kategori yang dikerjakan Claude (Anime): yang sudah Indonesia tetap dikeluarkan di sini (tanpa penerjemah),
      // yang perlu diterjemahkan ditandai antre untuk Claude (server/claude.js)
      if (!src.indo && claudeOnly(f) && !f.meta?.cq) { await drive.setMeta(f, { cq: Date.now() }); step('none', f.n); log(`Subtitle: ${samar(f.n)} diantrekan untuk Claude`); await sleep(gap); continue; }
      const text = src.indo ? keepFile(src) : await toIndo(f, src);
      await upload(f, name, src.ext, text);
      done++;
      step('done', f.n);
      log(`Subtitle Indonesia ${src.indo ? 'dikeluarkan dari dalam video' : 'dibuat'}: ${samar(name)}`);
      await sleep(gap);
    } catch (e) {
      if (signal?.aborted || e.message === 'CANCELLED') break;
      failed++;
      if (!e.stop) step('failed', f.n);
      if (/tidak cocok/.test(e.message)) await drive.setMeta(f, { tf: (f.meta?.tf || 0) + 1 }).catch(() => {});
      else if (direct && !e.stop && !e.setup) await drive.setMeta(f, { of: (f.meta?.of || 0) + 1 }).catch(() => {});
      log(`Subtitle gagal untuk ${samar(f.n)}: ${e.errorMessage || e.message}`);
      if (e.stop) { stopped = e.message; wait++; } // penerjemah menolak: lanjut hanya untuk yang tidak perlu diterjemahkan
    }
  }
  const img = { done: 0, none: 0, failed: 0, left: 0, ocr: 0 };
  if (ocrOn) {
    const ij = planImages(pool()).filter((f) => !claudeOnly(f)); // termasuk yang baru ditandai tanpa subtitel teks di run ini; kategori Claude dibaca Claude
    tell({ tot: S.i + (jobs.length - k + wait) + ij.length, cur: null });
    let i = 0;
    for (; i < ij.length; i++) {
      if (stopped || Date.now() - t0 > restBudget || signal?.aborted) break;
      const f = ij[i];
      const name = targetName(f.n, 'srt');
      if (exists(f, name)) { await drive.setMeta(f, { si: 2 }).catch(() => {}); step('none', f.n); continue; }
      tell({ cur: { n: f.n, ph: 'gambar' } });
      try {
        const r = await readImageSub(telegramReader(drive, f), f.s, { ocr: translate.ocr, signal, onProg: prog(f.n, 'gambar') });
        if (r) img.ocr += r.requests;
        if (!r || r.lines < 3) {
          await drive.setMeta(f, { si: 1 });
          img.none++;
          step('none', f.n);
          log(`Subtitle: tidak ada subtitle gambar yang terbaca di ${samar(f.n)}`);
          await sleep(gap);
          continue;
        }
        const text = r.lang === 'id'
          ? buildFile(r.text, 'srt', []) // sudah bahasa Indonesia: cukup dikeluarkan, tidak diterjemahkan ulang
          : await toIndo(f, { text: r.text, ext: 'srt' });
        await upload(f, name, 'srt', text);
        await drive.setMeta(f, { si: 2 }).catch(() => {});
        img.done++;
        step('done', f.n);
        log(`Subtitle Indonesia dari subtitle gambar dibuat${r.lang === 'id' ? ' (sudah Indonesia, tanpa terjemahan)' : ''}: ${samar(name)}`);
        await sleep(gap);
      } catch (e) {
        if (signal?.aborted || e.message === 'CANCELLED') break;
        img.failed++;
        if (!e.stop) step('failed', f.n);
        log(`Subtitle gambar gagal untuk ${samar(f.n)}: ${e.errorMessage || e.message}`);
        if (e.stop) { stopped = e.message; break; }
        await drive.setMeta(f, { sf: (f.meta?.sf || 0) + 1 }).catch(() => {});
      }
    }
    img.left = ij.length - i;
  }
  // Hardsub: tulisan yang menempel di gambar dibaca jadi "<video>.hardsub.srt" (tanpa terjemahan), ditampilkan pemutar
  // hanya saat layar di-zoom. Permintaan Iyos 25 Des: hardsub Indonesia di Anime/Movie kepotong waktu di-zoom.
  const hs = { done: 0, none: 0, failed: 0, left: 0, ocr: 0 };
  if (ocrOn) {
    const hj = planHardsub(pool(), hardsub);
    tell({ tot: S.i + (jobs.length - k + wait) + img.left + hj.length, cur: null });
    let i = 0;
    if (hj.length && !stopped && left() > 0) await toolsReady().catch((e) => { stopped = e.message; });
    for (; i < hj.length; i++) {
      // Satu video butuh beberapa menit: jangan mulai kalau sisa waktunya tinggal sedikit
      if (stopped || left() < 6 * 60 * 1000 || signal?.aborted) break;
      const f = hj[i];
      const name = hardsubName(f.n);
      if (exists(f, name)) { await drive.setMeta(f, { hs: 2 }).catch(() => {}); step('none', f.n); continue; }
      tell({ cur: { n: f.n, ph: 'hardsub' } });
      try {
        const r = await readHardsub(telegramReader(drive, f), f.s, { ocr: translate.ocr, signal, work, onProg: prog(f.n, 'hardsub'), onFound: (n) => { S.hs.found = n; }, fetchTo: drive.client ? (file) => telegramDownload(drive, f, file, { signal, lanes: dlLanes?.(), onBytes: (b) => prog(f.n, 'hardsub')(Math.min(0.99, b / f.s), 3) }) : null });
        hs.ocr += r.requests;
        Object.assign(S.hs, { found: r.found, lines: r.lines }); // angka baris video terakhir (tanpa nama), untuk kabar
        if (!r.text) {
          S.hs.none++;
          await drive.setMeta(f, { hs: 1 });
          hs.none++;
          step('none', f.n);
          log(`Subtitle: tidak ada hardsub yang terbaca di ${samar(f.n)}`);
          continue;
        }
        await upload(f, name, 'srt', buildFile(r.text, 'srt', []));
        await drive.setMeta(f, { hs: 2 }).catch(() => {});
        hs.done++;
        S.hs.done++;
        step('done', f.n);
        log(`Hardsub dibaca jadi subtitle (${r.lines} baris): ${samar(name)}`);
        await sleep(gap);
      } catch (e) {
        if (signal?.aborted || e.message === 'CANCELLED') break;
        hs.failed++;
        S.hs.failed++;
        if (!e.stop) step('failed', f.n);
        log(`Hardsub gagal dibaca untuk ${samar(f.n)}: ${e.errorMessage || e.message}`);
        if (e.stop) { stopped = e.message; break; }
        await drive.setMeta(f, { hf: (f.meta?.hf || 0) + 1 }).catch(() => {});
      }
    }
    hs.left = hj.length - i;
  }
  await fs.rm(work, { recursive: true, force: true });
  const rest = jobs.length - k + wait + img.left + hs.left;
  tell({ ...countSubs(pool()), st: rest > 0 ? 'tunggu' : 'selesai', cur: null, why: stopped, i: Math.max(0, S.tot - rest) });
  return { done, none, failed, left: jobs.length - k + wait, stopped, img, hs, spare: spareN, status: S };
}

/**
 * Penerjemah lewat /api/translate di Vercel dengan token OIDC GitHub Actions (butuh izin id-token: write).
 * Galat yang tidak akan sembuh di run ini (token ditolak, AI belum aktif / kredit habis) diberi tanda stop.
 */
export function makeTranslator({ base, env = process.env, audience = 'awanku-drive-translate' }) {
  let tok = null; // { v, at }
  const token = async () => {
    if (tok && Date.now() - tok.at < 4 * 60 * 1000) return tok.v;
    if (!env.ACTIONS_ID_TOKEN_REQUEST_URL || !env.ACTIONS_ID_TOKEN_REQUEST_TOKEN) throw Object.assign(new Error('token OIDC GitHub tidak tersedia (izin id-token)'), { stop: true });
    const r = await fetch(`${env.ACTIONS_ID_TOKEN_REQUEST_URL}&audience=${encodeURIComponent(audience)}`, { headers: { Authorization: `bearer ${env.ACTIONS_ID_TOKEN_REQUEST_TOKEN}` } });
    const j = await r.json();
    if (!j.value) throw Object.assign(new Error('token OIDC GitHub gagal diambil'), { stop: true });
    tok = { v: j.value, at: Date.now() };
    return tok.v;
  };
  return async (body) => {
    for (let a = 0; ; a++) {
      let r, j = {};
      try {
        r = await fetch(`${base}/api/translate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await token()}` },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(90000),
        });
        j = await r.json().catch(() => ({}));
      } catch (e) {
        if (e.stop) throw e;
        if (a < 4) { await sleep(5000 * (a + 1)); continue; }
        throw e;
      }
      if (r.ok) return j;
      const stop = ['token_github_salah', 'ai_belum_aktif', 'ai_ditolak'].includes(j.error) || r.status === 503 || r.status === 401;
      if (!stop && (r.status === 429 || r.status >= 500) && a < 6) { await sleep(10000 * (a + 1)); continue; }
      throw Object.assign(new Error(`penerjemah menolak: ${j.error || r.status}${j.detail ? ` (${j.detail})` : ''}`), { stop: stop || r.status === 429 });
    }
  };
}
