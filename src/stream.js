// Penghubung halaman <-> service worker untuk streaming.
import { readRange } from './tg.js';

let ready = null;

export function initStream(getItem) {
  if (!('serviceWorker' in navigator)) return;
  navigator.serviceWorker.addEventListener('message', async (e) => {
    if (e.data?.type !== 'awk-range') return;
    const port = e.ports[0];
    try {
      const it = getItem(e.data.id);
      if (!it) throw new Error('File tidak ditemukan');
      const u8 = await readRange(it, e.data.start, e.data.end);
      const ab = u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength);
      port.postMessage({ ok: true, buf: ab }, [ab]);
    } catch (err) {
      port.postMessage({ ok: false, err: String(err?.message || err) });
    }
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

/** URL yang bisa dipasang di <video>/<audio>/<img>/<iframe>. null kalau streaming tidak tersedia. */
export async function streamUrl(item) {
  if (!ready || !(await ready)) return null;
  const q = new URLSearchParams({ s: String(item.s), m: item.m || 'application/octet-stream' });
  return `/__stream/${encodeURIComponent(item.id)}/${encodeURIComponent(item.n)}?${q}`;
}
