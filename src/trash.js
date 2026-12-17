// Tempat sampah 30 hari: item yang dibuang menyimpan waktu buangnya (td), lalu dihapus
// permanen otomatis setelah 30 hari, seperti Google Drive.
export const TRASH_DAYS = 30;
const DAY = 24 * 60 * 60 * 1000;

/** Perubahan metadata saat item dibuang ke sampah. */
export const trashPatch = (now = Date.now()) => ({ t: true, td: now });
/** Perubahan metadata saat item dikeluarkan dari sampah (waktu buang dihapus). */
export const untrashPatch = () => ({ t: false, td: 0 });

/** Sisa hari sebelum dihapus otomatis (0 = hari ini), atau null kalau belum punya tanggal buang. */
export function daysLeft(it, now = Date.now()) {
  if (!it?.t || !it.td) return null;
  return Math.max(0, Math.ceil((it.td + TRASH_DAYS * DAY - now) / DAY));
}

/** Teks kecil di kartu item sampah. */
export function leftText(it, now = Date.now()) {
  const d = daysLeft(it, now);
  if (d == null) return 'Dihapus otomatis 30 hari lagi';
  if (d <= 0) return 'Dihapus otomatis hari ini';
  if (d === 1) return 'Dihapus otomatis besok';
  return `Dihapus otomatis ${d} hari lagi`;
}

/**
 * Bagi isi sampah (hanya item paling atas: item di dalam folder yang dibuang ikut foldernya).
 * expired: sudah lewat 30 hari, siap dihapus permanen.
 * undated: dibuang sebelum fitur ini ada (tanpa tanggal); diberi tanggal hari ini, jadi
 * tidak pernah langsung dihapus begitu saja.
 */
export function sortTrash(top, now = Date.now()) {
  const expired = [], undated = [];
  for (const it of top) {
    if (!it?.t) continue;
    if (!it.td) undated.push(it);
    else if (now - it.td >= TRASH_DAYS * DAY) expired.push(it);
  }
  return { expired, undated };
}
