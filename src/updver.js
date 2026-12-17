// Logika murni fitur pembaruan (tanpa DOM / Android), supaya bisa dites.

export const AUTO_GAP = 6 * 3600e3; // cek otomatis paling sering tiap 6 jam (selain saat app dibuka)
export const SNOOZE = 24 * 3600e3; // "Nanti": versi yang sama tidak ditawarkan lagi selama 24 jam

/** Ada versi baru kalau nomor build di server lebih besar dari yang terpasang. */
export function isNewer(remote, installedCode) {
  return !!remote && Number.isFinite(+remote.code) && +remote.code > (+installedCode || 0);
}

/**
 * Perlu tampilkan tawaran update?
 * manual = pengguna menekan "Periksa pembaruan" (selalu tampil kalau ada versi baru).
 * skip = { code, until } dari tombol "Nanti".
 */
export function shouldOffer(remote, installedCode, { manual = false, skip = null, now = Date.now() } = {}) {
  if (!isNewer(remote, installedCode)) return false;
  if (manual) return true;
  return !(skip && +skip.code === +remote.code && now < +skip.until);
}

/** Cek otomatis berikutnya boleh jalan? (saat app kembali dibuka dari latar) */
export const dueAuto = (last, now = Date.now(), gap = AUTO_GAP) => !last || now - last >= gap;

/** Teks progres unduhan: "2,1 MB dari 5,4 MB · 39%". */
export function progressText(done, total) {
  const mb = (b) => (b / 1048576).toLocaleString('id-ID', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + ' MB';
  if (!total) return done ? `${mb(done)} diunduh` : 'Memulai unduhan…';
  const p = Math.min(100, Math.floor((done / total) * 100));
  return `${mb(done)} dari ${mb(total)} · ${p}%`;
}
