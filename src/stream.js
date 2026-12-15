// Penghubung service worker -> Web Worker Telegram untuk streaming video/audio.
import { forwardRange } from './tg.js';

let ready = null;

export function initStream() {
  if (!('serviceWorker' in navigator)) return;
  navigator.serviceWorker.addEventListener('message', (e) => {
    if (e.data?.type !== 'awk-range') return;
    forwardRange(e.data, e.ports[0]);
  });
  ready = (async () => {
    await navigator.serviceWorker.register('/sw.js', { scope: '/' });
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller) {
      await Promise.race([
        new Promise((r) => navigator.serviceWorker.addEventListener('controllerchange', r, { once: true })),
        new Promise((r) => setTimeout(r, 4000)),
      ]);
    }
    return !!navigator.serviceWorker.controller;
  })().catch(() => false);
}

/** URL untuk <video>/<audio>. null kalau streaming tidak tersedia. */
export async function streamUrl(item) {
  if (!ready || !(await ready)) return null;
  const q = new URLSearchParams({ s: String(item.s), m: item.m || 'application/octet-stream' });
  return `/__stream/${encodeURIComponent(item.id)}/${encodeURIComponent(item.n)}?${q}`;
}

/** URL unduhan utuh lewat service worker (file langsung mengalir ke folder Unduhan). null kalau tidak tersedia. */
export async function downloadUrl(item) {
  if (!ready || !(await ready)) return null;
  const q = new URLSearchParams({ s: String(item.s), dl: '1' });
  return `/__stream/${encodeURIComponent(item.id)}/${encodeURIComponent(item.n)}?${q}`;
}
