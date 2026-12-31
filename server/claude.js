// Subtitel kategori tertentu (Anime dan Movie) dikerjakan Claude, bukan Gemini (permintaan Iyos 25 Des: Anime dan
// Movie pakai Claude, sisanya Gemini gratis). Server tidak bisa memanggil Claude, jadi pertukarannya lewat GitHub:
//   - "ambil": server mengumpulkan subtitel Anime yang perlu diterjemahkan / dibaca (teks asing, atau gambar PGS/VobSub
//     sebagai PNG), mengenkripsinya, lalu disimpan sebagai artifact run. Kunci AES diturunkan dari login server (tidak
//     pernah ditulis), dikirim terbungkus kunci publik RSA milik sesi Claude yang meminta (input workflow).
//   - "simpan": hasil terjemahan Claude (terenkripsi dengan kunci yang sama) dibaca dari branch claude-subs, lalu
//     diunggah sebagai "<video>.id.srt/.ass" di sebelah videonya, sama seperti hasil Gemini.
// Repo publik: yang lewat GitHub hanya data terenkripsi dan nomor file, tanpa nama file/folder.
import crypto from 'node:crypto';
import { gzipSync, gunzipSync } from 'node:zlib';
import { findSubs, SUB_MAX } from '../src/subs.js';
import { pickSource, targetName, keepFile } from '../src/subtr.js';
import { embeddedText } from '../src/mp4sub.js';
import { imageFrames } from './imgsub.js';
import { plan, claudeWaiting } from './subs.js';

const VIDEO = /\.(mkv|mp4|m4v|webm|avi|mov|ts|m2ts|wmv|flv)$/i;

/** Pemeriksa kategori: video yang salah satu folder di atasnya bernama seperti `pola` (bawaan: anime atau movie). */
export function categoryOf(drive, pattern = /anime|movie/i, skip = /hentai/i) {
  const cache = new Map();
  const up = (id, depth = 0) => {
    if (!id || id === 'root' || depth > 30) return false;
    if (cache.has(id)) return cache.get(id);
    const d = drive.folders.get(id);
    const r = !!d && ((pattern.test(d.n || '') && !skip?.test(d.n || '')) || up(d.p, depth + 1));
    cache.set(id, r);
    return r;
  };
  return (f) => up(f.p);
}

/** Kunci pertukaran: diturunkan dari login server, jadi tidak perlu secret baru dan tidak pernah tertulis di log. */
export const exchangeKey = (secret) => crypto.createHmac('sha256', String(secret || '')).update('awanku-claude-subtitle-v1').digest();

