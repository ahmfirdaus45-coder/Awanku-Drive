/**
 * Akses cepat (gaya Google Drive): file yang paling baru diunggah atau diubah,
 * ditampilkan di atas Drive Saya supaya tak perlu masuk-keluar folder.
 * @param {Iterable<object>} items semua item Drive
 * @param {(it: object) => boolean} alive true kalau item (dan foldernya) tidak di sampah
 * @param {number} n jumlah maksimal
 */
export function quickPicks(items, alive, n = 8) {
  const L = [];
  for (const it of items) if (it.k === 'file' && !it.vh && !it.broken && !it.t && alive(it)) L.push(it);
  return L.sort((a, b) => (b.e || 0) - (a.e || 0)).slice(0, n);
}
/** Baris akses cepat hanya berguna kalau file cukup banyak untuk dicari-cari. */
export const quickWorth = (fileCount, picks) => fileCount >= 6 && picks.length >= 3;
