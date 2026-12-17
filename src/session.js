// Penyimpanan login yang awet.
// Web: localStorage (+ minta browser menyimpan data secara permanen).
// APK: localStorage DAN salinan terenkripsi di penyimpanan aplikasi Android (plugin SessionVault,
// kunci di Android Keystore). Kalau data WebView hilang (misal WebView sistem diperbarui), login dipulihkan
// dari salinan itu. Login hanya dihapus lewat forget(): saat pengguna Keluar atau Telegram mencabut sesi.
import { Capacitor, registerPlugin } from '@capacitor/core';
import { pickSaved } from './authstate.js';

const native = Capacitor.isNativePlatform();
const Vault = native ? registerPlugin('SessionVault') : null;
export const KEYS = ['awk_session', 'awk_channel'];

const LS = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch {} },
  del: (k) => { try { localStorage.removeItem(k); } catch {} },
};

const vget = async (k) => {
  if (!Vault) return null;
  try { return (await Vault.get({ key: k }))?.value ?? null; } catch { return null; }
};
const vset = (k, v) => Vault?.set({ key: k, value: v }).catch(() => {});

/** Dipanggil sekali sebelum tersambung: samakan kedua salinan. */
export async function restore() {
  for (const k of KEYS) {
    const ls = LS.get(k);
    const v = await vget(k);
    const val = pickSaved(ls, v);
    if (!val) continue;
    if (val !== ls) LS.set(k, val);
    if (Vault && val !== v) await vset(k, val);
  }
  if (LS.get('awk_session')) keepStorage();
}

export const get = (k) => LS.get(k);

export function save(k, v) {
  if (!v) return;
  LS.set(k, v);
  vset(k, v);
  if (k === 'awk_session') keepStorage();
}

export async function forget() {
  KEYS.forEach(LS.del);
  if (Vault) { try { await Vault.clear(); } catch {} }
}

// Browser boleh membuang localStorage kalau ruang penuh; minta supaya data situs ini permanen.
let asked = false;
function keepStorage() {
  if (asked) return;
  asked = true;
  try { navigator.storage?.persist?.().catch(() => {}); } catch {}
}