export function seal(obj, key) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([c.update(gzipSync(Buffer.from(JSON.stringify(obj)))), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64');
}
export function unseal(b64, key) {
  const b = Buffer.from(String(b64).trim(), 'base64');
  const d = crypto.createDecipheriv('aes-256-gcm', key, b.subarray(0, 12));
  d.setAuthTag(b.subarray(12, 28));
  return JSON.parse(gunzipSync(Buffer.concat([d.update(b.subarray(28)), d.final()])).toString('utf8'));
}

const asItem = (f) => ({ id: f.id, n: f.n, k: 'file', s: f.s, t: f.t, broken: f.broken });

/** Isi Drive dalam bentuk item aplikasi (folder + file dengan tanda subtitelnya), untuk src/hardlist.js. */
export const listItems = (drive) => [
  ...[...drive.folders].map(([id, d]) => ({ id, n: d.n || '', p: d.p, t: d.t, k: 'folder' })),
  ...[...drive.files.values()].map((f) => ({ ...asItem(f), p: f.p, m: f.m, sb: f.meta?.sb, si: f.meta?.si, hs: f.meta?.hs })),
];

/**
 * Susunan satu kategori di folder AniDrive (mis. "asmr") untuk sesi Claude: jalur, ukuran, jenis; tanpa isi file.
 * Yang di sampah, rusak, atau induknya hilang dilewati. Hasil { dirs: [jalur], files: [{ p: jalur, s, m }] }.
 */
export function folderTree(items, category) {
  const want = String(category || '').trim().toLowerCase();
  const list = [...items], dirs = new Map(list.filter((x) => x.k === 'folder').map((x) => [x.id, x]));
  const chain = (id) => {
    const r = [];
    for (let i = 0; id && id !== 'root'; i++) { const d = dirs.get(id); if (!d || d.t || i > 30) return null; r.unshift(String(d.n || '').trim()); id = d.p; }
    return r;
  };
  const rel = (id) => {
    const c = chain(id);
    const a = c ? c.findIndex((n) => n.toLowerCase() === 'anidrive') : -1;
    return a >= 0 && c[a + 1]?.toLowerCase() === want ? c.slice(a + 2) : null;
  };
  const out = { dirs: [], files: [] };
  for (const d of dirs.values()) { const r = d.t ? null : rel(d.id); if (r?.length) out.dirs.push(r.join('/')); }
  for (const f of list) {
    if (f.k !== 'file' || f.t || f.broken || !f.n) continue;
    const r = rel(f.p);
    if (r) out.files.push({ p: [...r, f.n].join('/'), s: f.s || 0, m: f.m || '' });
  }
  const by = (a, b) => a.localeCompare(b, undefined, { numeric: true });
  out.dirs.sort(by); out.files.sort((a, b) => by(a.p, b.p));
  return out;
}

/** Ringkasan per kategori (tanpa nama): jumlah video, yang sudah punya subtitle Indonesia, dan sebab yang belum. */
export function stats(files, inCat) {
  const live = files.filter((f) => !f.broken && !f.t && f.n);
  const byParent = new Map();
  for (const f of live) { const l = byParent.get(f.p) || []; l.push(asItem(f)); byParent.set(f.p, l); }
  const out = {};
  for (const f of live) {
    if (!VIDEO.test(f.n)) continue;
    const k = inCat(f) ? 'claude' : 'gemini';
    const s = (out[k] ||= { video: 0, sudah: 0, antre_claude: 0, gambar: 0, tanpa_sub: 0, belum_dicek: 0, gagal: 0 });
    s.video++;
    const subs = findSubs(asItem(f), byParent.get(f.p) || []);
    const m = f.meta || {};
    if (subs.some((x) => x.lang === 'id')) s.sudah++;
    else if (claudeWaiting(f)) s.antre_claude++;
    else if (m.tf >= 3 || m.sf >= 3) s.gagal++;
    else if (m.sb === 1 && !m.si && /\.mkv$/i.test(f.n)) s.gambar++;
    else if (m.sb) s.tanpa_sub++;
    else s.belum_dicek++;
  }
  return out;
}

/**
 * Kumpulkan pekerjaan Claude: video kategori itu yang ditandai antre (meta cq) atau punya subtitel gambar yang
 * belum dibaca. Hasil { stats, jobs: [{ id, kind: 'text'|'image', ... }] } (maks `max` video, sampai `bytes`).
 */
export async function collect(drive, { inCat, reader, max = 20, bytes = 40 * 1024 * 1024, signal, log = console.log, readText, scope = () => true, budget = 15 * 60 * 1000, onProg, withFresh = false }) {
  const t0 = Date.now();
  const files = [...drive.files.values()].filter(scope);
  const live = files.filter((f) => !f.broken && !f.t && f.n && VIDEO.test(f.n) && inCat(f));
  const byParent = new Map();
  for (const f of files.filter((x) => !x.broken && !x.t && x.n)) { const l = byParent.get(f.p) || []; l.push(asItem(f)); byParent.set(f.p, l); }
  // Yang belum pernah dicek juga diambil (tidak menunggu putaran Gemini menandainya): subtitel teks yang sudah
  // Indonesia dilewati di sini, karena putaran Gemini mengeluarkannya sendiri tanpa penerjemah
  const fresh = new Set(plan(files).map((j) => j.f.id));
  // Yang sudah pasti ada isinya didahulukan: antre Claude, lalu subtitel gambar, lalu yang belum dicek
  const rank = (f) => (claudeWaiting(f) ? 0 : fresh.has(f.id) ? 2 : 1);
  const need = live.filter((f) => {
    const subs = findSubs(asItem(f), byParent.get(f.p) || []);
    if (subs.some((x) => x.lang === 'id')) return false;
    const m = f.meta || {};
    return claudeWaiting(f) || (withFresh && fresh.has(f.id)) || (m.sb === 1 && !m.si && (m.sf || 0) < 3 && /\.mkv$/i.test(f.n));
  }).sort((a, b) => rank(a) - rank(b) || String(a.p).localeCompare(String(b.p)) || a.n.localeCompare(b.n, undefined, { numeric: true }));
  const jobs = [];
  let size = 0;
  const n = { kosong: 0, indo: 0, gagal: 0, why: '' }; // ringkasan untuk kabar (tanpa nama file)
  for (const f of need) {
    if (jobs.length >= max || size >= bytes || signal?.aborted) break;
    if (jobs.length && Date.now() - t0 > budget) break; // kiriman tidak ditahan lama; sisanya di kiriman berikutnya
    onProg?.({ dicek: need.indexOf(f), perlu: need.length, kirim: jobs.length, ...n });
    const title = f.n.replace(/\.[^.]+$/, '');
    try {
      if (claudeWaiting(f) || fresh.has(f.id)) {
        let src = null;
        const subs = findSubs(asItem(f), byParent.get(f.p) || []);
        if (subs.length) {
          const L = [];
          for (const s of subs) { const sf = drive.files.get(s.item.id); if (sf && sf.s <= SUB_MAX) L.push({ ...s, text: await readText(sf) }); }
          src = pickSource(L);
        } else src = await embeddedText(f.n, reader(f), f.s, { signal, workers: 8 });
        if (!src) { n.kosong++; if (!subs.length) await drive.setMeta(f, { sb: 1, sv: 2 }).catch(() => {}); continue; } // tidak ada subtitel teks: jangan dibaca lagi
        if (src.indo) { n.indo++; continue; } // sudah Indonesia: dikeluarkan putaran biasa tanpa penerjemah
        if (!f.meta?.cq) await drive.setMeta(f, { cq: Date.now() }).catch(() => {});
        jobs.push({ id: f.id, kind: 'text', title, ext: src.ext, lang: src.lang, text: src.text });
        size += src.text.length;
      } else {
        const r = await imageFrames(reader(f), f.s, { signal, workers: 8 });
        if (!r || r.frames.length < 3) { n.kosong++; await drive.setMeta(f, { si: 1 }); continue; }
        const frames = r.frames.map((x) => ({ a: Math.round(x.a), b: Math.round(x.b), png: x.png.toString('base64') }));
        jobs.push({ id: f.id, kind: 'image', title, lang: r.lang, frames });
        size += frames.reduce((n, x) => n + x.png.length, 0);
      }
    } catch (e) {
      if (signal?.aborted) break;
      n.gagal++; n.why = String(e.errorMessage || e.message).slice(0, 120);
      log(`Claude: video dilewati (${e.errorMessage || e.message})`);
    }
  }
  return { stats: stats(files, inCat), left: need.length - jobs.length, jobs };
}

/** Bungkus kiriman untuk sesi Claude: kunci AES dibungkus RSA-OAEP (SHA-256) dengan kunci publiknya. */
export function wrapFor(pubB64, key, payload) {
  const pem = `-----BEGIN PUBLIC KEY-----\n${String(pubB64).replace(/\s+/g, '').match(/.{1,64}/g).join('\n')}\n-----END PUBLIC KEY-----\n`;
  const k = crypto.publicEncrypt({ key: pem, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, key);
  return { v: 1, k: k.toString('base64'), d: seal(payload, key) };
}

/**
 * Simpan hasil Claude: [{ id, ext, text }] -> "<video>.id.<ext>" di folder video (yang sudah ada dilewati).
 * upload(f, name, ext, text) mengunggah satu file. Hasil { saved, skipped }.
 */
export async function store(drive, results, { upload, log = console.log }) {
  let saved = 0, skipped = 0;
  for (const r of results || []) {
    const f = drive.files.get(r.id);
    const ext = r.ext === 'ass' ? 'ass' : 'srt';
    if (!f || f.t || !String(r.text || '').trim()) { skipped++; continue; }
    const name = targetName(f.n, ext);
    if ([...drive.files.values()].some((x) => x.p === f.p && !x.t && x.n?.toLowerCase() === name.toLowerCase())) { skipped++; continue; }
    const text = keepFile({ text: r.text, ext });
    await upload(f, name, ext, text);
    await drive.setMeta(f, { cq: 0, ...(r.kind === 'image' ? { si: 2 } : {}) }).catch(() => {});
    saved++;
  }
  log(`Claude: ${saved} subtitle Indonesia disimpan${skipped ? `, ${skipped} dilewati` : ''}`);
  return { saved, skipped };
}
