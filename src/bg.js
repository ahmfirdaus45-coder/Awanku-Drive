// Notifikasi + layanan latar depan Android selama ada upload/unduhan berjalan.
import { Capacitor, registerPlugin } from '@capacitor/core';
import { serial } from './serial.js';

const BG = Capacitor.isNativePlatform() ? registerPlugin('Background') : null;
let running = false;
let asked = false;
let last = '';
let restartAt = 0;

async function apply({ active, title = 'Awanku Drive', text = '', progress = -1 }) {
  if (active && !running) {
    // Layanan latar dulu (jalan walau izin notifikasi ditolak), baru minta izin notifikasi,
    // supaya upload tidak menunggu jawaban dialog izin.
    await BG.start({ title, text, progress });
    running = true;
    last = `${title}|${text}|${progress}`;
    if (!asked) { asked = true; await BG.requestNotifications().catch(() => {}); }
    await askBatteryOnce();
    checkSoon();
  } else if (active) {
    const key = `${title}|${text}|${progress}`;
    if (key !== last) {
      last = key;
      const r = await BG.update({ title, text, progress });
      // Layanan latar dihentikan Android (mis. batas waktu 6 jam): mulai lagi, paling sering tiap 30 detik
      if (r?.fg === false && Date.now() - restartAt > 30000) {
        restartAt = Date.now();
        await BG.start({ title, text, progress });
      }
    }
  } else if (running) {
    running = false;
    last = '';
    await BG.stop();
  }
}

// Sekali saja: minta Android tidak membatasi baterai, supaya upload tidak dimatikan di latar.
const BATT = 'awk_batt_asked';
async function askBatteryOnce() {
  try {
    if (localStorage.getItem(BATT) || document.visibilityState !== 'visible') return;
    localStorage.setItem(BATT, '1');
    await BG.askBattery();
  } catch { /* tidak didukung */ }
}

// Kalau layanan latar gagal jalan, beri tahu sekali: upload bisa terjeda saat aplikasi ditinggal.
let warned = false;
let onWarn = null;
export function onBgWarn(fn) { onWarn = fn; }
function checkSoon() {
  if (warned) return;
  setTimeout(async () => {
    if (!running || warned) return;
    try {
      const s = await BG.status();
      if (s && s.fg === false) { warned = true; onWarn?.(); }
    } catch { /* tidak didukung */ }
  }, 2500);
}

// Panggilan dijalankan berurutan dan hanya keadaan terakhir yang dipakai, supaya "mulai" yang
// terlambat tidak mendarat setelah "berhenti" (notifikasi macet di persen terakhir).
const push = serial(apply, (e) => console.warn('background', e));

export function bgSet(active, opts = {}) {
  if (!BG) return;
  push({ active, ...opts });
}

/** Jumlah halaman lama yang masih bekerja di latar (Android). -1 kalau tidak diketahui. */
export async function bgKept() {
  if (!BG) return -1;
  try { return (await BG.kept()).count ?? -1; } catch { return -1; }
}

// ---------- untuk halaman Pengaturan ----------
export const bgSupported = !!BG;

/** { battery: baterai tidak dibatasi, notif: notifikasi diizinkan } atau null di web. */
export async function bgStatus() {
  if (!BG) return null;
  try { const s = await BG.status(); return { battery: !!s?.battery, notif: s?.notif !== false }; } catch { return null; }
}

/** Minta izin baterai lagi (dialog Android). Kalau dialog tidak bisa muncul, buka info aplikasi. */
export async function askBattery() {
  if (!BG) return;
  try { localStorage.setItem('awk_batt_asked', '1'); } catch {}
  const r = await BG.askBattery().catch(() => null);
  if (!r?.asked) await openAndroidSettings('app');
}

/** Izin notifikasi: minta lewat dialog dulu; kalau sudah pernah ditolak, buka pengaturan notifikasi. */
export async function askNotif() {
  if (!BG) return;
  let perm = null;
  try { perm = (await BG.checkPermissions())?.notifications; } catch {}
  if (perm === 'prompt' || perm === 'prompt-with-rationale') {
    await BG.requestNotifications().catch(() => {});
    const s = await bgStatus();
    if (s?.notif) return;
  }
  await openAndroidSettings('notif');
}

export async function openAndroidSettings(what) {
  if (!BG) return;
  try { await BG.openSettings({ what }); } catch {}
}
