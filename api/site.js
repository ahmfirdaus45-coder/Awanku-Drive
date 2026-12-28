// Situs & halaman folder dari Awanku Drive (lihat server/site.js).
//
//   GET  /w/<token>/<jalur>            -> file situs (atau halaman daftar untuk mode folder)
//   POST /api/site?act=ids (X-Awk-Key) -> { fid: { id_pesan: file_id } }  dipakai aplikasi saat menerbitkan
//
// Disajikan lewat CDN Vercel dengan cache singkat (halaman 1 menit, aset 10 menit, diperbarui di latar),
// jadi pengunjung berikutnya di wilayah yang sama tidak menunggu Telegram.
import crypto from 'node:crypto';
import { Readable, pipeline } from 'node:stream';
import { sameKey } from './transfer.js';
import { sigEncode, expired, dispo } from '../server/sharelink.js';
import {
  SITE_SIG, decodeSite, parseManifest, resolve, listDir, typeOf, isHtml, cacheHeaders, SANDBOX_CSP, withBase, SITE_MAX_FILE,
} from '../server/site.js';
import { safeInline, fmtSize, isBusy, tgCall, fetchFile } from './share.js';
import { textLike, previewText } from '../server/pubzip.js';
import { PUB_CSS, PUB_JS, LIGHTBOX, jsonTag, zipList } from '../server/pubpage.js';
import { pwGate } from '../server/pwgate.js';

const BOT = () => process.env.AWK_SHARE_BOT_TOKEN || '';
const KEY = () => process.env.AWK_TRANSFER_KEY || '';

export function signSite(payload, key) {
  return sigEncode(crypto.createHmac('sha256', String(key)).update(SITE_SIG(payload)).digest());
}
export function checkSite(tok, key) {
  const m = /^([\w-]{10,200})\.([\w-]{20,64})$/.exec(String(tok || ''));
  if (!m || !key) return null;
  const want = Buffer.from(signSite(m[1], key));
  const got = Buffer.from(m[2]);
  if (want.length !== got.length || !crypto.timingSafeEqual(want, got)) return null;
  return decodeSite(m[1]);
}

const tg = (method, body) => tgCall(method, body);
const docOf = (msg) => msg && (msg.document || msg.video || msg.audio || msg.animation || msg.voice || (msg.photo || []).slice(-1)[0]);

// ---------- simpanan sementara di instance ----------
const MAN_TTL = 60 * 1000; // manifest dibaca ulang tiap menit supaya "Perbarui situs" cepat terlihat
const PATH_TTL = 50 * 60 * 1000; // alamat unduh Bot API berlaku minimal 1 jam
const mans = new Map();
const paths = new Map();
const trim = (m, max) => { if (m.size > max) for (const k of m.keys()) { m.delete(k); if (m.size <= max) break; } };

// Kunjungan pertama memuat HTML, CSS, JS, dan gambar bersamaan: semua menunggu satu pembacaan manifest yang sama,
// bukan masing-masing meneruskan pesan (Telegram membatasi sekitar 20 pesan/menit per channel).
const inflight = new Map();
const BUSY = Symbol('busy');
function manifest(info) {
  const key = `${info.c}:${info.m}`;
  const hit = mans.get(key);
  if (hit && hit.exp > Date.now()) return Promise.resolve(hit.man);
  if (inflight.has(key)) return inflight.get(key);
  const p = readManifest(info, key, hit).finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}
