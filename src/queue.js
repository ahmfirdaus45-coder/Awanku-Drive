// Urutan antrean lagu: acak (lagu yang sedang diputar tetap pertama) dan ulang (mati / semua / satu).

/** Urutan indeks 0..n-1. Kalau acak, `first` di depan lalu sisanya diacak. */
export function makeOrder(n, first = 0, shuffle = false, rnd = Math.random) {
  const all = [...Array(n).keys()];
  if (!shuffle) return all;
  const rest = all.filter((i) => i !== first);
  for (let i = rest.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [rest[i], rest[j]] = [rest[j], rest[i]];
  }
  return n ? [first, ...rest] : [];
}

/**
 * Posisi berikutnya di urutan. dir 1 / -1. auto = karena lagu selesai (bukan tombol).
 * Hasil -1 kalau antrean habis (berhenti).
 */
export function stepPos(len, pos, dir, repeat = 'off', auto = false) {
  if (!len) return -1;
  if (auto && repeat === 'one') return pos;
  const p = pos + dir;
  if (p >= 0 && p < len) return p;
  if (repeat === 'all' || (repeat === 'one' && !auto)) return (p + len) % len;
  return dir < 0 ? 0 : -1;
}

/** Sisa waktu timer tidur sebagai teks pendek. */
export function sleepLabel(ms) {
  if (ms == null) return '';
  const m = Math.ceil(ms / 60000);
  return m >= 60 ? `${Math.floor(m / 60)} j ${m % 60 ? (m % 60) + ' m' : ''}`.trim() : `${m} m`;
}

/** Waktu lagu m:ss atau j:mm:ss. */
export const tfmt = (s) => {
  if (!isFinite(s) || s < 0) return '0:00';
  s = Math.floor(s);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const x = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${x}` : `${m}:${x}`;
};

/** Dua warna gradasi dari nama lagu, untuk sampul pengganti. */
export function hues(name) {
  let h = 0;
  for (const c of String(name)) h = (h * 31 + c.codePointAt(0)) >>> 0;
  const a = h % 360;
  return [a, (a + 48 + ((h >> 9) % 60)) % 360];
}
