// Halaman dan unduhan "Bagikan link" (pilihan bot).
//
//   GET /s/<payload>.<sig>         -> halaman file (nama, ukuran, tombol unduh)
//   GET /s/<payload>.<sig>/unduh   -> isi file (dialirkan dari Telegram, mendukung Range)
//   GET /s/<payload>.<sig>/lihat   -> sama, tapi ditampilkan di browser (pratinjau gambar/video)
//   GET /api/share?cek=1  (X-Awk-Key) -> { bot: 'nama_bot' | null }   dipakai layar pengaturan aplikasi
//
// File disimpan di channel privat tempat bot jadi admin. Link ditandatangani aplikasi dengan
// AWK_TRANSFER_KEY, jadi orang lain tidak bisa membuat link ke pesan lain. Token bot (AWK_SHARE_BOT_TOKEN)
// hanya ada di Vercel dan tidak pernah dikirim ke browser: unduhan dialirkan lewat fungsi ini.
// Berhenti membagikan = pesan di channel itu dihapus, link langsung mati.
import crypto from 'node:crypto';
import { Readable, pipeline } from 'node:stream';
import { decodePayload, splitToken, sigText, sigEncode, BOT_MAX, dispo, expired } from '../server/sharelink.js';
import { sameKey } from './transfer.js';
import { textLike, previewText } from '../server/pubzip.js';
import { pwGate } from '../server/pwgate.js';

const BOT = () => process.env.AWK_SHARE_BOT_TOKEN || '';
const KEY = () => process.env.AWK_TRANSFER_KEY || '';

export function signPayload(payload, key) {
  return sigEncode(crypto.createHmac('sha256', String(key)).update(sigText(payload)).digest());
}
export function checkToken(tok, key) {
  const t = splitToken(tok);
  if (!t || !key) return null;
  const want = signPayload(t.payload, key);
  const a = Buffer.from(t.sig);
  const b = Buffer.from(want);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  return decodePayload(t.payload);
}