async function readManifest(info, key, hit) {
  // Bot hanya bisa membaca pesan yang dia "lihat": teruskan pesan manifest ke channel yang sama sebentar
  const f = await tg('forwardMessage', { chat_id: info.c, from_chat_id: info.c, message_id: info.m, disable_notification: true });
  if (!f.ok) {
    // Telegram sibuk: pakai salinan terakhir sampai 1 jam; pesan sudah dihapus: situs berhenti.
    // isBusy juga menghitung galat server Telegram (5xx, jawaban bukan JSON) sebagai sibuk; dulu itu dianggap
    // "tidak dipublikasikan" dan salinan manifest dibuang.
    const busy = isBusy(f);
    if (hit && busy && Date.now() - hit.exp < 3600e3) return hit.man;
    // Sibuk tanpa salinan: situs masih terbit, jangan dibilang "tidak dipublikasikan"
    if (busy) return BUSY;
    mans.delete(key);
    return null;
  }
  tg('deleteMessage', { chat_id: info.c, message_id: f.result.message_id }).catch(() => {});
  const doc = docOf(f.result);
  if (!doc?.file_id) return null;
  const g = await tg('getFile', { file_id: doc.file_id });
  // Telegram sibuk di langkah ini dulu membuat situs dibilang "sudah tidak dipublikasikan"
  if (!g.ok) return hit?.man || (isBusy(g) ? BUSY : null);
  const r = await fetchFile(`https://api.telegram.org/file/bot${BOT()}/${g.result.file_path}`);
  if (!r.ok) return hit?.man || (r.status === 429 || r.status >= 500 ? BUSY : null);
  const man = parseManifest(await r.text());
  if (!man) return null;
  trim(mans, 100);
  mans.set(key, { man, exp: Date.now() + MAN_TTL });
  return man;
}

async function filePath(fid) {
  const hit = paths.get(fid);
  if (hit && hit.exp > Date.now()) return hit.path;
  const g = await tg('getFile', { file_id: fid });
  if (!g.ok && isBusy(g)) return BUSY;
  if (!g.ok || !g.result?.file_path) return null;
  trim(paths, 2000);
  paths.set(fid, { path: g.result.file_path, exp: Date.now() + PATH_TTL });
  return g.result.file_path;
}

// ---------- halaman ----------
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// "+" juga di-encode: jalur dioper lewat ?p= (rewrite vercel.json) dan "+" di kueri dibaca sebagai spasi
const encPath = (p) => p.split('/').map((x) => encodeURIComponent(x).replace(/\+/g, '%2B')).join('/');

