// Koordinasi antar-halaman aplikasi lewat localStorage.
//
// Di Android, kalau aplikasi ditutup (diusap dari daftar aplikasi terbaru) saat upload masih
// jalan, halaman lama tetap bekerja tanpa layar. Saat aplikasi dibuka lagi, halaman baru
// menampilkan progres halaman lama dari catatan ini dan bisa meminta pembatalan.
// Di browser, hal yang sama berlaku antar-tab.
//
// Kunci per halaman (id acak per halaman):
//   awk_jobs:<id>  catatan upload yang belum selesai (untuk dilanjutkan)
//   awk_hb:<id>    detak terakhir (ms) selama ada transfer berjalan
//   awk_live:<id>  { t, done, jobs: [...] } keadaan transfer terkini
//   awk_cmd:<id>   [perintah, ...] dari halaman lain: "jobId" = batal, "p:jobId" = jeda, "r:jobId" = lanjutkan

export const K = { jobs: 'awk_jobs:', hb: 'awk_hb:', live: 'awk_live:', cmd: 'awk_cmd:' };
export const LEGACY = 'awk_jobs';
/** Halaman dianggap mati kalau detaknya lebih tua dari ini (pewaktu di latar bisa melambat ke 1x/menit). */
export const HB_LIMIT = 150 * 1000;

/** Id halaman lain yang meninggalkan catatan. Kunci lama "awk_jobs" dilaporkan sebagai id ''. */
export function otherIds(keys, me) {
  const out = new Set();
  for (const k of keys) {
    if (k === LEGACY) { out.add(''); continue; }
    for (const p of [K.jobs, K.hb, K.live, K.cmd]) {
      if (k.startsWith(p)) { const id = k.slice(p.length); if (id && id !== me) out.add(id); }
    }
  }
  return [...out];
}

/**
 * Satu perintah untuk halaman lain. Bentuk lama (jobId saja) tetap berarti batal, jadi halaman versi lama
 * yang menerima perintah jeda/lanjutkan hanya tidak menemukan job-nya (tidak salah membatalkan).
 */
export function parseCmd(c) {
  if (typeof c !== 'string' || !c) return null;
  const m = /^([pr]):(.+)$/.exec(c);
  return m ? { a: m[1] === 'p' ? 'pause' : 'resume', id: m[2] } : { a: 'cancel', id: c };
}
export const cmdText = (a, id) => (a === 'pause' ? `p:${id}` : a === 'resume' ? `r:${id}` : id);

export const keysOf = (id) => (id ? [K.jobs + id, K.hb + id, K.live + id, K.cmd + id] : [LEGACY]);

/** Apakah halaman dengan detak `hb` masih hidup. */
export function alive(hb, live, now = Date.now(), limit = HB_LIMIT) {
  if (live?.done) return false;
  return typeof hb === 'number' && now - hb < limit && now - hb > -limit;
}

/** Ringkas daftar transfer halaman ini untuk dibaca halaman lain. */
export function snapshot(jobs) {
  return jobs.filter((j) => !j.remote).map((j) => ({
    jobId: j.jobId, type: j.type, name: j.name, size: j.size || 0, dest: j.dest,
    st: j.st, p: j.p || 0, v: j.m?.v || 0, msg: j.msg || '',
    // Penanda cadangan galeri: halaman lain perlu tahu foto mana yang sedang dicadangkan, supaya tidak diantrekan dua kali
    ...(j.bk ? { bk: 1, gk: j.gk, gname: j.gname, album: j.album } : {}),
  }));
}

/**
 * Masukkan/perbarui transfer milik halaman lain `id` ke daftar `jobs` (di tempat).
 * `gone` = jobId yang sudah disingkirkan pengguna dari daftar. Mengembalikan jumlah transfer
 * yang baru saja selesai berhasil (supaya daftar Drive dimuat ulang).
 */
export function mergeRemote(jobs, id, list, gone = new Set()) {
  let fin = 0;
  const seen = new Set();
  for (const r of list || []) {
    if (!r?.jobId || gone.has(r.jobId)) continue;
    seen.add(r.jobId);
    let j = jobs.find((x) => x.remote === id && x.jobId === r.jobId);
    if (!j) {
      j = { remote: id, jobId: r.jobId, f: null, m: {} };
      jobs.push(j);
    } else if (j.st !== 'ok' && r.st === 'ok') fin++;
    Object.assign(j, { type: r.type, name: r.name, size: r.size, dest: r.dest, st: r.st, p: r.p, msg: r.msg });
    if (r.bk) Object.assign(j, { bk: 1, gk: r.gk, gname: r.gname, album: r.album });
    j.m = { t: 0, b: (r.p || 0) * (r.size || 0), v: r.v || 0 };
  }
  for (let i = jobs.length - 1; i >= 0; i--) if (jobs[i].remote === id && !seen.has(jobs[i].jobId)) jobs.splice(i, 1);
  return fin;
}

