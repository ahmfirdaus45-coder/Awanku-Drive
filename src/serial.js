/**
 * Jalankan fn(state) satu per satu. Kalau beberapa state datang selagi fn masih berjalan,
 * hanya yang terakhir yang dijalankan berikutnya. Mengembalikan fungsi push(state).
 */
export function serial(fn, onErr = () => {}) {
  let want, has = false, busy = false;
  const pump = async () => {
    busy = true;
    while (has) {
      const s = want;
      has = false;
      want = undefined;
      try { await fn(s); } catch (e) { onErr(e); }
    }
    busy = false;
  };
  return (s) => {
    want = s;
    has = true;
    if (!busy) pump();
  };
}
