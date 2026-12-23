// Sambungan AniDrive -> Awanku Drive.
//
//   GET /api/anidrive -> { apiId, apiHash }
//
// AniDrive (aplikasi streaming pribadi, domain lain) membaca folder "AniDrive" di Awanku Drive langsung dari
// Telegram di browser, dengan login Telegram miliknya sendiri. Untuk itu AniDrive butuh api_id/api_hash aplikasi
// Telegram yang sama dengan Awanku Drive. Nilai ini memang sudah ikut di kode web Awanku Drive (VITE_TG_API_*),
// jadi tidak ada rahasia baru yang keluar. Hanya domain AniDrive yang diizinkan (CORS), dan tidak ada login, sesi,
// atau token apa pun yang dikirim lewat sini.

// Domain produksi AniDrive sejak 23 Des 2026 (layarku-mocha.vercel.app sudah dilepas dari project AniDrive, jadi tidak diizinkan lagi)
// + alamat preview Vercel project AniDrive.
const ALLOW = [/^https:\/\/layarku-ani-drive\.vercel\.app$/, /^https:\/\/layarku-[a-z0-9-]+-ani-drive\.vercel\.app$/];

/** Origin AniDrive yang boleh membaca konfigurasi. */
export function allowedOrigin(o) {
  const s = String(o || '');
  return ALLOW.some((re) => re.test(s));
}

export function config(env = process.env) {
  const apiId = Number(env.VITE_TG_API_ID || env.TG_API_ID || 0);
  const apiHash = String(env.VITE_TG_API_HASH || env.TG_API_HASH || '');
  return apiId && /^[0-9a-f]{32}$/i.test(apiHash) ? { apiId, apiHash } : null;
}

export default function handler(req, res) {
  const origin = req.headers.origin || '';
  res.setHeader('Vary', 'Origin');
  res.setHeader('Cache-Control', 'no-store');
  if (!allowedOrigin(origin)) return res.status(403).json({ error: 'origin_ditolak' });
  res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Access-Control-Allow-Methods', 'GET');
  if (req.method === 'OPTIONS') return res.status(204).end();
  const c = config();
  if (!c) return res.status(503).json({ error: 'api_telegram_belum_diatur' });
  return res.status(200).json(c);
}
