// Pengaturan app yang ikut tersimpan di channel Drive Telegram sendiri (catatan #awkcfg), supaya
// setelah app dipasang ulang cukup login Telegram lagi: kunci pemindahan & pengaturan kembali sendiri.
// Login Telegram, kunci app (PIN) dan pengaturan galeri TIDAK ikut (khusus perangkat / rahasia).
export const CFG_TAG = '#awkcfg';
export const CFG_KEYS = ['tkey', 'set', 'pref'];

export function parseCfg(text) {
  const k = (text || '').lastIndexOf(CFG_TAG + ' ');
  if (k < 0) return null;
  try {
    const j = JSON.parse(text.slice(k + CFG_TAG.length + 1));
    return j && typeof j === 'object' && j.k === 'c' ? j : null;
  } catch {
    return null;
  }
}

export function cfgText(c) {
  const data = { k: 'c', v: 1 };
  for (const key of CFG_KEYS) if (c?.[key] != null) data[key] = c[key];
  data.t = Date.now();
  return `⚙️ Pengaturan Awanku Drive\nDipakai untuk memulihkan pengaturan saat app dipasang ulang. Jangan dihapus.\n\n${CFG_TAG} ${JSON.stringify(data)}`;
}

const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * Bandingkan pengaturan di HP (`local`) dengan yang tersimpan di Drive (`saved`).
 * Hasil: { restore: {...yang dipulihkan ke HP}, push: {...isi baru untuk Drive} | null }
 * - Di HP kosong (app baru dipasang): ambil dari Drive.
 * - Di Drive kosong: simpan dari HP.
 * - Keduanya ada tapi beda: kunci pemindahan dibiarkan (diputuskan oleh pengecekan ke server), sisanya ikut HP.
 */
export function planSync(local = {}, saved = null) {
  const restore = {};
  const next = { ...(saved || {}) };
  let changed = !saved;
  for (const key of CFG_KEYS) {
    const l = local[key], s = saved?.[key];
    if (l == null && s != null) restore[key] = s;
    else if (l != null && s == null) { next[key] = l; changed = true; }
    else if (l != null && s != null && !same(l, s) && key !== 'tkey') { next[key] = l; changed = true; }
  }
  delete next.k; delete next.v; delete next.t;
  return { restore, push: changed ? next : null };
}
