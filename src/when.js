// Kelompok waktu untuk tab Terbaru, seperti Google Drive: Hari ini, Kemarin, Minggu ini, ...

const DAY = 86400000;
const startOfDay = (t) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };

/** Label kelompok untuk waktu `t` (ms), dilihat dari `now`. */
export function whenLabel(t, now = Date.now()) {
  if (!t) return 'Lebih lama';
  const today = startOfDay(now);
  if (t >= today) return 'Hari ini';
  if (t >= today - DAY) return 'Kemarin';
  if (t >= today - 6 * DAY) return 'Minggu ini';
  const n = new Date(now), d = new Date(t);
  if (d.getFullYear() === n.getFullYear() && d.getMonth() === n.getMonth()) return 'Bulan ini';
  if (d.getFullYear() === n.getFullYear()) return 'Tahun ini';
  return 'Lebih lama';
}

/**
 * Pecah daftar yang sudah urut terbaru dulu menjadi kelompok berurutan [{ label, items }].
 * `at` mengambil waktu dari item.
 */
export function groupByWhen(list, at, now = Date.now()) {
  const out = [];
  for (const it of list) {
    const label = whenLabel(at(it), now);
    const last = out[out.length - 1];
    if (last && last.label === label) last.items.push(it);
    else out.push({ label, items: [it] });
  }
  return out;
}

/** Saringan "Diubah" di pencarian dan tab Terbaru, seperti Google Drive. */
export const DATE_FILTERS = [['d1', 'Hari ini'], ['d7', '7 hari terakhir'], ['d30', '30 hari terakhir'], ['y', 'Tahun ini']];

/** true kalau waktu `t` masuk saringan `key` (kosong = semua). */
export function inDateFilter(t, key, now = Date.now()) {
  if (!key) return true;
  if (!t) return false;
  const today = startOfDay(now);
  if (key === 'd1') return t >= today;
  if (key === 'd7') return t >= today - 6 * DAY;
  if (key === 'd30') return t >= today - 29 * DAY;
  if (key === 'y') return new Date(t).getFullYear() === new Date(now).getFullYear();
  return true;
}
