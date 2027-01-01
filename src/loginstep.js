// Langkah login yang belum selesai (menunggu kode atau kata sandi) disimpan di perangkat. Untuk melihat kodenya orang harus
// pindah ke aplikasi Telegram; di HP yang memorinya penuh Android menutup halaman ini, dan dulu semuanya mulai lagi dari
// nomor HP terus-menerus. Kode hanya berlaku untuk sambungan yang memintanya, jadi kunci sambungan sementaranya ikut disimpan.
const KEY = 'awk_login_step';
/** Login akun pengunggah kedua di Pengaturan server (src/pindah.js). */
export const HELPER_STEP = 'awk_helper_step';
export const STEP_TTL = 15 * 60 * 1000;

const ok = (x, now) => !!x && ['code', 'password'].includes(x.step) && !!x.phone && !!x.hash && !!x.session && now - x.t >= 0 && now - x.t < STEP_TTL;

export function readStep(now = Date.now(), ls = globalThis.localStorage, key = KEY) {
  try {
    const x = JSON.parse(ls.getItem(key) || 'null');
    if (ok(x, now)) return x;
    if (x) ls.removeItem(key);
  } catch {}
  return null;
}
export function saveStep(x, now = Date.now(), ls = globalThis.localStorage, key = KEY) {
  try { ls.setItem(key, JSON.stringify({ ...x, t: x.t || now })); } catch {}
}
export function clearStep(ls = globalThis.localStorage, key = KEY) { try { ls.removeItem(key); } catch {} }
