// Notifikasi + layanan latar depan Android selama ada upload/unduhan berjalan.
import { Capacitor, registerPlugin } from '@capacitor/core';

const BG = Capacitor.isNativePlatform() ? registerPlugin('Background') : null;
let running = false;
let asked = false;
let last = '';

export async function bgSet(active, { title = 'Awanku Drive', text = '', progress = -1 } = {}) {
  if (!BG) return;
  try {
    if (active && !running) {
      if (!asked) { asked = true; await BG.requestNotifications().catch(() => {}); }
      await BG.start({ title, text, progress });
      running = true;
      last = '';
    } else if (active) {
      const key = `${title}|${text}|${progress}`;
      if (key !== last) { last = key; await BG.update({ title, text, progress }); }
    } else if (running) {
      running = false;
      await BG.stop();
    }
  } catch (e) {
    console.warn('background', e);
  }
}