// Telegram yang menggantung dulu membuat halaman menunggu sampai batas waktu fungsi habis. Sekarang:
// panggilan Bot API paling lama 9 detik, lalu dianggap sibuk (tanpa error_code -> isBusy).
export async function tgCall(method, body, ms = 9000) {
  try {
    const r = await fetch(`https://api.telegram.org/bot${BOT()}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body || {}),
      signal: AbortSignal.timeout(ms),
    });
    return await r.json().catch(() => ({ ok: false, description: `HTTP ${r.status}` }));
  } catch (e) {
    return { ok: false, description: `Telegram tidak menjawab (${e?.name || 'galat'})` };
  }
}
const tg = (method, body) => tgCall(method, body);

/**
 * Ambil file dari Telegram dengan batas waktu sampai kepala jawaban datang (isi file tetap boleh lama mengalir).
 * Gagal tersambung atau kelamaan: jawaban palsu 503 supaya pemanggil menampilkan "sedang sibuk".
 */
export async function fetchFile(url, opts = {}, ms = 15000) {
  const c = new AbortController();
  const t = setTimeout(() => c.abort(), ms);
  try {
    return await fetch(url, { ...opts, signal: c.signal });
  } catch {
    return { ok: false, status: 503, headers: new Headers(), body: null };
  } finally {
    clearTimeout(t);
  }
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export function fmtSize(b) {
  if (b === 0) return '0 B';
  if (!b) return '';
  const u = ['B', 'KB', 'MB', 'GB'];
  let i = 0;
  while (b >= 1024 && i < u.length - 1) { b /= 1024; i++; }
  // Bulatkan dulu baru tentukan satuannya: dulu 1.048.500 byte tampil "1024 KB" dan 10.485.000 byte "10,0 MB"
  let r = b >= 10 || i === 0 ? Math.round(b) : Math.round(b * 10) / 10;
  if (r >= 1024 && i < u.length - 1) { r = 1; i++; }
  return `${r >= 10 || i === 0 ? Math.round(r) : r.toFixed(1).replace('.', ',')} ${u[i]}`;
}

function page(title, body, head = '') {
  return `<!doctype html><html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>${esc(title)} · Awanku Drive</title>${head}
<style>
:root{color-scheme:dark;--bg:#0b1020;--card:#141b2e;--line:#232c45;--ink:#eef2ff;--mut:#97a3c2;--acc:#7c9cff}
*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;background:radial-gradient(1200px 600px at 50% -10%,#1d2a55 0,var(--bg) 60%);color:var(--ink);font:15px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;padding:24px}
.c{width:min(100%,480px);background:var(--card);border:1px solid var(--line);border-radius:24px;padding:28px;box-shadow:0 20px 60px rgba(0,0,0,.35)}
.brand{display:flex;align-items:center;gap:8px;color:var(--mut);font-size:13px;letter-spacing:.02em;margin-bottom:22px}
.brand i{width:22px;height:22px;border-radius:7px;background:linear-gradient(135deg,#7c9cff,#9b7bff);display:inline-block}
h1{font-size:19px;line-height:1.35;margin:0 0 6px;word-break:break-word}.m{color:var(--mut);margin:0 0 22px}
.pv{margin:0 0 20px;border-radius:16px;overflow:hidden;background:#0a0f1d;border:1px solid var(--line)}.pv img,.pv video{display:block;width:100%;max-height:60vh;object-fit:contain}
a.b{display:flex;align-items:center;justify-content:center;gap:8px;height:48px;border-radius:14px;background:linear-gradient(135deg,#7c9cff,#8f7bff);color:#0b1020;font-weight:700;text-decoration:none}
a.b.s{margin-top:10px;background:transparent;border:1px solid var(--line);color:var(--ink);font-weight:600}
.k{display:inline-block;padding:1px 7px;margin-right:6px;border-radius:6px;background:#1d2640;color:var(--ink);font-size:11px;font-weight:700;letter-spacing:.04em}
.f{margin-top:18px;color:var(--mut);font-size:12px;text-align:center}
.tx{margin:0 0 20px;padding:14px;background:#0a0f1d;border:1px solid var(--line);border-radius:14px;white-space:pre-wrap;word-break:break-word;font:12.5px/1.55 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;max-height:50vh;overflow:auto}
.tm{color:var(--mut);font-size:12px;margin:-12px 0 18px}
</style></head><body><main class="c"><div class="brand"><i></i>Awanku Drive</div>${body}</main></body></html>`;
}
const sendPage = (res, code, title, body, head = '') => {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex');
  return res.status(code).send(page(title, body, head));
};
/** Alamat situs ini untuk pratinjau link di WhatsApp/Telegram (og:image butuh alamat lengkap). Host aneh = tanpa gambar. */
const origin = (req) => {
  const h = String(req.headers?.['x-forwarded-host'] || req.headers?.host || '').split(',')[0].trim();
  return /^[a-z0-9.-]+(:\d{1,5})?$/i.test(h) ? `https://${h}` : '';
};
const ext = (n) => { const m = /\.([a-z0-9]{1,5})$/i.exec(String(n || '')); return m ? m[1].toUpperCase() : ''; };
const until = (x) => {
  const d = new Date(x);
  const thisYear = new Date().getFullYear() === d.getFullYear();
  return d.toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', day: 'numeric', month: 'short', ...(thisYear ? {} : { year: 'numeric' }), hour: '2-digit', minute: '2-digit' });
};
const gone = (res, text) => sendPage(res, 404, 'Link tidak berlaku', `<h1>Link tidak berlaku</h1><p class="m">${esc(text || 'File ini sudah tidak dibagikan lagi, atau linknya salah.')}</p>`);
/** Telegram sedang sibuk atau tidak terjangkau: jangan bilang link-nya mati. */
const busy = (res) => {
  res.setHeader('Retry-After', '15');
  return sendPage(res, 503, 'Sedang sibuk', '<h1>Sedang sibuk</h1><p class="m">Link ini masih berlaku, tapi Telegram sedang membatasi permintaan. Muat ulang halaman sekitar 15 detik lagi.</p>');
};

/** Jenis file yang aman ditampilkan langsung di browser (tidak bisa menjalankan skrip). */
export const safeInline = (t) => /^(image\/(png|jpe?g|gif|webp|avif|bmp)|video\/(mp4|webm|ogg|quicktime)|audio\/[\w.+-]+|application\/pdf)$/i.test(String(t || '').split(';')[0].trim());

// Video/audio diputar lewat banyak permintaan Range (tiap seek satu permintaan). Tanpa simpanan, setiap
// permintaan meneruskan + menghapus pesan dan memanggil getFile (3 panggilan Bot API), cepat kena batas laju
// Telegram dan bikin pemutaran tersendat. Lokasi file disimpan sebentar di instance yang sama. Dibuat pendek
// (3 menit) supaya "Berhenti membagikan" tetap cepat berlaku.
export const FILE_TTL = 3 * 60 * 1000;
const TEXT_MAX = 64 * 1024; // pratinjau teks di halaman /s/
const files = new Map();
export function cachedFile(key, now = Date.now()) {
  const v = files.get(key);
  if (v && v.exp > now) return v;
  if (v) files.delete(key);
  return null;
}
export function rememberFile(key, v, now = Date.now()) {
  if (files.size > 200) for (const [k, x] of files) if (x.exp <= now || files.size > 200) files.delete(k);
  files.set(key, { ...v, exp: now + FILE_TTL });
}
export const forgetFile = (key) => files.delete(key);

/** Galat Bot API yang sementara (batas laju, server Telegram bermasalah): link-nya sendiri masih berlaku. */
export const isBusy = (r) => !r?.ok && (r?.error_code === 429 || r?.error_code >= 500 || !r?.error_code || /Too Many|retry after/i.test(r?.description || ''));

// Pemutar video membuka beberapa permintaan sekaligus: semuanya menunggu satu pencarian lokasi yang sama,
// bukan masing-masing meneruskan pesan (Telegram membatasi sekitar 20 pesan/menit per channel).
const inflight = new Map();
/** Lokasi file Telegram untuk link ini: { path, mime }, { gone: teks } kalau tidak bisa, atau { busy: true }. */
function locate(info) {
  const key = `${info.c}:${info.m}`;
  const hit = cachedFile(key);
  if (hit) return Promise.resolve(hit);
  if (inflight.has(key)) return inflight.get(key);
  const p = find(info, key).finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}
async function find(info, key) {
  // Bot hanya bisa mengambil file dari pesan yang dia "lihat": teruskan pesan ke channel yang sama,
  // ambil file_id-nya, lalu hapus lagi terusannya.
  const f = await tg('forwardMessage', { chat_id: info.c, from_chat_id: info.c, message_id: info.m, disable_notification: true });
  if (!f.ok) return isBusy(f) ? { busy: true } : { gone: '' };
  const msg = f.result || {};
  await tg('deleteMessage', { chat_id: info.c, message_id: msg.message_id }).catch(() => {});
  const doc = msg.document || msg.video || msg.audio || msg.animation || msg.voice || (msg.photo || []).slice(-1)[0];
  if (!doc?.file_id) return { gone: '' };
  if ((doc.file_size || 0) > BOT_MAX) return { gone: 'File ini lebih dari 20 MB, terlalu besar untuk link bot.' };
  const g = await tg('getFile', { file_id: doc.file_id });
  if (isBusy(g)) return { busy: true };
  if (!g.ok || !g.result?.file_path) return { gone: /too big/i.test(g.description || '') ? 'File ini lebih dari 20 MB, terlalu besar untuk link bot.' : 'File tidak bisa diambil dari Telegram. Coba lagi sebentar lagi.' };
  const v = { path: g.result.file_path, mime: doc.mime_type || '' };
  rememberFile(key, v);
  return v;
}

async function stream(req, res, info, tok, inline) {
  const loc = await locate(info);
  if (loc.busy) return busy(res);
  if (loc.gone != null) return gone(res, loc.gone);
  // Hanya satu rentang yang diteruskan: jawaban multi-rentang (multipart/byteranges) akan rusak karena Content-Type ditimpa
  const range = /^bytes=\d*-\d*$/.test(req.headers.range || '') ? req.headers.range : undefined;
  const up = await fetchFile(`https://api.telegram.org/file/bot${BOT()}/${loc.path}`, { headers: range ? { Range: range } : {} });
  // Rentang di luar ukuran file (pengelola unduhan/pemutar melanjutkan file yang sudah selesai): 416 apa adanya,
  // bukan halaman "sedang sibuk", dan lokasi file tetap disimpan
  if (up.status === 416) {
    res.setHeader('Content-Range', up.headers.get('content-range') || `bytes */${info.s || 0}`);
    res.setHeader('Cache-Control', 'no-store');
    return res.status(416).end();
  }
  // Lokasi lama sudah tidak berlaku: buang dari simpanan supaya permintaan berikutnya mengambil ulang
  if (!up.ok && up.status !== 206) forgetFile(`${info.c}:${info.m}`);
  if (!up.ok && up.status !== 206) return busy(res);
  res.statusCode = up.status;
  // Hanya gambar/video/audio/PDF yang ditampilkan langsung. Jenis lain (HTML, SVG, dll.) selalu diunduh:
  // halaman ini satu alamat dengan aplikasi web, jadi skrip di dalam file tidak boleh ikut jalan.
  const type = info.t || loc.mime || '';
  const safe = safeInline(type);
  res.setHeader('Content-Type', safe ? type : 'application/octet-stream');
  res.setHeader('Content-Disposition', dispo(info.n, inline && safe));
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Robots-Tag', 'noindex');
  for (const h of ['content-length', 'content-range']) { const v = up.headers.get(h); if (v) res.setHeader(h, v); }
  if (req.method === 'HEAD' || !up.body) { up.body?.cancel().catch(() => {}); return res.end(); }
  // pipeline: tiap geser video memutus permintaan lama; unduhan dari Telegram untuk permintaan itu ikut berhenti
  pipeline(Readable.fromWeb(up.body), res, () => {});
}

export default async function handler(req, res) {
  const q = req.query || {};
  if (q.cek) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'X-Awk-Key');
    res.setHeader('Cache-Control', 'no-store');
    if (req.method === 'OPTIONS') return res.status(204).end();
    if (!KEY()) return res.status(503).json({ error: 'kunci_belum_diatur' });
    if (!sameKey(req.headers['x-awk-key'], KEY())) return res.status(401).json({ error: 'kunci_salah' });
    if (!BOT()) return res.status(200).json({ bot: null });
    const me = await tg('getMe');
    return res.status(200).json({ bot: me.ok ? me.result.username : null, botError: me.ok ? undefined : 'token_bot_salah' });
  }
  const tok = String(q.t || '');
  const info = checkToken(tok, KEY());
  if (!info) return gone(res);
  if (expired(info)) return gone(res, 'Masa berlaku link ini sudah habis. Minta link baru ke pemiliknya.');
  if (!BOT()) return gone(res, 'Link bot belum aktif di server.');
  if (info.p) {
    const back = `/s/${encodeURIComponent(tok)}${q.dl === 'unduh' || q.dl === 'lihat' ? `/${q.dl}` : ''}`;
    const ok = await pwGate(req, res, { payload: splitToken(tok).payload, tag: info.p, key: KEY(), back, path: `/s/${encodeURIComponent(tok)}`, page: (c, t, b) => sendPage(res, c, t, b) });
    if (!ok) return;
  }
  try {
    if (q.dl) return await stream(req, res, info, tok, q.dl === 'lihat');
  } catch (e) {
    if (!res.headersSent) return busy(res);
    return res.destroy();
  }
  // "Berhenti membagikan" menghapus salinan di channel bot: halaman langsung bilang link tidak berlaku (seperti
  // Google Drive/Dropbox), bukan menampilkan nama dan tombol Unduh yang ternyata gagal. Lokasi yang ditemukan
  // disimpan 3 menit, jadi pratinjau dan Unduh sesudahnya tidak meneruskan pesan lagi. Telegram sibuk: tetap tampil.
  let loc = null;
  try {
    loc = await locate(info);
    if (loc.gone != null) return gone(res, loc.gone);
  } catch {}
  // File teks (txt, md, srt, kode…): bagian awal ditampilkan sebagai teks biasa, tidak perlu diunduh dulu
  let txt = '';
  if (loc?.path && textLike(info.n)) {
    try {
      const up = await fetchFile(`https://api.telegram.org/file/bot${BOT()}/${loc.path}`, { headers: { Range: `bytes=0-${TEXT_MAX}` } }, 8000);
      if (up.ok || up.status === 206) {
        const { text, cut } = previewText(new Uint8Array(await up.arrayBuffer()), TEXT_MAX);
        txt = `<pre class="tx">${esc(text) || '<i>(kosong)</i>'}</pre>${cut ? '<p class="tm">Hanya bagian awal yang ditampilkan. Unduh untuk melihat semuanya.</p>' : ''}`;
      }
    } catch {}
  }
  const base = `/s/${encodeURIComponent(tok)}`;
  const t = info.t || '';
  const pv = /^image\//.test(t) && safeInline(t) ? `<div class="pv"><img src="${base}/lihat" alt=""></div>`
    : /^video\/(mp4|webm)/.test(t) ? `<div class="pv"><video src="${base}/lihat" controls playsinline preload="metadata"></video></div>`
      : /^audio\//.test(t) ? `<audio src="${base}/lihat" controls style="width:100%;margin:0 0 20px"></audio>` : '';
  // PDF dan video yang tidak bisa dipratinjau di sini tetap bisa dibuka di tab browser (seperti Google Drive)
  const view = !pv && !txt && safeInline(t) ? `<a class="b s" href="${base}/lihat" target="_blank" rel="noopener">Lihat di browser</a>` : '';
  const k = ext(info.n);
  const meta = [fmtSize(info.s), info.x ? `berlaku sampai ${until(info.x)} WIB` : '', info.p ? 'bersandi' : ''].filter(Boolean).join(' · ');
  // Pratinjau link saat dikirim lewat WhatsApp/Telegram: nama, ukuran, dan gambarnya (kalau foto)
  const o = origin(req);
  const og = `<meta property="og:title" content="${esc(info.n)}"><meta property="og:description" content="${esc([k, fmtSize(info.s), 'Awanku Drive'].filter(Boolean).join(' · '))}"><meta property="og:type" content="website">`
    + (o && /^image\//.test(t) && safeInline(t) ? `<meta property="og:image" content="${esc(o + base)}/lihat">` : '');
  return sendPage(res, 200, info.n, `<h1>${esc(info.n)}</h1><p class="m">${k ? `<span class="k">${esc(k)}</span>` : ''}${esc(meta)}</p>${pv}${txt}<a class="b" href="${base}/unduh">Unduh</a>${view}<p class="f">Dibagikan dari Awanku Drive</p>`, og);
}
