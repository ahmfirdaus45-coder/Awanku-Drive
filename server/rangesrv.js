// Server HTTP kecil di dalam runner (127.0.0.1 saja) yang menyajikan file Drive per rentang byte, supaya ffmpeg
// bisa membaca bagian mana pun dari video tanpa mengunduh seluruhnya. Dipakai untuk membuat gambar kecil video
// yang info pentingnya ada di akhir file (banyak MP4) atau yang pembukanya layar hitam.
import http from 'node:http';

/** read(offset, panjang) -> Promise<Uint8Array>. Hasil { url, close }. */
export async function serveRange(read, size, { step = 512 * 1024 } = {}) {
  const srv = http.createServer(async (req, res) => {
    const m = /bytes=(\d+)-(\d*)/.exec(req.headers.range || '');
    const start = m ? Number(m[1]) : 0;
    const end = m && m[2] ? Math.min(size - 1, Number(m[2])) : size - 1;
    if (start >= size) { res.writeHead(416, { 'Content-Range': `bytes */${size}` }); return res.end(); }
    res.writeHead(m ? 206 : 200, {
      'Accept-Ranges': 'bytes',
      'Content-Length': end - start + 1,
      ...(m ? { 'Content-Range': `bytes ${start}-${end}/${size}` } : {}),
    });
    if (req.method === 'HEAD') return res.end();
    let gone = false, wake = () => {};
    res.on('close', () => { gone = true; wake(); });
    res.on('drain', () => wake());
    try {
      for (let p = start; p <= end && !gone;) {
        const b = await read(p, Math.min(step - (p % step), end - p + 1));
        if (!b.length) throw new Error('kosong');
        p += b.length;
        // ffmpeg memutus sambungan begitu datanya cukup: jangan terus mengunduh sisanya
        if (!gone && !res.write(b)) await new Promise((r) => { wake = r; });
      }
      res.end();
    } catch { res.destroy(); }
  });
  await new Promise((r, j) => { srv.once('error', j); srv.listen(0, '127.0.0.1', r); });
  return {
    url: `http://127.0.0.1:${srv.address().port}/video`,
    close: () => new Promise((r) => { srv.close(() => r()); srv.closeAllConnections(); }),
  };
}

/** Titik waktu (detik) yang dicoba untuk gambar kecil: pembuka sering hitam, jadi makin ke tengah. */
export function thumbTimes(dur) {
  if (!(dur > 0)) return [1, 0];
  const L = [Math.min(dur * 0.2, 20), Math.min(dur * 0.3, 90), dur * 0.15, dur * 0.4].map((t) => Math.max(0, Math.round(t * 10) / 10));
  return [...new Set(L)];
}
