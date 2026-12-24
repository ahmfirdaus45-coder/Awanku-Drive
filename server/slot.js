// Jadwal pemindahan yang tertunda karena batas unduhan (dipakai server/transfer.js, diuji di test/).
const MIN = 60 * 1000;
const SLOT_EVERY = 6 * 60 * MIN; // jadwal berkala di transfer.yml: menit ke-23 tiap 6 jam (UTC)
const SLOT_AT = 23 * MIN;
export const EARLY = 15 * MIN; // jadwal boleh mencoba sedikit lebih awal dari waktu tunggu

/** Jadwal berkala pertama pada atau sesudah waktu t (ms). */
export function slotAfter(t) {
  return Math.ceil((t - SLOT_AT) / SLOT_EVERY) * SLOT_EVERY + SLOT_AT;
}
/**
 * Waktu file yang kena batas unduhan benar-benar dicoba lagi: jadwal berkala pertama setelah jeda tunggu,
 * ditambah perkiraan antre GitHub (~10 menit). Sebelumnya aplikasi menampilkan akhir jeda tunggu saja,
 * padahal server baru jalan di jadwal berikutnya (bisa 2-6 jam kemudian).
 */
export function retryShown(raw) {
  return slotAfter(raw - EARLY) + 10 * MIN;
}
/**
 * Catatan yang masih harus menunggu (batas unduhan belum lewat). Kalau sekarang ada login Google tapi
 * file-filenya ditahan waktu server masih mengunduh tanpa login (j.qg kosong), tidak perlu menunggu:
 * batas untuk unduhan tanpa login tidak berlaku untuk akun yang login.
 */
export function stillWaiting(j, now = Date.now(), withLogin = false) {
  if (withLogin && !j.qg) return false;
  const due = j.rr ?? j.ra;
  return !!due && due - EARLY > now;
}

/**
 * Pemutus saat sumber (mis. Google Drive) sedang membatasi unduhan. Run 18 Des 04:33 UTC menghabiskan 1,5 jam
 * menit GitHub Actions hanya untuk menerima "batas unduhan" dari 332 file satu per satu, tiga putaran.
 * Setelah `after` kali berturut-turut kena batas dari sumber yang sama, file berikutnya dari sumber itu langsung
 * ditahan tanpa diminta, kecuali tiap file ke-`probe` yang tetap dicoba untuk melihat apakah batasnya sudah pulih.
 * Satu unduhan yang berhasil menutup pemutus lagi.
 */
export function quotaBreaker({ after = 6, probe = 15 } = {}) {
  const streak = new Map();
  const held = new Map();
  const src = (key) => String(key || '').split(':')[0] || '?';
  return {
    /** true kalau file ini boleh langsung ditahan tanpa diunduh. */
    skip(key) {
      const s = src(key);
      if ((streak.get(s) || 0) < after) return false;
      const n = (held.get(s) || 0) + 1;
      held.set(s, n);
      return n % probe !== 0;
    },
    quota(key) { const s = src(key); streak.set(s, (streak.get(s) || 0) + 1); },
    ok(key) { const s = src(key); streak.delete(s); held.delete(s); },
    open(key) { return (streak.get(src(key)) || 0) >= after; },
  };
}

/**
 * Catatan mana yang boleh dikerjakan run ini. Tiap catatan cukup sekali per run (yang ditahan batas unduhan tetap
 * 'antre', jangan diputar terus), kecuali sudah tuntas (gagal/selesai/batal) lalu ditekan "Coba lagi" di aplikasi:
 * catatannya sama, hanya kembali 'antre'.
 */
export function runQueue({ max = 10 } = {}) {
  const seen = new Map(); // jid -> { n, done }
  return {
    can(j) {
      const s = seen.get(j.jid);
      if (!s) return j.st === 'antre' || j.st === 'jalan';
      return s.done && j.st === 'antre' && s.n < max;
    },
    start(j) { seen.set(j.jid, { n: (seen.get(j.jid)?.n || 0) + 1, done: false }); },
    end(j) { const s = seen.get(j.jid); if (s) s.done = ['gagal', 'selesai', 'batal'].includes(j.st); },
  };
}
