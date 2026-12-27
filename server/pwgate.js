// Gerbang sandi di Vercel untuk link bersandi (lihat pwlink.js). Hanya dipakai fungsi api/, bukan aplikasi.
import crypto from 'node:crypto';
import { PW_LEN, PW_MIN, PW_COOKIE, normPw, pwText, okText, cookieValues } from './pwlink.js';

const b64u = (buf) => Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const mac = (key, text, n) => b64u(crypto.createHmac('sha256', String(key)).update(text).digest()).slice(0, n);
const same = (a, b) => { const x = Buffer.from(String(a)); const y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
export const pwTag = (pw, key) => mac(key, pwText(pw), PW_LEN);
export const okTag = (payload, key) => mac(key, okText(payload), 27);

// Batas tebakan per link per instance: 8 salah dalam 10 menit -> ditolak sementara
const fails = new Map();
const WIN = 10 * 60 * 1000;
export function tooMany(id, now = Date.now()) {
  const f = fails.get(id);
  return !!f && now - f.t < WIN && f.n >= 8;
}
function failed(id, now = Date.now()) {
  const f = fails.get(id);
  if (!f || now - f.t >= WIN) fails.set(id, { n: 1, t: now });
  else f.n++;
  if (fails.size > 500) for (const [k, v] of fails) if (now - v.t >= WIN) fails.delete(k);
}

async function readPw(req) {
  const b = req.body;
  if (b && typeof b === 'object' && !Buffer.isBuffer(b)) return String(b.pw ?? '');
  let s = typeof b === 'string' ? b : Buffer.isBuffer(b) ? b.toString('utf8') : '';
  if (!s && typeof req[Symbol.asyncIterator] === 'function') for await (const c of req) { s += c; if (s.length > 4000) break; }
  return new URLSearchParams(s).get('pw') || '';
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const FORM_CSS = '<style>.pwf{display:flex;flex-direction:column;gap:10px;margin:0 0 6px}.pwf input{height:48px;border-radius:14px;border:1px solid var(--line);background:#0a0f1d;color:var(--ink);padding:0 14px;font:16px system-ui,sans-serif}.pwf input:focus{outline:2px solid var(--acc);outline-offset:1px}.pwf button{height:48px;border:0;border-radius:14px;background:linear-gradient(135deg,#7c9cff,#8f7bff);color:#0b1020;font:700 15px system-ui,sans-serif;cursor:pointer}.pwe{color:#ff8a8a;font-size:13px;margin:0 0 10px}</style>';

/**
 * Periksa akses link bersandi. true = boleh lanjut. false = sudah dijawab (formulir sandi, salah, atau alihkan).
 * o: { payload, tag, key, back: alamat halaman ini (untuk formulir & pengalihan), path: jalur cookie,
 *      page: (status, judul, isiHtml) => kirim halaman }
 */
export async function pwGate(req, res, { payload, tag, key, back, path, page }) {
  if (!tag) return true;
  // Isi halaman bersandi tidak boleh disimpan CDN: pengunjung tanpa sandi bisa mendapat salinannya
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('CDN-Cache-Control', 'no-store');
  const ok = okTag(payload, key);
  if (cookieValues(req.headers?.cookie).some((v) => same(v, ok))) return true;
  const id = payload.slice(-40);
  const form = (err) => `${FORM_CSS}<h1>Butuh sandi</h1><p class="m">Pemiliknya melindungi link ini dengan sandi. Masukkan sandinya untuk membuka.</p>
${err ? `<p class="pwe" role="alert">${esc(err)}</p>` : ''}<form class="pwf" method="post" action="${esc(back)}"><input type="password" name="pw" autocomplete="current-password" aria-label="Sandi" placeholder="Sandi" required minlength="${PW_MIN}" autofocus><button type="submit">Buka</button></form>`;
  if (tooMany(id)) { res.setHeader('Retry-After', '600'); page(429, 'Terlalu banyak percobaan', form('Terlalu banyak sandi salah. Coba lagi 10 menit lagi.')); return false; }
  if (req.method === 'POST') {
    const pw = normPw(await readPw(req));
    if (pw.length >= PW_MIN && same(pwTag(pw, key), tag)) {
      res.setHeader('Set-Cookie', `${PW_COOKIE}=${ok}; Path=${path}; Max-Age=2592000; HttpOnly; Secure; SameSite=None`);
      res.setHeader('Location', back);
      res.status(303).end();
      return false;
    }
    failed(id);
    await new Promise((r) => setTimeout(r, 600)); // memperlambat tebakan
    page(401, 'Sandi salah', form('Sandinya salah. Coba lagi.'));
    return false;
  }
  page(401, 'Butuh sandi', form(''));
  return false;
}
