// Link bagikan lewat bot: isi link (channel, pesan, nama, ukuran, jenis) + tanda tangan HMAC.
// Dipakai aplikasi (Web Crypto) dan Vercel (node:crypto). Bagian di sini tidak butuh kripto,
// tanda tangannya dihitung pemanggil dengan kunci pemindahan (AWK_TRANSFER_KEY).

export const BOT_MAX = 20 * 1024 * 1024; // batas unduh Bot API Telegram
export const SIG_LEN = 27; // karakter base64url (= 160 bit pertama HMAC-SHA256)
export const sigText = (payload) => `awk-share:${payload}`;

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
export const sigEncode = (bytes) => b64u(bytes).slice(0, SIG_LEN);

/** Isi link -> teks payload. */
export function encodePayload({ c, m, n, s, t, x, p }) {
  const o = { c: String(c), m: Number(m), n: String(n || 'file').slice(0, 200), s: Number(s) || 0 };
  if (t) o.t = String(t).slice(0, 100);
  // Batas waktu link (ms sejak 1970), ikut ditandatangani jadi tidak bisa diubah
  if (x) o.x = Math.floor(Number(x));
  // Tag sandi (lihat pwlink.js): link hanya terbuka setelah sandi benar
  if (p) o.p = String(p);
  return b64u(new TextEncoder().encode(JSON.stringify(o)));
}

/** Teks payload -> isi link, atau null kalau rusak. */
export function decodePayload(p) {
  try {
    if (!/^[\w-]{10,1200}$/.test(p)) return null;
    const o = JSON.parse(new TextDecoder().decode(unb64u(p)));
    if (!/^-100\d{5,20}$/.test(String(o.c)) || !Number.isInteger(o.m) || o.m <= 0) return null;
    const r = { c: String(o.c), m: o.m, n: String(o.n || 'file').slice(0, 200), s: Math.max(0, Number(o.s) || 0), t: String(o.t || '') };
    if (Number.isFinite(o.x) && o.x > 0) r.x = o.x;
    if (typeof o.p === 'string' && /^[\w-]{16}$/.test(o.p)) r.p = o.p;
    return r;
  } catch {
    return null;
  }
}

/** "payload.sig" -> { payload, sig } atau null. */
export function splitToken(tok) {
  const m = /^([\w-]{10,1200})\.([\w-]{20,64})$/.exec(String(tok || ''));
  return m ? { payload: m[1], sig: m[2] } : null;
}

/** Id channel versi Bot API dari id MTProto. */
export const botChatId = (id) => `-100${String(id).replace(/^-100/, '')}`;

/** Nama file untuk header Content-Disposition (ASCII + versi UTF-8). */
export function dispo(name, inline) {
  // Tanda kutip dan garis miring terbalik hanya perlu diganti di versi ASCII yang berkutip. Dulu versi UTF-8 ikut
  // diganti, jadi 'Lagu "Baru".mp3' tersimpan sebagai 'Lagu _Baru_.mp3'.
  const n = String(name || 'file').replace(/[\r\n]/g, '_');
  const ascii = n.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  const enc = encodeURIComponent(n).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `${inline ? 'inline' : 'attachment'}; filename="${ascii}"; filename*=UTF-8''${enc}`;
}

/** Link sudah lewat batas waktunya? */
export const expired = (info, now = Date.now()) => !!(info && info.x && now > info.x);
/** Sudah kedaluwarsa lebih lama dari `grace` (bawaan sehari): aman dibersihkan dari daftar app. */
export const longExpired = (info, now = Date.now(), grace = 864e5) => !!(info && info.x && now - info.x > grace);
/** Pilihan masa berlaku link: [nilai, label, ms] */
export const EXPIRY = [['', 'Selamanya', 0], ['1d', '1 hari', 864e5], ['7d', '7 hari', 7 * 864e5], ['30d', '30 hari', 30 * 864e5]];
export const expiryAt = (k, now = Date.now()) => { const e = EXPIRY.find((x) => x[0] === k); return e && e[2] ? now + e[2] : 0; };
