// Catatan pemindahan dari link ("#awkjob"): satu pesan teks di channel Drive per pemindahan.
// Dipakai bersama oleh server (GitHub Actions) dan aplikasi. Tidak memakai tag #awkdrive, jadi tidak
// pernah dianggap file atau folder oleh daftar Drive.
export const JOB_TAG = '#awkjob';

export function parseJob(text) {
  const k = (text || '').lastIndexOf(JOB_TAG + ' ');
  if (k < 0) return null;
  try {
    const j = JSON.parse(text.slice(k + JOB_TAG.length + 1));
    return j && j.k === 'j' && j.jid ? j : null;
  } catch {
    return null;
  }
}

export const ST_TEXT = { antre: '⏳ Antre', jalan: '🔄 Berjalan', selesai: '✅ Selesai', gagal: '⚠️ Gagal', batal: '⛔ Dibatalkan' };

/** Teks pesan catatan pemindahan. JSON dipangkas supaya muat di batas 4096 karakter. */
export function jobText(j) {
  const data = { ...j };
  const head = () => `${ST_TEXT[data.st] || data.st} · Pemindahan Awanku Drive\n${String(data.n || '').slice(0, 80)}\n\n${JOB_TAG} `;
  let s = head() + JSON.stringify(data);
  while (s.length > 4000 && data.ax?.length) { data.ax = data.ax.slice(Math.ceil(data.ax.length / 4)); s = head() + JSON.stringify(data); } // arsip terlama cukup dicek ulang
  while (s.length > 4000 && data.er?.length) { data.er = data.er.slice(0, -1); s = head() + JSON.stringify(data); }
  if (s.length > 4000 && data.cur?.n) { data.cur = { ...data.cur, n: data.cur.n.slice(0, 60) }; s = head() + JSON.stringify(data); }
  if (s.length > 4000 && data.links?.length > 1) { data.links = data.links.slice(0, 5); s = head() + JSON.stringify(data); }
  return s;
}

/** Catatan baru untuk sejumlah link. */
export function newJob({ links, name, parent, where }) {
  const jid = Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  return {
    k: 'j', jid, st: 'antre', n: String(name || '').slice(0, 120) || (links.length === 1 ? 'Pemindahan dari link' : `${links.length} link`),
    name: String(name || '').trim().slice(0, 200), p: parent || 'root', where: String(where || '').slice(0, 80), links,
    ft: 0, fd: 0, bt: 0, bd: 0, sk: 0, er: [], t: Date.now(),
  };
}

/** Ringkasan untuk tampilan: persen (0-1 atau null), teks utama dan teks kecil. */
/**
 * Tampilan satu pemindahan. runStart: waktu mulai run server yang sedang jalan (ms), kalau ada. Selama run baru
 * belum mengirim kabar (catatan lebih lama dari runStart), isi kartu dari run sebelumnya tidak dipakai.
 */
