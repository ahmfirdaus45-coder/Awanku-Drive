// Logika kunci aplikasi tanpa tampilan (bisa dites di Node).

const b64 = (u8) => btoa(String.fromCharCode(...u8));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export const pinOk = (p) => /^\d{4,6}$/.test(String(p || ''));
export const newSalt = () => b64(crypto.getRandomValues(new Uint8Array(16)));

/** PIN tidak disimpan apa adanya: PBKDF2-SHA256 dengan garam acak. */
export async function hashPin(pin, salt, iter = 120000) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(String(pin)), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: unb64(salt), iterations: iter }, key, 256);
  return b64(new Uint8Array(bits));
}

/** Bandingkan tanpa berhenti di karakter pertama yang beda. */
export function same(a, b) {
  a = String(a || ''); b = String(b || '');
  let d = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) d |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return d === 0;
}

/** Perlu dikunci lagi setelah aplikasi ditinggal? after dalam detik (0 = langsung). */
export function needLock(cfg, hiddenAt, now = Date.now()) {
  if (!cfg?.on || !hiddenAt) return false;
  return now - hiddenAt >= (Number(cfg.after) || 0) * 1000;
}

/** Jeda setelah salah PIN berkali-kali (ms): 5x salah = 30 detik, lalu berlipat. */
export function waitAfter(fails) {
  if (fails < 5) return 0;
  return Math.min(30000 * 2 ** Math.floor((fails - 5) / 5), 15 * 60 * 1000);
}