function shell(title, body, extra = '') {
  return `<!doctype html><html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>${esc(title)} · Awanku Drive</title>
<style>
:root{color-scheme:dark;--bg:#0a0e1a;--card:#121829;--line:#222b44;--ink:#eef2ff;--mut:#93a0c0;--acc:#7c9cff}
*{box-sizing:border-box}body{margin:0;min-height:100vh;background:radial-gradient(1100px 520px at 50% -12%,#1d2a55 0,var(--bg) 62%);color:var(--ink);font:15px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;padding:28px 16px}
.w{width:min(100%,760px);margin:0 auto}
.brand{display:flex;align-items:center;gap:9px;color:var(--mut);font-size:13px;margin-bottom:18px}
.brand i{width:22px;height:22px;border-radius:7px;background:linear-gradient(135deg,#7c9cff,#9b7bff);display:inline-block;box-shadow:0 4px 14px rgba(124,156,255,.4)}
h1{font-size:22px;margin:0 0 4px;word-break:break-word}.m{color:var(--mut);margin:0 0 18px;font-size:13px}
.crumb{display:flex;flex-wrap:wrap;gap:4px;font-size:13px;margin:0 0 14px;color:var(--mut)}.crumb a{color:var(--acc);text-decoration:none}
.list{background:var(--card);border:1px solid var(--line);border-radius:20px;overflow:hidden;box-shadow:0 18px 50px rgba(0,0,0,.35)}
.row{display:flex;align-items:center;gap:12px;padding:13px 16px;border-top:1px solid var(--line);color:var(--ink);text-decoration:none}
.row:first-child{border-top:0}.row:hover{background:rgba(124,156,255,.07)}
.ic{width:34px;height:34px;flex:none;border-radius:10px;display:grid;place-items:center;background:#1a2340;color:var(--acc);font-size:16px}
.ic.d{background:rgba(255,196,77,.14);color:#ffc44d}
.n{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.s{color:var(--mut);font-size:12px;flex:none}
.fr{display:flex;align-items:center;border-top:1px solid var(--line)}.fr:first-child{border-top:0}.fr .row{flex:1;min-width:0;border-top:0}
.dl{flex:none;margin-right:10px;padding:7px 12px;border-radius:10px;border:1px solid var(--line);color:var(--ink);text-decoration:none;font-size:12px}.dl:hover{background:rgba(124,156,255,.1)}
.ic.img{background:rgba(77,208,160,.14);color:#4dd0a0}.ic.vid{background:rgba(255,107,129,.14);color:#ff6b81}.ic.aud{background:rgba(180,124,255,.15);color:#b47cff}.ic.doc{background:rgba(124,156,255,.14)}.ic.zip{background:rgba(255,160,77,.14);color:#ffa04d}
.empty{padding:28px;text-align:center;color:var(--mut)}
.f{margin-top:18px;color:var(--mut);font-size:12px;text-align:center}
${PUB_CSS}
</style></head><body><main class="w"><div class="brand"><i></i>Awanku Drive</div>${body}<p class="f">Dibagikan dari Awanku Drive</p></main>${extra}</body></html>`;
}
// Halaman buatan server (daftar folder, formulir sandi, pratinjau teks) tidak boleh dibingkai situs lain
const NOFRAME = { 'Content-Security-Policy': "frame-ancestors 'self'" };
function send(res, code, html, extra = {}) {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('X-Robots-Tag', 'noindex');
  for (const [k, v] of Object.entries(extra)) res.setHeader(k, v);
  if (!extra['Cache-Control']) { res.setHeader('Cache-Control', 'no-store'); res.setHeader('CDN-Cache-Control', 'no-store'); }
  return res.status(code).send(html);
}
const busyPage = (res) => { res.setHeader('Retry-After', '15'); res.setHeader('CDN-Cache-Control', 'no-store'); return send(res, 503, shell('Sedang sibuk', '<h1>Sedang ramai</h1><p class="m">Situs ini sedang banyak dibuka. Muat ulang halaman sebentar lagi.</p>')); };
const notFound = (res, t) => send(res, 404, shell('Tidak ditemukan', `<h1>Tidak ditemukan</h1><p class="m">${esc(t || 'Situs ini sudah tidak dipublikasikan, atau alamatnya salah.')}</p>`));

