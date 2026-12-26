// Kecepatan & sisa waktu transfer, dihaluskan supaya angka tidak melompat-lompat.

/** Catat kemajuan baru (byte selesai) pada objek meter. now dalam ms. */
export function tick(m, bytes, now = Date.now()) {
  if (m.t == null || bytes < m.b) { m.t = now; m.b = bytes; m.v = 0; return m; }
  const dt = now - m.t;
  if (dt < 700) return m; // tunggu cukup lama supaya sampel berarti
  const inst = ((bytes - m.b) * 1000) / dt;
  m.v = m.v ? m.v * 0.7 + inst * 0.3 : inst;
  m.t = now;
  m.b = bytes;
  return m;
}

/** "3 dtk", "4 mnt", "1 jam 5 mnt" */
export function dur(sec) {
  sec = Math.max(1, Math.round(sec));
  if (sec < 60) return `${sec} dtk`;
  const m = Math.round(sec / 60);
  if (m < 60) return `${m} mnt`;
  const h = Math.floor(m / 60);
  return `${h} jam${m % 60 ? ` ${m % 60} mnt` : ''}`;
}

/** Teks kecepatan + sisa waktu, atau '' bila belum ada data. fmt = pemformat ukuran. */
// Tanpa kemajuan selama ini (menunggu batas laju Telegram, sinyal hilang), kecepatan lama tidak ditampilkan lagi
const STALE_MS = 10000;
const stale = (m, now) => m.t != null && now - m.t > STALE_MS;
export function rateText(m, total, fmt, now = Date.now()) {
  if (!m || !m.v || m.v < 1 || stale(m, now)) return '';
  const left = Math.max(0, total - m.b);
  return `${fmt(m.v)}/dtk · sisa ${dur(left / m.v)}`;
}

/**
 * Ringkasan semua transfer yang berjalan: persen gabungan, byte, dan kecepatan total.
 * run = daftar job aktif ({ st, p, size, m }).
 */
export function overall(run, now = Date.now()) {
  let tot = 0, done = 0, v = 0;
  for (const j of run) {
    const s = j.size || 0;
    tot += s;
    done += Math.min(1, Math.max(0, j.p || 0)) * s;
    if (j.st === 'go' && j.m?.v > 0 && !stale(j.m, now)) v += j.m.v;
  }
  return { pct: tot ? Math.min(100, Math.floor((done / tot) * 100)) : 0, done, tot, v };
}

/** Teks gabungan, mis. "45% · 1,2 MB/dtk · sisa 3 mnt". */
export function overallText(o, fmt) {
  let s = `${o.pct}%`;
  if (o.v >= 1) s += ` · ${fmt(o.v)}/dtk · sisa ${dur(Math.max(0, o.tot - o.done) / o.v)}`;
  return s;
}
