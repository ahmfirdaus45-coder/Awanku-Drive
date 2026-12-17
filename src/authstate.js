// Aturan kapan login dianggap benar-benar berakhir. Dipakai worker dan layar awal, dan dites.
//
// Hanya jawaban Telegram yang menyatakan kunci/sesi tidak berlaku lagi yang boleh menghapus login.
// Error jaringan, timeout, server sibuk (FLOOD_WAIT), atau error biasa lain TIDAK menghapus login.
const LOST = /^(AUTH_KEY_UNREGISTERED|AUTH_KEY_INVALID|AUTH_KEY_DUPLICATED|SESSION_REVOKED|SESSION_EXPIRED|USER_DEACTIVATED|USER_DEACTIVATED_BAN)$/;

/** true kalau error ini dari Telegram dan artinya sesi sudah dicabut/tidak berlaku. */
export function isAuthLost(e) {
  const m = typeof e === 'string' ? e : (e?.errorMessage || '');
  return LOST.test(m);
}

/**
 * Hasil pengecekan sesi saat aplikasi dibuka.
 *  - 'none'    : belum pernah login di perangkat ini
 *  - 'ok'      : sesi berlaku
 *  - 'lost'    : Telegram bilang sesi sudah dicabut (satu-satunya kasus layar masuk muncul lagi)
 *  - 'offline' : belum bisa dicek (jaringan/timeout/lainnya) -> tetap dianggap masuk
 */
export function authResult(hasSession, err) {
  if (!hasSession) return 'none';
  if (!err) return 'ok';
  return isAuthLost(err) ? 'lost' : 'offline';
}

/** Perlu layar masuk? Hanya kalau belum login atau sesi benar-benar dicabut. */
export const needLogin = (r) => r === 'none' || r === 'lost';

/** Gabungkan salinan localStorage dan salinan aman di perangkat (APK). Yang terisi dipakai. */
export function pickSaved(ls, vault) {
  const ok = (v) => typeof v === 'string' && v.length > 0;
  return ok(ls) ? ls : ok(vault) ? vault : null;
}
