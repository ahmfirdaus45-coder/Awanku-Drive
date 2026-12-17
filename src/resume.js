// Lanjut nonton dari posisi terakhir (disimpan per file di perangkat).
const MAX = 200;

/** Simpan posisi (ms). Kalau baru mulai atau hampir selesai, posisi dihapus. */
export function rememberPos(map, id, pos, dur) {
  const m = { ...map };
  delete m[id];
  const nearEnd = dur > 0 && pos > dur - 30000;
  if (pos >= 15000 && !nearEnd) m[id] = Math.round(pos);
  const keys = Object.keys(m);
  for (const k of keys.slice(0, Math.max(0, keys.length - MAX))) delete m[k];
  return m;
}

/** Posisi mulai (ms), mundur 3 detik supaya tidak kehilangan konteks. */
export function resumeAt(map, id) {
  const p = Number(map?.[id] || 0);
  return p > 0 ? Math.max(0, p - 3000) : 0;
}
