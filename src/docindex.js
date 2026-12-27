// Cari isi file: teks dokumen (PDF, Word .docx, file teks) dibaca dan disimpan di perangkat
// (IndexedDB), supaya pencarian juga menemukan kata di dalam dokumen, bukan hanya di nama.
// Teks dibaca saat file diunggah dari perangkat ini, saat dokumen dibuka, atau saat pengguna
// menekan "Baca isi dokumen" di hasil pencarian. PDF hasil scan (gambar tanpa teks) tidak terbaca.
import { openPdf, loadMammoth } from './docview.js';

export const MAX_BYTES = 30 * 1024 * 1024; // dokumen lebih besar tidak dibaca isinya
const MAX_CHARS = 400000; // teks per dokumen yang disimpan
const MAX_PAGES = 500;

/** Jenis teks yang bisa dibaca dari file: 'pdf' | 'docx' | 'text' | null. */
export function textType(it) {
  if (!it || it.k === 'folder') return null;
  const m = it.m || '';
  const n = (it.n || '').toLowerCase();
  if (m === 'application/pdf' || n.endsWith('.pdf')) return 'pdf';
  if (m === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' || n.endsWith('.docx')) return 'docx';
  // Hati-hati: MIME Excel/PowerPoint ("...openxmlformats...") juga mengandung "xml" padahal isinya ZIP.
  // Dulu .xlsx/.pptx ikut dibaca sebagai teks (sampah biner) dan bikin hasil pencarian ngawur.
  if (m.startsWith('text/') || /^application\/([\w.+-]*\+)?(json|xml)$/.test(m) || /csv|markdown/.test(m) || /\.(txt|md|csv|json|srt|ass|log|xml|html?)$/.test(n)) return 'text';
  return null;
}
export const canIndex = (it) => !!textType(it) && !it.broken && (it.s || 0) > 0 && it.s <= MAX_BYTES;

/** Rapikan teks: spasi berlebih jadi satu, dipotong ke batas simpan. */
export function tidy(t) {
  return String(t || '').replace(/\s+/g, ' ').trim().slice(0, MAX_CHARS);
}
/** Huruf kecil tanpa tanda aksen, untuk dicocokkan. */
// Disatukan lagi (NFC) setelah aksen dibuang: tanpa itu huruf Jepang/Korea terurai jadi lebih panjang dan
// potongan hasil pencarian menunjuk ke bagian teks yang salah.
export const fold = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').normalize('NFC');
/** Kata-kata pencarian (huruf kecil). */
export const words = (q) => fold(q).split(/\s+/).filter(Boolean);

/** Semua kata ada di teks (teks sudah di-fold). */
export function hasAll(text, ws) {
  if (!text || !ws.length) return false;
  for (const w of ws) if (!text.includes(w)) return false;
  return true;
}

/** Potongan teks di sekitar kata pertama yang cocok, untuk ditampilkan di hasil pencarian. */
export function snippet(orig, folded, ws, span = 70) {
  if (!orig || !ws.length) return '';
  let at = -1, len = 0;
  for (const w of ws) { const i = folded.indexOf(w); if (i >= 0 && (at < 0 || i < at)) { at = i; len = w.length; } }
  if (at < 0) return '';
  const a = Math.max(0, at - span / 2);
  const b = Math.min(orig.length, at + len + span);
  // jangan memotong di tengah kata
  let s = Math.floor(a), e = b;
  if (s > 0) { const sp = orig.indexOf(' ', s); if (sp >= 0 && sp < at) s = sp + 1; }
  if (e < orig.length) { const sp = orig.lastIndexOf(' ', e); if (sp > at + len) e = sp; }
  return `${s > 0 ? '…' : ''}${orig.slice(s, e)}${e < orig.length ? '…' : ''}`;
}

// ---------- ambil teks ----------
export async function extractText(blob, type) {
  if (type === 'text') return tidy(await blob.slice(0, MAX_CHARS * 4).text());
  if (type === 'docx') {
    const mammoth = await loadMammoth();
    const r = await mammoth.extractRawText({ arrayBuffer: await blob.arrayBuffer() });
    return tidy(r.value);
  }
  if (type === 'pdf') {
    const doc = await openPdf(new Uint8Array(await blob.arrayBuffer()));
    try {
      const out = [];
      let n = 0;
      for (let i = 1; i <= Math.min(doc.numPages, MAX_PAGES); i++) {
        const page = await doc.getPage(i);
        const tc = await page.getTextContent();
        const t = tc.items.map((x) => x.str + (x.hasEOL ? '\n' : '')).join(' ');
        out.push(t);
        n += t.length;
        page.cleanup();
        if (n > MAX_CHARS) break;
      }
      return tidy(out.join('\n'));
    } finally {
      doc.destroy();
    }
  }
  return '';
}

// ---------- simpanan di perangkat ----------
const DB = 'awanku-text';
const STORE = 'text';
let dbp = null;
function db() {
  if (!dbp) {
    dbp = new Promise((res, rej) => {
      if (typeof indexedDB === 'undefined') return rej(new Error('no idb'));
      const r = indexedDB.open(DB, 1);
      r.onupgradeneeded = () => r.result.createObjectStore(STORE);
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    }).catch((e) => { dbp = null; throw e; });
  }
  return dbp;
}
function tx(mode, fn) {
  return db().then((d) => new Promise((res, rej) => {
    const t = d.transaction(STORE, mode);
    const out = fn(t.objectStore(STORE));
    t.oncomplete = () => res(out?.result);
    t.onerror = () => rej(t.error);
    t.onabort = () => rej(t.error);
  }));
}

// id -> { t: teks asli, f: teks di-fold, s: ukuran file saat dibaca }
const mem = new Map();
let loaded = null;
/** Muat indeks dari perangkat ke memori (sekali). */
export function loadIndex() {
  if (!loaded) {
    loaded = tx('readonly', (s) => {
      const c = s.openCursor();
      c.onsuccess = () => {
        const cur = c.result;
        if (!cur) return;
        const v = cur.value;
        if (v && typeof v.t === 'string') mem.set(cur.key, { t: v.t, f: fold(v.t), s: v.s || 0 });
        cur.continue();
      };
      return null;
    }).catch(() => {});
  }
  return loaded;
}
/** Sudah dibaca isinya (untuk ukuran file yang sama). */
export const indexed = (it) => { const e = mem.get(it.id); return !!e && (!it.s || !e.s || e.s === it.s); };

/** Cocokkan isi file `it` dengan kata-kata pencarian. Hasil: potongan teks, atau null. */
export function contentHit(it, ws) {
  const e = mem.get(it.id);
  if (!e || !hasAll(e.f, ws)) return null;
  return snippet(e.t, e.f, ws) || '';
}

const busy = new Map();
/** Baca teks dari blob dan simpan untuk file `it`. Gagal diam-diam (pencarian nama tetap jalan). */
export function indexBlob(it, blob) {
  const type = textType(it);
  if (!type || indexed(it) || (blob?.size || 0) > MAX_BYTES) return Promise.resolve(false);
  if (busy.has(it.id)) return busy.get(it.id);
  const p = (async () => {
    const t = await extractText(blob, type);
    mem.set(it.id, { t, f: fold(t), s: it.s || 0 });
    await tx('readwrite', (s) => s.put({ t, s: it.s || 0, at: Date.now() }, it.id)).catch(() => {});
    return true;
  })().catch((e) => { console.warn('baca isi', it.n, e); return false; }).finally(() => busy.delete(it.id));
  busy.set(it.id, p);
  return p;
}
/** Hapus teks file yang dihapus permanen. */
export function dropIndex(ids) {
  for (const id of ids) mem.delete(id);
  return tx('readwrite', (s) => { for (const id of ids) s.delete(id); return null; }).catch(() => {});
}
export function clearIndex() {
  mem.clear();
  return tx('readwrite', (s) => s.clear()).catch(() => {});
}
