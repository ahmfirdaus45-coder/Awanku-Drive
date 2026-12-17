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
export function rateText(m, total, fmt) {
  if (!m || !m.v || m.v < 1) return '';
  const left = Math.max(0, total - m.b);
  return `${fmt(m.v)}/dtk · sisa ${dur(left / m.v)}`;
}