export function jobView(j, now = Date.now(), runStart = 0) {
  const boot = j.st === 'jalan' && runStart > 0 && !(j.ra > now) && (!j.upd || j.upd < runStart - 5000);
  if (boot) j = { ...j, cur: null, v: 0 };
  // Di antara kabar dari server (tiap ~10 dtk, kadang lebih lama kalau Telegram minta jeda), byte file yang
  // sedang diunggah diperkirakan dari kecepatan terakhir supaya angka & bar tetap bergerak.
  const sinceUpd = j.upd ? Math.max(0, now - j.upd) : 0;
  const ext = j.st === 'jalan' && j.cur?.ph === 'unggah' && j.v > 0 && sinceUpd < 90 * 1000 ? (j.v * sinceUpd) / 1000 : 0;
  const curB = j.cur?.s ? Math.min((j.cur.b || 0) + ext, j.cur.s) : j.cur?.b || 0;
  const upB = j.st === 'jalan' && j.cur?.ph === 'unggah' ? curB : 0;
  const pct = j.bt > 0 ? Math.min(1, ((j.bd || 0) + upB) / j.bt) : j.ft > 0 ? Math.min(1, j.fd / j.ft) : null;
  // File yang sudah diproses: masuk, dilewati, ditahan batas unduhan, atau gagal di putaran ini
  const seen = (j.fd || 0) + (j.sk || 0) + (j.st === 'jalan' ? (j.nq || 0) + (j.nx || 0) : 0);
  const files = j.ft ? `${Math.min(seen, j.ft)}/${j.ft} file diproses` : '';
  // Menunggu batas unduhan (ra = waktu dicoba lagi) bukan berarti server macet
  const stale = j.st === 'jalan' && j.upd && now - j.upd > 15 * 60 * 1000 && !(j.ra > now);
  let line = '';
  if (j.st === 'antre') line = 'Menunggu giliran di server';
  else if (j.st === 'jalan') {
    if (boot) line = 'Server baru menyala dan sedang bersiap, sebentar lagi lanjut';
    else if (stale) line = 'Menunggu server melanjutkan';
    else if (j.cur?.ph === 'baca') line = j.cur.n || 'Membaca isi link';
    else if (j.cur?.ph === 'tunggu') line = j.cur.n || 'Menunggu batas Google atau Telegram';
    else if (j.cur?.n) line = `${j.cur.ph === 'unduh' ? 'Mengambil' : 'Mengunggah'} ${j.cur.n}`;
    else line = 'Menyiapkan daftar file';
  } else if (j.st === 'selesai') line = (j.nf || j.er?.length) ? `Selesai, ${j.nf || j.er.length} gagal` : 'Selesai';
  else if (j.st === 'gagal') line = j.er?.[0]?.e || 'Gagal';
  else if (j.st === 'batal') line = 'Dibatalkan';
  // Kecepatan & sisa waktu dari rata-rata beberapa menit terakhir yang dihitung server (`v`), bukan sejak mulai
  // (waktu menunggu/macet di awal bikin perkiraan jadi ratusan hari)
  const live = j.st === 'jalan' && !stale && !boot && j.cur?.ph !== 'tunggu' && j.cur?.ph !== 'baca';
  const speed = live ? j.v || j.cur?.v || 0 : 0;
  // File yang sedang diproses: berapa yang sudah lewat dari ukurannya
  const cur = j.st === 'jalan' && j.cur?.s > 0 && j.cur.ph !== 'tunggu' && j.cur.ph !== 'baca'
    ? { b: Math.round(curB), s: j.cur.s, pct: Math.min(1, curB / j.cur.s) } : null;
  let eta = 0;
  if (live && j.v > 0 && j.bt > 0) {
    const doneB = (j.bd || 0) + (j.cur?.ph === 'unggah' ? cur?.b || 0 : 0);
    eta = Math.max(0, Math.round((j.bt - doneB) / j.v));
  }
  // Rincian: sudah masuk, ditahan batas unduhan (dicoba lagi otomatis), gagal, dilewati, sisa
  let parts = null;
  if (j.ft) {
    const ok = j.fd || 0, held = j.nq || 0, fail = j.st === 'jalan' ? j.nx || 0 : j.nf || 0, skip = j.sk || 0;
    parts = { ok, okB: j.bd || 0, held, heldAt: held && j.ra > now ? j.ra : 0, fail, skip, left: Math.max(0, j.ft - ok - held - fail - skip) };
  }
  return { pct, files, line, stale, speed, cur, eta, boot, parts };
}

/**
 * Semua pemindahan yang belum selesai sedang menunggu batas unduhan, waktunya sudah lewat, dan server tidak
 * memberi kabar lagi (jadwal berkala GitHub kadang telat atau terlewat). Saat aplikasi dibuka, server bisa
 * dijalankan langsung tanpa menunggu jadwal berikutnya.
 */
export function overdueWait(jobs, now = Date.now()) {
  const act = (jobs || []).filter((j) => j.st === 'antre' || j.st === 'jalan');
  return act.length > 0 && act.every((j) => j.st === 'jalan' && j.ra > 0 && now > j.ra + 15 * 60 * 1000 && (!j.upd || now - j.upd > 15 * 60 * 1000));
}

/** Sisa waktu yang mudah dibaca: "sekitar 3 jam 20 menit". */
export function etaText(sec) {
  if (!(sec > 0)) return '';
  if (sec < 60) return 'kurang dari 1 menit lagi';
  const m = Math.round(sec / 60);
  if (m < 60) return `sekitar ${m} menit lagi`;
  const h = Math.floor(m / 60), r = m % 60;
  if (h < 48) return `sekitar ${h} jam${r ? ` ${r} menit` : ''} lagi`;
  return `sekitar ${Math.round(h / 24)} hari lagi`;
}
