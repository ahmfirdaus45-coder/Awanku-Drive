// Service worker Awanku Drive:
// - menyajikan video/audio dari Telegram dengan dukungan Range (bisa loncat/seek)
// - mengunduh file besar langsung ke folder Unduhan tanpa menampungnya di memori
// - menyimpan tampilan aplikasi supaya tetap bisa dibuka saat sinyal jelek
const MAX = 1024 * 1024; // maks 1 MB per respons; browser otomatis minta lanjutannya
const SHELL = 'awk-shell-v1';
const SHELL_MAX = 40;

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith('awk-shell-') && k !== SHELL) await caches.delete(k);
  await self.clients.claim();
})()));

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (url.origin !== self.location.origin || e.request.method !== 'GET') return;
  if (url.pathname.startsWith('/__stream/')) {
    e.respondWith(url.searchParams.get('dl') === '1' ? serveDownload(e, url) : serve(e, url));
    return;
  }
  // Link bagikan, situs (/w/) dan API dilayani server langsung (jangan disimpan sebagai tampilan aplikasi).
  if (url.pathname.startsWith('/s/') || url.pathname.startsWith('/w/') || url.pathname.startsWith('/api/')) return;
  if (e.request.mode === 'navigate') e.respondWith(page(e.request));
  else if (url.pathname.startsWith('/assets/')) e.respondWith(asset(e.request));
});

// Halaman: ambil yang terbaru dari internet, kalau gagal pakai salinan terakhir.
async function page(req) {
  const c = await caches.open(SHELL);
  try {
    const r = await fetch(req);
    // Hanya halaman aplikasi (HTML) yang disimpan sebagai salinan; membuka gambar/ikon langsung jangan menimpanya
    if (r.ok && /text\/html/i.test(r.headers.get('content-type') || '')) c.put('/', r.clone()).catch(() => {});
    return r;
  } catch (err) {
    const hit = (await c.match('/')) || (await c.match(req));
    if (hit) return hit;
    throw err;
  }
}
// File aset punya nama unik per versi, jadi aman diambil dari salinan.
async function asset(req) {
  const c = await caches.open(SHELL);
  const hit = await c.match(req);
  if (hit) return hit;
  const r = await fetch(req);
  if (r.ok) {
    await c.put(req, r.clone()).catch(() => {});
    const keys = (await c.keys()).filter((k) => new URL(k.url).pathname !== '/');
    for (const k of keys.slice(0, Math.max(0, keys.length - SHELL_MAX))) await c.delete(k);
  }
  return r;
}

async function pickClient(e) {
  if (e.clientId) { const c = await self.clients.get(e.clientId); if (c) return c; }
  const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  return all.find((c) => c.focused) || all[0];
}

function readRange(client, id, start, end) {
  return new Promise((res, rej) => {
    const ch = new MessageChannel();
    const t = setTimeout(() => rej(new Error('timeout')), 90000);
    ch.port1.onmessage = (ev) => { clearTimeout(t); ev.data.ok ? res(ev.data.buf) : rej(new Error(ev.data.err)); };
    client.postMessage({ type: 'awk-range', id, start, end }, [ch.port2]);
  });
}

async function serve(e, url) {
  // Alamat ini hanya untuk <video>/<audio> di dalam aplikasi. Dibuka sebagai halaman (mis. dari link) tidak dilayani:
  // file HTML/SVG di Drive tidak boleh jalan di alamat aplikasi yang menyimpan sesi Telegram.
  if (e.request.mode === 'navigate') return new Response('Tidak tersedia', { status: 403 });
  const id = decodeURIComponent(url.pathname.split('/')[2] || '');
  const size = Number(url.searchParams.get('s') || 0);
  const asked = url.searchParams.get('m') || '';
  const type = /^(video|audio)\/[\w.+-]+$|^image\/(png|jpe?g|gif|webp|avif|bmp|heic|heif)$/i.test(asked) ? asked : 'application/octet-stream';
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
    const buf = await readRange(client, id, start, end);
    const last = start + buf.byteLength - 1;
    return new Response(buf, {
      status: 206,
      headers: {
        'Content-Type': type,
        'Content-Range': `bytes ${start}-${last}/${size}`,
        'Content-Length': String(buf.byteLength),
        'Accept-Ranges': 'bytes',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': 'sandbox',
      },
    });
  } catch (err) {
    return new Response(String(err?.message || err), { status: 502 });
  }
}

// Unduhan utuh: isi file dialirkan sedikit demi sedikit ke pengelola unduhan browser.
async function serveDownload(e, url) {
  const id = decodeURIComponent(url.pathname.split('/')[2] || '');
  const name = decodeURIComponent(url.pathname.split('/').slice(3).join('/') || 'file');
  const size = Number(url.searchParams.get('s') || 0);
  const client = await pickClient(e);
  if (!client) return new Response('Aplikasi tidak aktif', { status: 503 });
  const CH = 2 * MAX;
  let pos = 0;
  const body = new ReadableStream({
    async pull(ctl) {
      if (pos >= size) return ctl.close();
      const end = Math.min(size, pos + CH) - 1;
      let lastErr;
      for (let t = 0; t < 4; t++) {
        try {
          const buf = await readRange(client, id, pos, end);
          if (!buf.byteLength) throw new Error('kosong');
          pos += buf.byteLength;
          ctl.enqueue(new Uint8Array(buf));
          return;
        } catch (err) { lastErr = err; await new Promise((r) => setTimeout(r, 1500 * (t + 1))); }
      }
      ctl.error(lastErr);
    },
  }, { highWaterMark: 2 });
  const ascii = name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  return new Response(body, {
    status: 200,
    headers: {
      'Content-Type': 'application/octet-stream',
      'Content-Length': String(size),
      'Content-Disposition': `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`,
      'Cache-Control': 'no-store',
    },
  });
}