/** Ikon per jenis file di halaman folder publik (bukan 📄 untuk semuanya). */
function fileIcon(t, path) {
  if (/^image\//.test(t)) return ['img', '&#128444;'];
  if (/^video\//.test(t)) return ['vid', '&#127916;'];
  if (/^audio\//.test(t)) return ['aud', '&#127925;'];
  if (/\.(zip|rar|7z|tar|gz)$/i.test(path)) return ['zip', '&#128230;'];
  if (/pdf|text|word|sheet|presentation|document/i.test(t) || /\.(pdf|txt|docx?|xlsx?|pptx?|md|csv)$/i.test(path)) return ['doc', '&#128209;'];
  return ['', '&#128196;'];
}
function listPage(res, man, tok, dir) {
  const { dirs, files } = listDir(man, dir);
  const base = `/w/${tok}/`;
  // Foto di folder ini: tampil sebagai galeri di atas daftar, diketuk terbuka di lightbox
  const imgs = files.filter((f) => /^image\/(png|jpe?g|gif|webp|avif|bmp)$/i.test(typeOf(f.path))).map((f) => ({ path: f.path, n: f.name, u: `${base}${encPath(f.path)}` }));
  const segs = dir ? dir.split('/') : [];
  const crumb = [`<a href="${base}">${esc(man.n)}</a>`, ...segs.map((s, i) => `<span>/</span><a href="${base}${encPath(segs.slice(0, i + 1).join('/'))}/">${esc(s)}</a>`)].join('');
  const rows = [
    ...dirs.map((d) => `<a class="row" href="${base}${encPath(dir ? `${dir}/${d}` : d)}/"><span class="ic d">&#128193;</span><span class="n">${esc(d)}</span></a>`),
    ...files.map((f) => {
      const href = `${base}${encPath(f.path)}`;
      const t = typeOf(f.path);
      const inl = safeInline(t);
      const [cls, sym] = fileIcon(t, f.path);
      const gi = imgs.findIndex((g) => g.path === f.path);
      // Teks (txt, md, srt, kode…) dipratinjau sebagai halaman teks biasa, tidak langsung terunduh
      const txt = !inl && textLike(f.path);
      const row = `<a class="row" href="${txt ? `${href}?lihat=1` : href}"${gi >= 0 ? ` data-g="${gi}"` : ''}${inl || txt ? ' target="_blank" rel="noopener"' : ' download'}><span class="ic ${cls}">${sym}</span><span class="n">${esc(f.name)}</span><span class="s">${esc(fmtSize(f.size))}</span></a>`;
      // File yang terbuka di tab (foto, video, PDF, teks) tetap bisa diunduh langsung, seperti halaman folder Google Drive
      return inl || txt ? `<div class="fr">${row}<a class="dl" href="${href}?unduh=1" download aria-label="Unduh ${esc(f.name)}">Unduh</a></div>` : row;
    }),
  ].join('');
  // Jumlah & ukuran isi folder yang dibuka saja (termasuk subfoldernya), bukan seluruh situs
  const pre = dir ? `${dir}/` : '';
  const inDir = Object.entries(man.f).filter(([k]) => k.startsWith(pre));
  const total = inDir.reduce((a, [, v]) => a + v[1], 0);
  const title = dir ? segs[segs.length - 1] : man.n;
  const z = zipList(man, dir);
  const data = { name: title, img: imgs.map(({ n, u }) => ({ n, u })), zip: z.tooBig ? [] : z.list.map((f) => ({ p: f.p, s: f.s, u: `${base}${encPath(f.path)}?unduh=1` })) };
  const bar = z.list.length ? `<div class="bar">${z.tooBig
    ? `<span class="zst">Isi folder ini ${esc(fmtSize(z.total))}, terlalu besar untuk diunduh sekaligus. Buka subfoldernya untuk mengunduh per bagian.</span>`
    : `<button class="btn p" id="zip" type="button">&#11015; Unduh semua (ZIP · ${esc(fmtSize(z.total))})</button><span class="zst" id="zst" aria-live="polite"></span>`}</div>` : '';
  const gal = imgs.length > 1 ? `<div class="gal" aria-label="Foto">${imgs.map((g, i) => `<a href="${g.u}" data-g="${i}" aria-label="${esc(g.n)}"><img src="${g.u}" alt="" loading="lazy" decoding="async"></a>`).join('')}</div>` : '';
  return send(res, 200, shell(title, `<h1>${esc(title)}</h1>
<p class="m">${inDir.length} file · ${esc(fmtSize(total))}</p>${segs.length ? `<nav class="crumb">${crumb}</nav>` : ''}
${bar}${gal}<div class="list">${rows || '<div class="empty">Folder ini kosong.</div>'}</div>`, `${imgs.length ? LIGHTBOX : ''}${jsonTag('awk-pub', data)}${PUB_JS}`), { ...cacheHeaders('x.html'), ...NOFRAME });
}

async function serveFile(req, res, man, tok, path, { status = 200, index = false, base = index } = {}) {
  const [fid] = man.f[path];
  const loc = await filePath(fid);
  if (loc === BUSY) return busyPage(res);
  if (!loc) return notFound(res, 'File ini tidak bisa diambil dari Telegram. Coba lagi sebentar lagi.');
  const site = man.md === 'site';
  if (!site && req.query?.lihat && textLike(path)) return textPage(res, man, tok, path, loc);
  const html = site && isHtml(path);
  // Hanya satu rentang yang diteruskan: jawaban multi-rentang (multipart/byteranges) akan rusak karena Content-Type ditimpa
  const range = !html && /^bytes=\d*-\d*$/.test(req.headers.range || '') && req.headers.range;
  const up = await fetchFile(`https://api.telegram.org/file/bot${BOT()}/${loc}`, { headers: range ? { Range: range } : {} });
  // Rentang di luar ukuran file (pengelola unduhan melanjutkan file yang sudah selesai): 416 apa adanya, bukan halaman galat
  if (up.status === 416) {
    res.setHeader('Content-Range', up.headers.get('content-range') || `bytes */${man.f[path][1] || 0}`);
    res.setHeader('Cache-Control', 'no-store');
    return res.status(416).end();
  }
  if (!up.ok && up.status !== 206) {
    paths.delete(fid);
    if (up.status === 429 || up.status >= 500) return busyPage(res);
    return notFound(res, 'File ini tidak bisa diambil dari Telegram. Coba lagi sebentar lagi.');
  }
  let type = typeOf(path);
  if (!site && safeInline(type) && req.query?.unduh) {
    // Tombol Unduh di halaman folder: foto/video/PDF juga bisa disimpan, bukan cuma dibuka di tab
    res.setHeader('Content-Disposition', dispo(path.split('/').pop(), false));
  } else if (!site && !safeInline(type)) {
    // Mode folder: hanya jenis aman yang ditampilkan, sisanya diunduh
    res.setHeader('Content-Disposition', dispo(path.split('/').pop(), false));
    type = 'application/octet-stream';
  }
  res.statusCode = up.status === 206 ? 206 : status;
  res.setHeader('Content-Type', type);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  // Sandbox hanya untuk jenis yang bisa menjalankan skrip; PDF di sandbox ditolak penampil PDF Chrome
  if (html || /html|svg|xml/i.test(type)) res.setHeader('Content-Security-Policy', SANDBOX_CSP);
  // Halaman di sandbox punya asal "null": modul JS, font, dan fetch ke situs sendiri butuh izin CORS
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Accept-Ranges', html ? 'none' : 'bytes');
  if (!site) res.setHeader('X-Robots-Tag', 'noindex');
  const ch = cacheHeaders(path, { list: !site });
  if (range || status !== 200) res.setHeader('Cache-Control', 'no-store');
  else for (const [k, v] of Object.entries(ch)) res.setHeader(k, v);
  if (html) {
    let text = await up.text();
    // <base> untuk index folder dan halaman 404: keduanya bisa tersaji di alamat subfolder,
    // jadi aset relatif (css/app.css) harus dihitung dari folder file itu sendiri
    if (base) {
      const dir = path.includes('/') ? path.slice(0, path.lastIndexOf('/') + 1) : '';
      text = withBase(text, `/w/${tok}/${encPath(dir.replace(/\/$/, ''))}${dir ? '/' : ''}`);
    }
    return res.end(req.method === 'HEAD' ? undefined : text);
  }
  for (const h of ['content-length', 'content-range']) { const v = up.headers.get(h); if (v) res.setHeader(h, v); }
  if (req.method === 'HEAD' || !up.body) { up.body?.cancel().catch(() => {}); return res.end(); }
  // pipeline: kalau pengunjung memutus (geser video, tutup tab), unduhan dari Telegram ikut berhenti
  pipeline(Readable.fromWeb(up.body), res, () => {});
}

/** Pratinjau file teks di mode folder: isinya ditampilkan sebagai teks biasa (aman, tidak dijalankan). */
const TEXT_MAX = 256 * 1024;
async function textPage(res, man, tok, path, loc) {
  const up = await fetchFile(`https://api.telegram.org/file/bot${BOT()}/${loc}`, { headers: { Range: `bytes=0-${TEXT_MAX}` } });
  if (!up.ok && up.status !== 206) {
    if (up.status === 429 || up.status >= 500) return busyPage(res);
    return notFound(res, 'File ini tidak bisa diambil dari Telegram. Coba lagi sebentar lagi.');
  }
  const { text, cut } = previewText(new Uint8Array(await up.arrayBuffer()), TEXT_MAX);
  const name = path.split('/').pop();
  const dir = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
  const href = `/w/${tok}/${encPath(path)}`;
  return send(res, 200, shell(name, `<nav class="crumb"><a href="/w/${tok}/${dir ? `${encPath(dir)}/` : ''}">&#8592; ${esc(dir ? dir.split('/').pop() : man.n)}</a></nav>
<h1>${esc(name)}</h1><p class="m">${esc(fmtSize(man.f[path][1]))}${cut ? ' · hanya bagian awal yang ditampilkan' : ''}</p>
<div class="bar"><a class="btn p" href="${href}?unduh=1" download>&#11015; Unduh</a></div><pre class="tx">${esc(text) || '<i>(kosong)</i>'}</pre>`), { ...cacheHeaders('x.html', { list: true }), ...NOFRAME });
}

// ---------- file_id untuk aplikasi ----------
async function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') { try { return JSON.parse(req.body); } catch { return {}; } }
  let s = '';
  for await (const c of req) { s += c; if (s.length > 200000) break; }
  try { return JSON.parse(s); } catch { return {}; }
}

/**
 * file_id Bot API untuk pesan yang baru dikirim aplikasi ke channel bot. Diambil dari antrean kabar bot
 * (getUpdates: tidak kena batas 20 pesan/menit per channel). Yang tidak ada di antrean diteruskan satu per satu.
 */
export async function collectIds(c, ids, { forwardMax = 10, all = false } = {}) {
  const want = new Set(ids.map(Number));
  const fid = {};
  // all: file lain dari channel yang sama ikut dikembalikan. Aplikasi meminta id per 400; antrean kabar sudah
  // dikonfirmasi (dibuang) sesudah permintaan pertama, jadi tanpa ini kelompok berikutnya kehilangan id-nya dan
  // situs/folder lebih dari 400 file baru kehilangan sebagian besar file.
  const extra = {};
  let offset;
  for (let round = 0; round < 30 && want.size; round++) {
    const u = await tg('getUpdates', { offset, timeout: 0, limit: 100, allowed_updates: ['channel_post', 'edited_channel_post'] });
    if (!u.ok || !u.result?.length) break;
    for (const x of u.result) {
      offset = x.update_id + 1;
      const msg = x.channel_post || x.edited_channel_post;
      if (!msg || String(msg.chat?.id) !== String(c)) continue;
      const d = docOf(msg);
      if (!d?.file_id || (d.file_size || 0) > SITE_MAX_FILE) continue;
      if (want.has(msg.message_id)) { fid[msg.message_id] = d.file_id; want.delete(msg.message_id); }
      else if (all) extra[msg.message_id] = d.file_id;
    }
  }
  if (offset) await tg('getUpdates', { offset, timeout: 0, limit: 1 }).catch(() => {});
  let n = 0;
  for (const id of want) {
    if (n++ >= forwardMax) break;
    const f = await tg('forwardMessage', { chat_id: c, from_chat_id: c, message_id: id, disable_notification: true });
    if (!f.ok) continue;
    tg('deleteMessage', { chat_id: c, message_id: f.result.message_id }).catch(() => {});
    const d = docOf(f.result);
    if (d?.file_id && (d.file_size || 0) <= SITE_MAX_FILE) fid[id] = d.file_id;
  }
  return all ? { ...extra, ...fid } : fid;
}

export default async function handler(req, res) {
  const q = req.query || {};
  if (q.act) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'X-Awk-Key, Content-Type');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Cache-Control', 'no-store');
    if (req.method === 'OPTIONS') return res.status(204).end();
    if (!KEY()) return res.status(503).json({ error: 'kunci_belum_diatur' });
    if (!sameKey(req.headers['x-awk-key'], KEY())) return res.status(401).json({ error: 'kunci_salah' });
    if (!BOT()) return res.status(503).json({ error: 'bot_belum_diatur' });
    if (q.act === 'ids' && req.method === 'POST') {
      const b = await readBody(req);
      const ids = (Array.isArray(b.ids) ? b.ids : []).map(Number).filter((x) => Number.isInteger(x) && x > 0).slice(0, 500);
      if (!/^-100\d{5,20}$/.test(String(b.c || '')) || !ids.length) return res.status(400).json({ error: 'permintaan_salah' });
      // fw 0 berarti memang tanpa penerusan (putaran awal aplikasi); dulu `0 || 10` jadi 10 dan menghabiskan jatah
      // ~20 penerusan per menit channel itu, sehingga halaman bagikan di channel yang sama ikut kena 429
      const fw = b.fw == null || b.fw === '' || !Number.isFinite(Number(b.fw)) ? 10 : Number(b.fw);
      return res.status(200).json({ fid: await collectIds(String(b.c), ids, { forwardMax: Math.min(20, Math.max(0, fw)), all: true }) });
    }
    return res.status(400).json({ error: 'permintaan_salah' });
  }
  const tok = String(q.t || '');
  const info = checkSite(tok, KEY());
  if (!info || !BOT()) return notFound(res);
  if (expired(info)) return notFound(res, 'Masa berlaku alamat ini sudah habis.');
  const raw = String(q.p || '');
  if (info.p) {
    // Link bersandi: tanya sandi dulu, dan semua jawaban (halaman, file) tidak disimpan CDN
    // ?lihat=1 (pratinjau teks) dan ?unduh=1 ikut dibawa kembali setelah sandi benar
    const back = `/w/${tok}/${raw ? encPath(raw.replace(/^\/+/, '')) : ''}${q.lihat ? '?lihat=1' : q.unduh ? '?unduh=1' : ''}`;
    if (!(await pwGate(req, res, { payload: tok.split('.')[0], tag: info.p, key: KEY(), back, path: `/w/${tok}`, page: (c, t, b) => send(res, c, shell(t, b), NOFRAME) }))) return;
    const set = res.setHeader.bind(res);
    res.setHeader = (k, v) => (/^(cdn-)?cache-control$/i.test(k) ? set(k, /^cdn/i.test(k) ? 'no-store' : 'private, no-store') : set(k, v));
  }
  try {
    const man = await manifest(info);
    if (man === BUSY) return busyPage(res);
    if (!man) return notFound(res);
    // Jalur apa adanya dulu: nama file yang memang berisi "%" (mis. "Diskon 50%.pdf") tidak boleh di-decode lagi.
    // Hanya kalau tidak ketemu, coba versi yang di-decode (alamat yang ter-encode dua kali). cleanPath ada di resolve.
    let r = resolve(man, raw);
    if (r.missing) {
      let dec = null;
      try { dec = decodeURIComponent(raw); } catch {}
      if (dec != null && dec !== raw) {
        const r2 = resolve(man, dec);
        if (!r2.missing) r = r2;
      }
      // "C++.txt" yang sampai sebagai "C  .txt" (alamat lama atau ditulis tangan tanpa %2B)
      if (r.missing && raw.includes(' ')) {
        const r3 = resolve(man, raw.replace(/ /g, '+'));
        if (!r3.missing) r = r3;
      }
    }
    if (r.file) return await serveFile(req, res, man, tok, r.file, { index: !!r.index });
    if (r.list != null) return listPage(res, man, tok, r.list);
    if (r.page) return await serveFile(req, res, man, tok, r.page, { status: 404, base: true });
    return notFound(res, 'Halaman ini tidak ada di situs.');
  } catch (e) {
    console.error('situs', e);
    // Gangguan sementara (jaringan ke Telegram putus): 503 supaya peramban/CDN mencoba lagi, bukan 404 "tidak ada"
    if (!res.headersSent) return busyPage(res);
    return res.destroy();
  }
}
