// Penghubung aplikasi -> /api/translate (Vercel AI Gateway) untuk terjemahan subtitel otomatis.
// Bagian murni (urai, potong, susun file) ada di subtr.js.
import { transferKey, serverBase } from './pindah.js';
import { translateCues } from './subtr.js';

const ERR = {
  kunci_belum_diatur: 'Terjemahan subtitle butuh kunci pemindahan di Vercel (AWK_TRANSFER_KEY), sama seperti fitur Tambah dari link.',
  kunci_salah: 'Kunci di app ini beda dengan AWK_TRANSFER_KEY di Vercel, jadi subtitle belum bisa diterjemahkan.',
  ai_belum_aktif: 'AI Gateway Vercel belum aktif untuk proyek ini, jadi subtitle belum bisa diterjemahkan.',
  ai_ditolak: 'AI Gateway Vercel menolak permintaan terjemahan (kredit gratis bulan ini mungkin habis).',
  sibuk: 'Server terjemahan sedang sibuk. Coba buka videonya lagi sebentar lagi.',
};
export const trErrText = (e) => ERR[e?.code] || (e?.code === 'jaringan' ? 'Server terjemahan tidak bisa dihubungi. Cek internet.' : 'Subtitle gagal diterjemahkan.');

const wait = (ms, signal) => new Promise((ok, no) => {
  const t = setTimeout(ok, ms);
  signal?.addEventListener('abort', () => { clearTimeout(t); no(new Error('CANCELLED')); }, { once: true });
});

async function callApi(body, signal) {
  for (let attempt = 0; ; attempt++) {
    let r;
    try {
      r = await fetch(`${serverBase}/api/translate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Awk-Key': transferKey() },
        body: JSON.stringify(body),
        signal,
      });
    } catch (e) {
      if (signal?.aborted) throw new Error('CANCELLED');
      if (attempt < 2) { await wait(2000 * (attempt + 1), signal); continue; }
      throw Object.assign(new Error('jaringan'), { code: 'jaringan' });
    }
    const j = await r.json().catch(() => ({}));
    if (r.ok) return j;
    // Paket gratis AI Gateway membatasi permintaan per menit: tunggu lalu ulangi
    if ((r.status === 429 || r.status >= 500) && attempt < 4 && j.error !== 'ai_ditolak' && j.error !== 'ai_belum_aktif') {
      await wait(3000 * (attempt + 1), signal);
      continue;
    }
    throw Object.assign(new Error(j.error || `HTTP ${r.status}`), { code: j.error || 'http' });
  }
}

/** Terjemahkan isi subtitel `src` ({ text, ext }) ke Indonesia lewat server. Lihat translateCues. */
export function translateSub(src, { title = '', onProg, signal } = {}) {
  return translateCues(src, (body) => callApi(body, signal), { title, onProg });
}
