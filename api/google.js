// Halaman kembali setelah login Google (redirect URI OAuth). Dibuka di browser, bukan dipanggil app.
//   GET /api/google?code=…&state=…   simpan login sebagai secret GitHub, tampilkan hasil
//   GET /api/google?error=…          login dibatalkan
// Token tidak pernah ditampilkan atau dicatat; hanya email akun yang ditunjukkan sebagai konfirmasi.
import { checkState, configured, exchange, secretValue, driveUser, SCOPE, SECRET_NAME } from './_google.js';
import { setSecret } from './transfer.js';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function page(res, status, title, text) {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.status(status).send(`<!doctype html><html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} · Awanku Drive</title>
<style>body{font-family:system-ui,sans-serif;background:#0b1020;color:#e8ecf6;display:grid;place-items:center;min-height:100vh;margin:0;padding:24px;box-sizing:border-box}main{max-width:420px;background:#141b31;border-radius:16px;padding:28px}h1{font-size:20px;margin:0 0 12px}p{line-height:1.5;color:#b8c0d8;margin:0}</style>
</head><body><main><h1>${esc(title)}</h1><p>${text}</p></main></body></html>`);
}

export default async function handler(req, res) {
  const q = req.query || {};
  if (q.error) return page(res, 200, 'Login Google dibatalkan', 'Tidak ada yang diubah. Kamu bisa menutup halaman ini dan mencoba lagi dari aplikasi.');
  if (!configured()) return page(res, 503, 'Login Google belum diatur', 'GOOGLE_CLIENT_ID dan GOOGLE_CLIENT_SECRET belum dipasang di Vercel.');
  if (!checkState(q.state, process.env.AWK_TRANSFER_KEY || '')) return page(res, 400, 'Tautan login kedaluwarsa', 'Buka lagi dari aplikasi: Pindah dari link, Pengaturan server, Sambungkan Google.');
  if (!q.code) return page(res, 400, 'Login Google tidak lengkap', 'Coba lagi dari aplikasi.');
  try {
    const t = await exchange(String(q.code));
    if (!t.scope.split(' ').includes(SCOPE)) return page(res, 400, 'Izin Drive belum dicentang', 'Saat login, centang izin untuk melihat file Google Drive, lalu coba lagi dari aplikasi.');
    if (!t.refresh) return page(res, 400, 'Login Google belum lengkap', 'Google tidak memberi izin jangka panjang. Coba lagi dari aplikasi.');
    await setSecret(SECRET_NAME, secretValue(t.refresh));
    const who = await driveUser(t.access);
    return page(res, 200, 'Google tersambung', `${who ? `Server sekarang mengunduh dari Google Drive sebagai <b>${esc(who)}</b>. ` : 'Server sekarang mengunduh dari Google Drive pakai akun kamu. '}Izinnya cuma melihat dan mengunduh, tidak bisa mengubah atau menghapus. Kamu bisa menutup halaman ini dan kembali ke Awanku Drive.`);
  } catch (e) {
    const izin = e.code === 'izin_token';
    return page(res, 502, 'Gagal menyimpan login Google', izin ? 'Token GitHub di Vercel belum punya izin Secrets (Read and write).' : 'Coba lagi dari aplikasi sebentar lagi.');
  }
}
