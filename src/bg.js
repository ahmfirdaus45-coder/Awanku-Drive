// Notifikasi + layanan latar depan Android selama ada upload/unduhan berjalan.
import { Capacitor, registerPlugin } from '@capacitor/core';
import { serial } from './serial.js';

const BG = Capacitor.isNativePlatform() ? registerPlugin('Background') : null;
let running = false;
let asked = false;
let last = '';

async function apply({ active, title = 'Awanku Drive', text = '', progress = -1 }) {
  if (active && !running) {
    if (!asked) { asked = true; await BG.requestNotifications().catch(() => {}); }
    await BG.start({ title, text, progress });
    running = true;
    last = `${title}|${text}|${progress}`;
  } else if (active) {
    const key = `${title}|${text}|${progress}`;
    if (key !== last) { last = key; await BG.update({ title, text, progress }); }
  } else if (running) {
    running = false;
    last = '';
    await BG.stop();
  }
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
