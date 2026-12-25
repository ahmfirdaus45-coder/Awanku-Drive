// Logika murni cadangan galeri (tanpa Capacitor), supaya bisa dites di Node.

/** Kunci pembanding file: nama (huruf kecil) + ukuran. */
export const fileKey = (name, size) => `${String(name || '').toLowerCase()}\n${Number(size) || 0}`;

/**
 * Pilih foto/video galeri yang perlu diunggah.
 * media: [{id, name, size, added, bucket, album}] (urut lama ke baru)
 * cfg: {since, buckets: null|[id], done: {id: 1}}
 * have(album): Set fileKey yang sudah ada di folder album di Drive
 * queued: Set `${album}\n${fileKey}` yang sedang antre
 * Hasil: {todo: media yang perlu diunggah (maks max), dupes: id yang ternyata sudah ada,
 *         upTo: waktu (detik) yang semua media sebelum/sama dengannya sudah beres; pemindaian
 *         berikutnya boleh mulai dari sini supaya galeri besar tidak memindai yang lama terus}
 */
export function planBackup(media, cfg, have, queued = new Set(), max = 30) {
  const since = Number(cfg.since) || 0;
  const only = Array.isArray(cfg.buckets) ? new Set(cfg.buckets.map(String)) : null;
  const done = cfg.done || {};
  const todo = [];
  const dupes = [];
  const seen = new Set();
  let upTo = since, open = false;
  for (const m of media || []) {
    if (!m || !m.id || !(m.size > 0)) continue;
    const t = Number(m.added) || 0;
    if (t < since) continue;
    if (only && !only.has(String(m.bucket))) continue;
    // Batas aman: sebelum media pertama yang belum beres, dikurangi 1 detik (waktu yang sama)
    const fin = () => { if (!open) upTo = Math.max(upTo, t - 1); };
    if (done[m.id]) { fin(); continue; }
    const album = albumName(m.album);
    const k = fileKey(m.name, m.size);
    const qk = `${album.toLowerCase()}\n${k}`;
    if (have(album).has(k)) { dupes.push(m.id); fin(); continue; }
    open = true;
    if (queued.has(qk) || seen.has(qk)) continue;
    seen.add(qk);
    if (todo.length < max) todo.push(m);
  }
  return { todo, dupes, upTo };
}

/** Nama folder album yang aman (album tanpa nama masuk "Lainnya"). */
export function albumName(a) {
  const s = String(a || '').replace(/[\\/]+/g, ' ').trim();
  return s || 'Lainnya';
}

/** Simpan tanda "sudah dicadangkan" tanpa membuat catatan tumbuh tanpa batas. */
export function markDone(done, ids, limit = 20000) {
  const out = { ...(done || {}) };
  for (const id of ids) out[id] = 1;
  const keys = Object.keys(out);
  if (keys.length > limit) for (const k of keys.slice(0, keys.length - limit)) delete out[k];
  return out;
}

/**
 * Catat file galeri yang gagal dibuka. Setelah `max` kali gagal, file dilewati (masuk `skip`, lalu
 * dianggap selesai) supaya pemindaian bisa maju dan foto yang lebih baru tidak tertahan.
 * fail: {id: jumlah gagal}; failed: id yang gagal kali ini; ok: id yang berhasil dibuka kali ini.
 * Hasil: {fail, skip}
 */
export function noteOpenFails(fail, failed, ok = [], max = 3, limit = 2000) {
  const out = { ...(fail || {}) };
  for (const id of ok) delete out[id];
  const skip = [];
  for (const id of failed) {
    const n = (Number(out[id]) || 0) + 1;
    if (n >= max) { delete out[id]; skip.push(id); } else out[id] = n;
  }
  const keys = Object.keys(out);
  if (keys.length > limit) for (const k of keys.slice(0, keys.length - limit)) delete out[k];
  return { fail: out, skip };
}
