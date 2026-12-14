// Service worker Awanku Drive: menyajikan video/audio dari Telegram dengan dukungan Range (bisa loncat/seek).
const MAX = 1024 * 1024; // maks 1 MB per respons; browser otomatis minta lanjutannya

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (url.origin !== self.location.origin || !url.pathname.startsWith('/__stream/')) return;
  e.respondWith(serve(e, url));
});

async function pickClient(e) {
  if (e.clientId) { const c = await self.clients.get(e.clientId); if (c) return c; }
  const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  return all.find((c) => c.focused) || all[0];
}

async function serve(e, url) {
  const id = decodeURIComponent(url.pathname.split('/')[2] || '');
  const size = Number(url.searchParams.get('s') || 0);
  const type = url.searchParams.get('m') || 'application/octet-stream';
  let start = 0;
  let end = size - 1;
  const m = /bytes=(\d*)-(\d*)/.exec(e.request.headers.get('range') || '');
  if (m) {
    if (m[1] === '' && m[2] !== '') { start = Math.max(0, size - Number(m[2])); }
    else { start = Number(m[1] || 0); if (m[2] !== '') end = Number(m[2]); }
  }
  if (start >= size) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
  end = Math.min(end, size - 1, start + MAX - 1);
  const client = await pickClient(e);
  if (!client) return new Response('Aplikasi tidak aktif', { status: 503 });
  try {
    const buf = await new Promise((res, rej) => {
      const ch = new MessageChannel();
      const t = setTimeout(() => rej(new Error('timeout')), 90000);
      ch.port1.onmessage = (ev) => { clearTimeout(t); ev.data.ok ? res(ev.data.buf) : rej(new Error(ev.data.err)); };
      client.postMessage({ type: 'awk-range', id, start, end }, [ch.port2]);
    });
    const last = start + buf.byteLength - 1;
    return new Response(buf, {
      status: 206,
      headers: {
        'Content-Type': type,
        'Content-Range': `bytes ${start}-${last}/${size}`,
        'Content-Length': String(buf.byteLength),
        'Accept-Ranges': 'bytes',
        'Cache-Control': 'no-store',
      },
    });
  } catch (err) {
    return new Response(String(err?.message || err), { status: 502 });
  }
}
