// Link bersandi untuk halaman bagikan (/s/) dan folder/situs publik (/w/).
// Aplikasi menyimpan "tag" sandi di dalam isi link yang ditandatangani: HMAC(AWK_TRANSFER_KEY, sandi), 16 karakter.
// Tanpa kunci server, tag itu tidak bisa dipakai menebak sandi. Setelah sandi benar, server memberi cookie
// yang terikat ke isi link, jadi mengganti sandi (link baru) otomatis mencabut akses lama.
// Bagian ini tanpa kripto supaya dipakai bersama aplikasi (Web Crypto) dan Vercel (node:crypto).

export const PW_LEN = 16;
export const PW_MIN = 4;
export const PW_COOKIE = 'awkpw';
/** Sandi dirapikan sama persis di aplikasi dan server (spasi di ujung diabaikan, huruf Unicode disatukan). */
export const normPw = (s) => String(s ?? '').normalize('NFC').trim().slice(0, 128);
export const pwText = (pw) => `awk-pw:${normPw(pw)}`;
export const okText = (payload) => `awk-pwok:${payload}`;
export const validTag = (t) => typeof t === 'string' && /^[\w-]{16}$/.test(t);

/** Semua nilai cookie bernama `name` (bisa lebih dari satu dengan jalur berbeda). */
export function cookieValues(header, name = PW_COOKIE) {
  const out = [];
  for (const part of String(header || '').split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    if (part.slice(0, i).trim() === name) out.push(part.slice(i + 1).trim());
  }
  return out;
}
