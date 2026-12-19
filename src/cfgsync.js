// Sinkron pengaturan app <-> catatan #awkcfg di channel Drive (lihat cfg.js).
import { remote } from './tg.js';
import { planSync } from './cfg.js';
import { PREF_KEY } from './prefs.js';

const LS = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch {} },
};
const json = (k) => { try { return JSON.parse(LS.get(k) || 'null'); } catch { return null; } };
const local = () => ({ tkey: LS.get('awk_tkey') || null, set: json(PREF_KEY), pref: json('awk_pref') });

let saved = null; // isi catatan di Drive terakhir dibaca/ditulis
let ready = null;

/**
 * Sekali setelah Drive terbuka: pulihkan yang kosong di HP dari Drive, simpan yang baru ke Drive.
 * onRestore(keys) dipanggil kalau ada yang dipulihkan (mis. untuk menerapkan tema lagi).
 */
export function syncCfg({ onRestore } = {}) {
  ready ||= (async () => {
    try {
      saved = await remote('getConfig');
      const { restore, push } = planSync(local(), saved);
      if (restore.tkey) LS.set('awk_tkey', restore.tkey);
      if (restore.set) LS.set(PREF_KEY, JSON.stringify(restore.set));
      if (restore.pref) LS.set('awk_pref', JSON.stringify(restore.pref));
      const keys = Object.keys(restore);
      if (keys.length) onRestore?.(keys);
      if (push) { await remote('saveConfig', push); saved = push; }
    } catch (e) {
      ready = null; // coba lagi lain kali
      console.warn('Sinkron pengaturan gagal', e);
    }
  })();
  return ready;
}

/** Kunci pemindahan yang tersimpan di Drive (bisa beda dengan di HP), atau ''. */
export const savedKey = () => saved?.tkey || '';

/** Simpan sebagian pengaturan ke Drive sekarang. */
export async function saveCfg(patch) {
  const next = { ...(saved || {}), ...local(), ...patch };
  // Kunci pemindahan hanya ditimpa kalau diminta langsung (sudah terbukti cocok dengan server).
  // Ganti tema/urutan di HP yang kuncinya lama dulu ikut menimpa kunci yang benar di Drive.
  if (!('tkey' in patch) && saved?.tkey) next.tkey = saved.tkey;
  delete next.k; delete next.v; delete next.t; delete next.msgId;
  await remote('saveConfig', next);
  saved = next;
}

let tm = 0;
/** Pengaturan di HP berubah: simpan ke Drive beberapa detik lagi (digabung kalau berubah beruntun). */
export function cfgChanged() {
  clearTimeout(tm);
  tm = setTimeout(() => { if (ready) ready.then(() => saveCfg({}).catch(() => {})); }, 4000);
}
