// Terjemahkan subtitel semua video di Drive lebih dulu (tanpa menunggu videonya dibuka), dijalankan server
// pemindahan di GitHub Actions bersamaan dengan pemindahan & perapian, lewat login Telegram yang sama.
// Hasilnya sama persis dengan terjemahan di aplikasi: "<nama video>.id.ass" / ".id.srt" di folder yang sama.
//   - subtitel terpisah bahasa asing (.srt/.vtt/.ass bernama sama) diterjemahkan;
//   - kalau tidak ada, subtitel teks bawaan MKV diambil (lihat src/mkvsub.js);
//   - video yang sudah punya subtitel Indonesia dilewati; video tanpa subtitel teks ditandai (meta sb) supaya
//     tidak diperiksa ulang tiap run.
import { samar } from './samar.js';
import fs from 'node:fs/promises';
import path from 'node:path';
import tg from 'telegram';
import bigIntMod from 'big-integer';
import { findSubs, SUB_MAX } from '../src/subs.js';
import { pickSource, targetName, translateCues } from '../src/subtr.js';
import { embeddedSub } from '../src/mkvsub.js';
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
 * Hasil [{ f, subs }]: subs = subtitel terpisah yang ditemukan (bisa kosong -> coba subtitel bawaan MKV).
 */
export function plan(files) {
  const live = files.filter((f) => !f.broken && !f.t && f.n);
  const byParent = new Map();
  for (const f of live) { const l = byParent.get(f.p) || []; l.push(asItem(f)); byParent.set(f.p, l); }
  const out = [];
  for (const f of live) {
    if (!VIDEO.test(f.n)) continue;
    const subs = findSubs(asItem(f), byParent.get(f.p) || []);
    if (subs.some((s) => s.lang === 'id')) continue;
    if (!subs.length && (!/\.mkv$/i.test(f.n) || f.meta?.sb)) continue;
    if (subs.length && f.meta?.sb === 2) continue; // subtitel terpisahnya sudah dicek: bukan bahasa asing / kosong
    out.push({ f, subs });
  }
  return out.sort((a, b) => String(a.f.p).localeCompare(String(b.f.p)) || a.f.n.localeCompare(b.f.n, undefined, { numeric: true }));
}

/** Pembaca byte file Drive di Telegram (potongan 512 KB, menyeberangi bagian file 1,95 GB). */
export function telegramReader(drive, f) {
  const docs = new Map([[0, f.doc]]);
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
async function readText(drive, f) {
  const u = await telegramReader(drive, f)(0, f.s);
  return new TextDecoder().decode(u).replace(/^\uFEFF/, '');
}

/**
 * Terjemahkan sebanyak mungkin dalam `budget` ms. translate(body) -> { t } memanggil /api/translate.
 * Hasil { done, none, failed, left, stopped }. Berhenti lebih awal kalau penerjemah menolak (mis. kredit AI habis).
 */
export async function translateAll(drive, { budget, translate, log = console.log, signal, gap = 2500, work = '/tmp/awk/subtitle', batch }) {
  const t0 = Date.now();
  const jobs = plan([...drive.files.values()]);
  log(`Subtitle: ${jobs.length} video belum punya subtitle Indonesia`);
  await fs.mkdir(work, { recursive: true });
  let done = 0, none = 0, failed = 0, k = 0, stopped = '';
  for (; k < jobs.length; k++) {
    if (Date.now() - t0 > budget || signal?.aborted) break;
    const { f, subs } = jobs[k];
    try {
      let src = null;
      if (subs.length) {
        const L = [];
        for (const s of subs) {
          const sf = drive.files.get(s.item.id);
          if (sf && sf.s <= SUB_MAX) L.push({ ...s, text: await readText(drive, sf) });
        }
        src = pickSource(L);
        if (!src) { await drive.setMeta(f, { sb: 2 }); none++; await sleep(gap); continue; }
      } else {
        src = await embeddedSub(telegramReader(drive, f), f.s, { signal });
        if (!src) { await drive.setMeta(f, { sb: 1 }); none++; log(`Subtitle: tidak ada subtitle teks di ${samar(f.n)}`); await sleep(gap); continue; }
      }
      const name = targetName(f.n, src.ext);
      if ([...drive.files.values()].some((x) => x.p === f.p && !x.t && x.n?.toLowerCase() === name.toLowerCase())) continue;
      const text = await translateCues(src, translate, { title: f.n.replace(/\.[^.]+$/, ''), ...(batch ? { size: batch } : {}) });
      const file = path.join(work, 'sub.' + src.ext);
      await fs.writeFile(file, text);
      await drive.uploadFile(file, { name, parent: f.p, mime: 'text/plain', signal });
      done++;
      log(`Subtitle Indonesia dibuat: ${samar(name)}`);
      await sleep(gap);
    } catch (e) {
      if (signal?.aborted || e.message === 'CANCELLED') break;
      failed++;
      log(`Subtitle gagal untuk ${samar(f.n)}: ${e.errorMessage || e.message}`);
      if (e.stop) { stopped = e.message; break; } // penerjemah menolak: tidak ada gunanya lanjut di run ini
    }
  }
  await fs.rm(work, { recursive: true, force: true });
  return { done, none, failed, left: jobs.length - k, stopped };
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
