/**
 * Akses cepat (gaya Google Drive): file yang paling baru diunggah atau diubah,
 * ditampilkan di atas Drive Saya supaya tak perlu masuk-keluar folder.
 * @param {Iterable<object>} items semua item Drive
 * @param {(it: object) => boolean} alive true kalau item (dan foldernya) tidak di sampah
 * @param {number} n jumlah maksimal
 */
export function quickPicks(items, alive, n = 8, opened = {}, hide = () => false) {
  const L = [];
  for (const it of items) if (it.k === 'file' && !it.vh && !it.broken && !it.t && alive(it) && !hide(it)) L.push(it);
  // File yang baru kamu buka ikut naik, seperti saran di Google Drive dan "Terbaru" di OneDrive
  const at = (it) => Math.max(it.e || 0, opened[it.id] || 0);
  return L.sort((a, b) => at(b) - at(a)).slice(0, n);
}

/** Teks kecil di kartu akses cepat: kapan dibuka (kalau itu yang terbaru) atau kapan diubah. */
export function quickWhen(it, opened = {}, day, now = Date.now()) {
  const o = opened[it.id] || 0;
  if (o && o >= (it.e || 0)) {
    const d0 = new Date(now); d0.setHours(0, 0, 0, 0);
    if (o >= d0.getTime()) return 'Kamu buka hari ini';
    if (o >= d0.getTime() - 86400000) return 'Kamu buka kemarin';
    return `Kamu buka ${day(o)}`;
  }
  // Belum dibuka: kapan terakhir diubah, dengan kata-kata seperti Google Drive ("Diubah hari ini")
  const e = it.e || 0, d0 = new Date(now); d0.setHours(0, 0, 0, 0);
  if (e && e >= d0.getTime() && e <= now + 60000) return 'Diubah hari ini';
  if (e && e >= d0.getTime() - 86400000 && e < d0.getTime()) return 'Diubah kemarin';
  return day(e);
}

/** Catatan file yang dibuka: { id: waktu }, paling banyak `max` yang terbaru. */
export function noteOpened(log, id, now = Date.now(), max = 60) {
  const next = { ...log, [id]: now };
  const ids = Object.keys(next);
  if (ids.length > max) ids.sort((a, b) => next[a] - next[b]).slice(0, ids.length - max).forEach((k) => delete next[k]);
  return next;
}
/** Baris akses cepat hanya berguna kalau file cukup banyak untuk dicari-cari. */
export const quickWorth = (fileCount, picks) => fileCount >= 6 && picks.length >= 3;

/** Folder data aplikasi AniDrive (isi riwayat/progres tontonan): tidak perlu muncul di Akses cepat. */
export const HIDDEN_QUICK = /^anidrive( data)?$/i;
/**
 * true kalau file ada di dalam folder AniDrive / AniDrive Data (di tingkat mana pun), atau file data AniDrive
 * (anidrive-state…json). Hanya disembunyikan dari Akses cepat; file & foldernya tetap ada di tempatnya.
 * parentOf(it) -> item folder induk (atau null di Drive Saya).
 */
export function quickHidden(it, parentOf, memo = new Map()) {
  if (/^anidrive-/i.test(String(it?.n || ''))) return true;
  const seen = [];
  let hit = false;
  for (let f = parentOf(it); f; f = parentOf(f)) {
    if (memo.has(f.id)) { hit = memo.get(f.id); break; }
    seen.push(f.id);
    if (HIDDEN_QUICK.test(String(f.n || '').trim())) { hit = true; break; }
    if (seen.length > 64) break; // pohon melingkar
  }
  for (const id of seen) memo.set(id, hit);
  return hit;
}
