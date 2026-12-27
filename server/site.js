// Situs & halaman folder (ala Cloudflare Pages): satu folder Awanku dipublikasikan di
// awanku-drive.vercel.app/w/<token>/...
//
// - File disalin (tanpa unggah ulang) ke channel privat tempat bot bagikan jadi admin.
// - Daftar isi ("manifest") disimpan sebagai dokumen JSON di channel yang sama:
//     { v: 1, n: 'Nama', md: 'site' | 'list', at: <waktu>, f: { 'path/file.ext': [file_id_bot, ukuran] } }
//   Saat diperbarui, pesan manifest disunting (bukan dibuat baru), jadi alamat situs tetap sama.
// - Token alamat = payload.tanda_tangan, ditandatangani AWK_TRANSFER_KEY (beda awalan dengan link file).
// Bagian di sini tanpa kripto dan tanpa jaringan, supaya bisa dipakai aplikasi dan Vercel, dan dites.

export const SITE_SIG = (payload) => `awk-site:${payload}`;
export const SITE_MAX_FILE = 20 * 1024 * 1024; // batas unduh Bot API
export const SITE_MAX_FILES = 2000;

const b64u = (bytes) => {
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const unb64u = (t) => {
  const s = atob(t.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((t.length + 3) % 4));
  const u = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
  return u;
};

/** { c: '-100…', m: id pesan manifest } -> payload */
export function encodeSite({ c, m, x, p }) {
  const o = { c: String(c), m: Number(m) };
  if (x) o.x = Math.floor(Number(x));
  if (p) o.p = String(p); // tag sandi (pwlink.js)
  return b64u(new TextEncoder().encode(JSON.stringify(o)));
}
export function decodeSite(p) {
  try {
    if (!/^[\w-]{10,200}$/.test(p)) return null;
    const o = JSON.parse(new TextDecoder().decode(unb64u(p)));
    if (!/^-100\d{5,20}$/.test(String(o.c)) || !Number.isInteger(o.m) || o.m <= 0) return null;
    const r = { c: String(o.c), m: o.m };
    if (Number.isFinite(o.x) && o.x > 0) r.x = o.x;
    if (typeof o.p === 'string' && /^[\w-]{16}$/.test(o.p)) r.p = o.p;
    return r;
  } catch {
    return null;
  }
}

/** Jalur aman relatif: tanpa '..', tanpa awalan '/', pemisah '/'. null kalau tidak aman. */
export function cleanPath(p) {
  const parts = String(p || '').replace(/\\/g, '/').split('/').filter((x) => x && x !== '.');
  if (parts.some((x) => x === '..')) return null;
  return parts.join('/');
}

/** Periksa & rapikan manifest dari channel. */
export function parseManifest(text) {
  let o;
  try { o = typeof text === 'string' ? JSON.parse(text) : text; } catch { return null; }
  if (!o || o.v !== 1 || typeof o.f !== 'object' || !o.f) return null;
  const f = {};
  for (const [k, v] of Object.entries(o.f)) {
    const p = cleanPath(k);
    if (!p || !Array.isArray(v) || typeof v[0] !== 'string' || !v[0]) continue;
    f[p] = [v[0], Math.max(0, Number(v[1]) || 0)];
  }
  return { v: 1, n: String(o.n || 'Situs').slice(0, 120), md: o.md === 'list' ? 'list' : 'site', at: Number(o.at) || 0, f };
}

const TYPES = {
  html: 'text/html; charset=utf-8', htm: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8',
  js: 'text/javascript; charset=utf-8', mjs: 'text/javascript; charset=utf-8', json: 'application/json; charset=utf-8',
  txt: 'text/plain; charset=utf-8', md: 'text/plain; charset=utf-8', xml: 'application/xml; charset=utf-8',
  svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp',
  avif: 'image/avif', ico: 'image/x-icon', bmp: 'image/bmp', woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf',
  otf: 'font/otf', mp4: 'video/mp4', webm: 'video/webm', mp3: 'audio/mpeg', ogg: 'audio/ogg', wav: 'audio/wav',
  m4a: 'audio/mp4', pdf: 'application/pdf', wasm: 'application/wasm', webmanifest: 'application/manifest+json',
  map: 'application/json; charset=utf-8', csv: 'text/csv; charset=utf-8', zip: 'application/zip',
};
export function typeOf(path) {
  const m = /\.([a-z0-9]+)$/i.exec(path || '');
  return (m && TYPES[m[1].toLowerCase()]) || 'application/octet-stream';
}
export const isHtml = (path) => /\.html?$/i.test(path || '');

/**
 * Cari file untuk jalur yang diminta.
 * Hasil: { file: path } | { redirect: path+'/' } | { list: dir } | { missing: true, page?: '404.html' }
 */
export function resolve(man, reqPath) {
  const p = cleanPath(reqPath);
  if (p == null) return { missing: true };
  const has = (x) => Object.prototype.hasOwnProperty.call(man.f, x);
  const dirIndex = (d) => {
    for (const n of ['index.html', 'index.htm']) { const x = d ? `${d}/${n}` : n; if (has(x)) return x; }
    return null;
  };
  const isDir = (d) => !d || Object.keys(man.f).some((k) => k.startsWith(d + '/'));
  if (man.md === 'site') {
    if (p && has(p)) return { file: p };
    if (isDir(p)) { const i = dirIndex(p); if (i) return { file: i, index: true }; }
    // Alamat rapi tanpa .html (seperti Cloudflare Pages): /tentang -> tentang.html
    if (p && has(p + '.html')) return { file: p + '.html' };
    return { missing: true, page: has('404.html') ? '404.html' : null };
  }
  if (p && has(p)) return { file: p };
  if (isDir(p)) return { list: p };
  return { missing: true };
}

/** Isi satu folder untuk halaman daftar: { dirs: [nama], files: [{ name, path, size }] } urut nama. */
export function listDir(man, dir) {
  const pre = dir ? dir + '/' : '';
  const dirs = new Set();
  const files = [];
  for (const [k, v] of Object.entries(man.f)) {
    if (!k.startsWith(pre)) continue;
    const rest = k.slice(pre.length);
    const i = rest.indexOf('/');
    if (i >= 0) dirs.add(rest.slice(0, i));
    else files.push({ name: rest, path: k, size: v[1] });
  }
  const by = (a, b) => a.localeCompare(b, 'id', { numeric: true });
  return { dirs: [...dirs].sort(by), files: files.sort((a, b) => by(a.name, b.name)) };
}

/** Header cache CDN Vercel: halaman cepat diperbarui, aset lebih lama, semua tetap segar di latar. */
export function cacheHeaders(path, { list = false } = {}) {
  const html = isHtml(path);
  // Mode folder: isinya file pribadi (foto, PDF, video), jadi saat publikasi dihentikan salinannya juga harus cepat
  // hilang dari CDN (paling lama ~1 menit seperti yang dijanjikan aplikasi), bukan 10 menit seperti aset situs
  const short = html || list;
  const edge = short ? 60 : 600;
  return {
    'Cache-Control': `public, max-age=${short ? 0 : 300}, must-revalidate`,
    // Salinan basi hanya sebentar: situs yang dihentikan atau habis masa berlakunya tidak tersaji lama dari CDN
    'CDN-Cache-Control': `public, s-maxage=${edge}, stale-while-revalidate=60`,
  };
}

// Halaman situs dijalankan di "sandbox" (asal unik), jadi skrip di situs tidak bisa membaca data
// aplikasi Awanku di alamat yang sama (login Telegram, pengaturan).
export const SANDBOX_CSP = 'sandbox allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox allow-modals allow-downloads allow-pointer-lock allow-presentation';

/** Sisipkan <base> untuk index folder yang dibuka tanpa garis miring di akhir. */
export function withBase(html, base) {
  if (/<base\s/i.test(html)) return html;
  const tag = `<base href="${base.replace(/"/g, '%22')}">`;
  const m = /<head(?:\s[^>]*)?>/i.exec(html); // bukan <header>
  return m ? html.slice(0, m.index + m[0].length) + tag + html.slice(m.index + m[0].length) : tag + html;
}

/** Bagian manifest baru: file yang tidak berubah memakai salinan lama (tanpa kirim ulang). */
export function planPublish(files, prev = {}) {
  // files: [{ id, path, s, e }]   prev: { [id]: { msgId, fid, s, e, path } }
  const keep = {}, send = [], drop = [];
  const seen = new Set();
  for (const f of files) {
    const o = prev[f.id];
    seen.add(f.id);
    if (o && o.msgId && o.fid && o.s === f.s && (o.e || 0) === (f.e || 0)) keep[f.id] = { ...o, path: f.path };
    else { send.push(f); if (o?.msgId) drop.push(o.msgId); }
  }
  for (const [id, o] of Object.entries(prev)) if (!seen.has(id) && o?.msgId) drop.push(o.msgId);
  return { keep, send, drop };
}

/** Satu jalur satu file: kalau ada dua file bernama sama di folder yang sama, yang terbaru dipakai. */
export function pickFiles(files) {
  const by = new Map();
  for (const f of files) {
    const p = cleanPath(f.path);
    if (!p) continue;
    const o = by.get(p);
    if (!o || (f.e || 0) > (o.e || 0)) by.set(p, { ...f, path: p });
  }
  return [...by.values()];
}