/**
 * Pasangkan upload yang terhenti dengan file yang berhasil dibuka lagi (urutan sama).
 * ok: [job, file] yang bisa dilanjutkan; drop: file yang tidak cocok (ukuran beda / sudah ada).
 */
export function matchReopened(todo, files) {
  const ok = [], drop = [];
  todo.forEach((j, i) => {
    const f = files[i];
    if (!f) return;
    if (f.size !== j.size || j.st !== 'lost' || j.f) drop.push(f);
    else ok.push([j, f]);
  });
  return { ok, drop };
}

/**
 * Catatan file sumber per upload yang belum selesai (id item -> { uri, name, size }), supaya
 * "Lanjutkan upload" bisa membuka file yang sama lagi tanpa memilih ulang. Paling banyak `max`
 * catatan; yang paling lama dibuang dan uri-nya dikembalikan di `dropped` untuk dilepas.
 */
export function srcPut(map, id, v, max = 40) {
  const m = { ...(map || {}) };
  const dropped = [];
  const old = m[id];
  delete m[id];
  if (old?.uri && (!v || old.uri !== v.uri)) dropped.push(old.uri);
  if (v) m[id] = { ...v, at: Date.now() };
  const ids = Object.keys(m).sort((a, b) => (m[a].at || 0) - (m[b].at || 0));
  while (ids.length > max) {
    const k = ids.shift();
    if (m[k]?.uri) dropped.push(m[k].uri);
    delete m[k];
  }
  // uri yang masih dipakai catatan lain jangan dilepas
  const used = new Set(Object.values(m).map((x) => x.uri));
  return { map: m, dropped: [...new Set(dropped)].filter((u) => !used.has(u)) };
}

/**
 * Catatan upload yang disimpan supaya bisa dilanjutkan setelah aplikasi ditutup atau diperbarui.
 * Tanda cadangan galeri ikut disimpan: tanpa itu, upload galeri yang diambil alih tampak seperti
 * upload biasa dan galeri mengantrekan foto yang sama lagi (jadi dobel di Drive).
 */
export function upRec(j) {
  const r = { jobId: j.jobId, name: j.name, size: j.size, dest: j.dest, resume: j.resume || null, uri: j.f?.uri || j.uri || null, ver: j.ver || null };
  if (j.bk) Object.assign(r, { bk: true, gk: j.gk || null, gname: j.gname || null, album: j.album || null });
  // Dijeda pengguna: setelah aplikasi dibuka lagi tetap dijeda, tidak ikut dilanjutkan otomatis
  if (j.st === 'pause') r.pz = 1;
  return r;
}

/** Job "Terputus" (atau "Dijeda" kalau dijeda pengguna) dari catatan upRec. */
/**
 * Byte yang sudah terkirim menurut catatan lanjut upload: bagian 1,95 GB yang selesai + potongan 512 KB bagian
 * yang sedang jalan ("0-99,101-120"). Dulu hanya bagian utuh, jadi upload satu bagian yang sudah setengah jalan
 * tampil 0% sesudah aplikasi dibuka ulang.
 */
export function sentBytes(resume, size) {
  if (!resume || !size) return 0;
  let n = 0;
  for (const r of String(resume.cur?.done || '').split(',')) {
    if (!r) continue;
    const [x, y] = r.split('-').map(Number);
    if (Number.isFinite(x)) n += (Number.isFinite(y) ? y : x) - x + 1;
  }
  const piece = 1950 * 1024 * 1024;
  const base = (resume.piecesDone || 0) * piece;
  const cur = Math.min(n * 512 * 1024, Math.max(0, Math.min(piece, size - base)));
  return Math.min(size, base + cur);
}
export function fromUpRec(r) {
  const j = { type: 'up', jobId: r.jobId, name: r.name, size: r.size, dest: r.dest, resume: r.resume, uri: r.uri || null, ver: r.ver || null, f: null, st: r.pz ? 'pause' : 'lost', p: r.size ? sentBytes(r.resume, r.size) / r.size : 0 };
  if (r.bk) Object.assign(j, { bk: true, gk: r.gk || null, gname: r.gname || null, album: r.album || null, quiet: true });
  return j;
}
