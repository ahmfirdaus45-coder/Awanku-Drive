// Kabar terjemahan subtitle dari server ("#awksub"): satu pesan teks di channel Drive yang terus diperbarui server
// dan dibaca aplikasi. Seperti catatan pemindahan, tidak pernah dianggap file oleh daftar Drive.
export const SUB_TAG = '#awksub';

export function parseSub(text) {
  const k = (text || '').lastIndexOf(SUB_TAG + ' ');
  if (k < 0) return null;
  try { const s = JSON.parse(text.slice(k + SUB_TAG.length + 1)); return s?.k === 's' ? s : null; } catch { return null; }
}

const cut = (n, max) => { n = String(n || ''); return n.length > max ? n.slice(0, max - 1) + '…' : n; };

export function subText(s) {
  const d = { ...s, k: 's', ...(s.cur ? { cur: { ...s.cur, n: cut(s.cur.n, 120) } } : {}), last: (s.last || []).slice(0, 5).map((x) => ({ ...x, n: cut(x.n, 100) })), why: cut(s.why, 160) };
  return `💬 Subtitle Indonesia · Awanku Drive\n\n${SUB_TAG} ${JSON.stringify(d)}`;
}

const STALE = 12 * 60 * 1000;
const PH = { cek: 'Mengecek', terjemah: 'Menerjemahkan', gambar: 'Membaca subtitle gambar', simpan: 'Menyimpan' };

/** Bahan tampilan: { live, st, label, line, sub, pct, count, parts, last } atau null kalau belum ada kabar. */
export function subView(s, now = Date.now()) {
  if (!s) return null;
  const dead = s.st === 'jalan' && now - (s.upd || 0) > STALE; // server mati tanpa sempat memberi kabar terakhir
  const live = s.st === 'jalan' && !dead;
  const quota = /jatah|kuota|quota/i.test(s.why || '');
  const label = live ? 'Jalan' : s.st === 'selesai' ? 'Selesai' : 'Menunggu';
  let line;
  if (live) line = s.cur?.n ? `${PH[s.cur.ph] || 'Memproses'} ${s.cur.n}` : 'Menyiapkan daftar video';
  else if (s.st === 'selesai') line = 'Semua video yang bisa diterjemahkan sudah dicek';
  else if (quota) line = 'Jatah harian Gemini habis, dilanjutkan otomatis setelah pulih';
  else line = 'Dilanjutkan otomatis saat server menyala lagi';
  const c = live && s.cur?.b > 0 ? s.cur : null;
  const curP = c ? Math.min(1, (c.a || 0) / c.b) : 0;
  // Video yang sedang dikerjakan ikut dihitung sebagian, supaya batangnya bergerak juga di video yang lama
  const pct = s.tot > 0 ? Math.min(1, ((s.i || 0) + curP) / s.tot) : s.st === 'selesai' ? 1 : null;
  return {
    live, st: live ? 'jalan' : s.st === 'selesai' ? 'selesai' : 'antre', label, line, pct,
    count: s.tot > 0 ? `${Math.min(s.i || 0, s.tot)} dari ${s.tot} video` : '',
    sub: c ? `Video ini: ${Math.round(curP * 100)}%` : '',
    parts: { have: s.have || 0, vid: s.vid || 0, done: s.done || 0, none: s.none || 0, failed: s.failed || 0, left: Math.max(0, (s.tot || 0) - (s.i || 0)) },
    last: s.last || [],
  };
}
