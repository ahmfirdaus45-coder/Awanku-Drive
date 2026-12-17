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
export function jobView(j, now = Date.now()) {
  const pct = j.bt > 0 ? Math.min(1, j.bd / j.bt) : j.ft > 0 ? Math.min(1, j.fd / j.ft) : null;
  const files = j.ft ? `${j.fd + (j.sk || 0)}/${j.ft} file` : '';
  const stale = j.st === 'jalan' && j.upd && now - j.upd > 15 * 60 * 1000;
  let line = '';
  if (j.st === 'antre') line = 'Menunggu giliran di server';
  else if (j.st === 'jalan') {
    if (stale) line = 'Menunggu server melanjutkan';
    else if (j.cur?.ph === 'tunggu') line = j.cur.n || 'Menunggu batas Google atau Telegram';
    else if (j.cur?.n) line = `${j.cur.ph === 'unduh' ? 'Mengambil' : 'Mengunggah'} ${j.cur.n}`;
    else line = 'Menyiapkan daftar file';
  } else if (j.st === 'selesai') line = (j.nf || j.er?.length) ? `Selesai, ${j.nf || j.er.length} gagal` : 'Selesai';
  else if (j.st === 'gagal') line = j.er?.[0]?.e || 'Gagal';
  else if (j.st === 'batal') line = 'Dibatalkan';
  return { pct, files, line, stale, speed: j.st === 'jalan' && !stale ? j.cur?.v || 0 : 0 };
}
