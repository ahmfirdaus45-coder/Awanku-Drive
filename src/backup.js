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

/**
 * Pemindaian galeri berhalaman. Galeri dibaca urut dari yang paling lama, paling banyak `limit` item per
 * halaman. Dulu hanya satu halaman (2000): kalau penanda tertahan di foto lama (misalnya satu upload terputus),
 * pemindaian selalu mulai dari situ dan foto yang lebih baru dari 2000 item berikutnya tidak pernah terlihat.
 * page: hasil satu halaman; from: `since` halaman itu (galeri mengembalikan added > since).
 * Hasil: `since` untuk halaman berikutnya, atau null kalau halaman ini sudah yang terakhir.
 */
export function nextSince(from, page, limit) {
  if (!page || page.length < limit) return null;
  const last = Number(page[page.length - 1]?.added) || 0;
  // Mulai lagi dari detik terakhir (item pada detik yang sama bisa terpotong batas); yang dobel disaring id.
  // Kalau satu halaman penuh berisi satu detik saja, lompati detik itu supaya tidak berputar di tempat.
  const nx = last - 1 > from ? last - 1 : last;
  return nx > from ? nx : null;
}

/** Gabung halaman pemindaian tanpa item dobel (halaman bertumpuk satu detik), urutan tetap. */
export function mergePage(all, page, seen = new Set()) {
  for (const m of page || []) {
    if (!m || !m.id || seen.has(m.id)) continue;
    seen.add(m.id);
    all.push(m);
  }
  return all;
}

/**
 * Upload cadangan yang tertinggal (terputus/gagal) dari putaran sebelumnya. Dulu tetap dianggap "antre"
 * selamanya: foto itu tidak pernah diunggah lagi dan penanda pemindaian ikut tertahan.
 * Hasil: {reopen: perlu dibuka lagi dari galeri, retry: file masih terbuka, coba kirim lagi,
 *         drop: tidak akan pernah berhasil (file kosong/ukuran tak diketahui), buang dan lewati}
 * tried: Map jobId -> waktu terakhir dicoba lagi (ms), supaya yang gagal terus tidak diulang tiap detik.
 */
export function staleBackups(jobs, tried = new Map(), now = Date.now(), gap = 10 * 60 * 1000) {
  const reopen = [], retry = [], drop = [];
  for (const j of jobs || []) {
    if (!j || !j.bk || j.remote || j.type !== 'up') continue;
    if (j.st !== 'lost' && j.st !== 'bad') continue;
    if (j.opening) continue;
    if (tried.has(j.jobId) && now - tried.get(j.jobId) < gap) continue;
    if (j.st === 'bad' && !j.f && /file kosong|ukuran file tidak diketahui/i.test(j.msg || '')) drop.push(j);
    else if (j.f) retry.push(j);
    else reopen.push(j);
  }
  return { reopen, retry, drop };
}
