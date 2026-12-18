// Riwayat pencarian (seperti Google Drive): kata kunci terakhir muncul saat kotak cari diketuk.
const KEY = 'awk_qhist';
export const QHIST_MAX = 8;

/** Tambah kata kunci ke depan daftar: tanpa dobel (huruf besar/kecil sama), maksimal QHIST_MAX. */
export function addQuery(list, q) {
  const t = String(q || '').replace(/\s+/g, ' ').trim().slice(0, 100);
  if (t.length < 2) return list;
  return [t, ...list.filter((x) => x.toLowerCase() !== t.toLowerCase())].slice(0, QHIST_MAX);
}
export function readQ(store = globalThis.localStorage) {
  try { const v = JSON.parse(store?.getItem(KEY) || '[]'); return Array.isArray(v) ? v.filter((x) => typeof x === 'string').slice(0, QHIST_MAX) : []; } catch { return []; }
}
export function writeQ(list, store = globalThis.localStorage) {
  try { if (list.length) store?.setItem(KEY, JSON.stringify(list)); else store?.removeItem(KEY); } catch {}
}
