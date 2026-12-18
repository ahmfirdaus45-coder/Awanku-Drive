// Jadwal pemindahan yang tertunda karena batas unduhan (dipakai server/transfer.js, diuji di test/).
const MIN = 60 * 1000;
const SLOT_EVERY = 6 * 60 * MIN; // jadwal berkala di transfer.yml: menit ke-23 tiap 6 jam (UTC)
const SLOT_AT = 23 * MIN;
export const EARLY = 15 * MIN; // jadwal boleh mencoba sedikit lebih awal dari waktu tunggu

/** Jadwal berkala pertama pada atau sesudah waktu t (ms). */
export function slotAfter(t) {
  return Math.ceil((t - SLOT_AT) / SLOT_EVERY) * SLOT_EVERY + SLOT_AT;
}
/**
 * Waktu file yang kena batas unduhan benar-benar dicoba lagi: jadwal berkala pertama setelah jeda tunggu,
 * ditambah perkiraan antre GitHub (~10 menit). Sebelumnya aplikasi menampilkan akhir jeda tunggu saja,
 * padahal server baru jalan di jadwal berikutnya (bisa 2-6 jam kemudian).
 */
export function retryShown(raw) {
  return slotAfter(raw - EARLY) + 10 * MIN;
}
/** Catatan yang masih harus menunggu (batas unduhan belum lewat). */
export function stillWaiting(j, now = Date.now()) {
  const due = j.rr ?? j.ra;
  return !!due && due - EARLY > now;
}
