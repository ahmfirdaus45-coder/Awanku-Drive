// Bantuan login Google untuk "Pindah dari link" (izin baca Drive saja).
// File berawalan "_" tidak dijadikan endpoint oleh Vercel.
//
// Env Vercel: GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET (OAuth client "Web application" milik pemilik app),
// opsional GOOGLE_REDIRECT_URI (bawaan https://awanku-drive.vercel.app/api/google).
// Hasil login (refresh token + client) disimpan sebagai secret GitHub AWK_GOOGLE_AUTH dan tidak pernah ditampilkan.
import crypto from 'node:crypto';

export const SCOPE = 'https://www.googleapis.com/auth/drive.readonly';
export const SECRET_NAME = 'AWK_GOOGLE_AUTH';
const STATE_TTL = 15 * 60 * 1000;

export const clientId = () => (process.env.GOOGLE_CLIENT_ID || '').trim();
export const clientSecret = () => (process.env.GOOGLE_CLIENT_SECRET || '').trim();
export const configured = () => !!(clientId() && clientSecret());
export const redirectUri = () => (process.env.GOOGLE_REDIRECT_URI || 'https://awanku-drive.vercel.app/api/google').trim();

const mac = (text, key) => crypto.createHmac('sha256', String(key)).update(text).digest('base64url');

/** state = waktu kedaluwarsa + tanda tangan HMAC dengan kunci pemindahan (mencegah login dipaksakan orang lain). */
export function signState(key, now = Date.now()) {
  const exp = String(now + STATE_TTL);
  return `${exp}.${mac(`g:${exp}`, key)}`;
}

export function checkState(state, key, now = Date.now()) {
  const m = /^(\d{10,16})\.([\w-]{20,})$/.exec(String(state || ''));
  if (!m || !key) return false;
  if (Number(m[1]) < now) return false;
  const want = Buffer.from(mac(`g:${m[1]}`, key));
  const got = Buffer.from(m[2]);
  return want.length === got.length && crypto.timingSafeEqual(want, got);
}

export function authUrl(state) {
  const q = new URLSearchParams({
    client_id: clientId(),
    redirect_uri: redirectUri(),
    response_type: 'code',
    scope: SCOPE,
    access_type: 'offline',
    prompt: 'consent', // selalu minta refresh token baru
    state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${q}`;
}

/** Tukar kode login dengan token. Mengembalikan { refresh, access, scope }. */
export async function exchange(code, f = fetch) {
  const r = await f('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ code, client_id: clientId(), client_secret: clientSecret(), redirect_uri: redirectUri(), grant_type: 'authorization_code' }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error_description || j.error || `Google ${r.status}`), { code: 'google_tukar' });
  return { refresh: j.refresh_token || '', access: j.access_token || '', scope: String(j.scope || '') };
}

/** Isi secret: client + refresh token, cukup untuk server meminta token akses sendiri. */
export const secretValue = (refresh) => JSON.stringify({ c: clientId(), s: clientSecret(), r: refresh });

/** Email akun Google (dari Drive "about"), hanya untuk ditampilkan di halaman hasil. */
export async function driveUser(access, f = fetch) {
  try {
    const r = await f('https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)', { headers: { Authorization: `Bearer ${access}` } });
    return (await r.json())?.user?.emailAddress || '';
  } catch {
    return '';
  }
}
