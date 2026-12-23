// Info pembaruan APK untuk fitur "Update dari dalam aplikasi".
// Repo GitHub-nya privat, jadi aplikasi tidak bisa membaca halaman Releases langsung.
// Fungsi ini membacanya di server memakai token yang hanya tersimpan di Vercel (env AWK_GITHUB_TOKEN),
// lalu memberi aplikasi:
//   GET /api/update        -> { version, code, notes, date, size }
//   GET /api/update?dl=1   -> dialihkan ke alamat unduhan APK sementara dari GitHub (berlaku beberapa menit)
// Tidak ada token atau rahasia apa pun yang ikut ke dalam APK.

const REPO = process.env.AWK_GITHUB_REPO || 'ahmfirdaus45-coder/awanku-drive';
const ASSET = 'AwankuDrive.apk';

/** Ambil data yang dibutuhkan aplikasi dari satu rilis GitHub. null kalau rilisnya tidak cocok. */
export function pickRelease(rel) {
  const m = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(String(rel?.tag_name || ''));
  const asset = (rel?.assets || []).find((a) => a.name === ASSET);
  if (!m || !asset || rel.draft || rel.prerelease) return null;
  return {
    version: `${+m[1]}.${+m[2]}.${+m[3]}`,
    code: +m[3], // versionCode APK = nomor build = angka terakhir versi
    notes: cleanNotes(rel.body),
    date: rel.published_at || null,
    size: asset.size || null,
    assetId: asset.id,
  };
}

/** Catatan rilis yang enak dibaca: buang kalimat otomatis lama, batasi panjang. */
export function cleanNotes(body) {
  const t = String(body || '')
    .replace(/APK otomatis dari commit [0-9a-f]{7,40}\.?/gi, '')
    .replace(/Unduh AwankuDrive\.apk lalu pasang di HP\.?/gi, '')
    .replace(/\r/g, '')
    .replace(/^[ \t]*co-authored-by:.*$/gim, '')
    .replace(/^[ \t]*\*[ \t]+/gm, '- ')
    .replace(/ \(#\d+\)$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return t.length > 600 ? t.slice(0, 597).trimEnd() + '…' : t;
}

async function gh(path, token, extra = {}) {
  return fetch(`https://api.github.com/repos/${REPO}${path}`, {
    ...extra,
    headers: {
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'awanku-drive-update',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(extra.headers || {}),
    },
  });
}

// Endpoint ini terbuka tanpa kunci: hasil GitHub disimpan sebentar di memori instance, supaya permintaan beruntun
// (atau alamat dengan ?x=... yang melewati cache CDN) tidak menghabiskan batas pemakaian token GitHub.
const TTL = 60 * 1000;
let relCache = null; // { at, info }
let dlCache = null; // { at, assetId, loc }
async function latest(token) {
  if (relCache && Date.now() - relCache.at < TTL) return relCache;
  const r = await gh('/releases/latest', token);
  if (r.status === 401 || r.status === 403 || r.status === 404) return { denied: true };
  if (!r.ok) throw new Error(`GitHub ${r.status}`);
  relCache = { at: Date.now(), info: pickRelease(await r.json()) };
  return relCache;
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'GET') return res.status(405).json({ error: 'method' });

  const token = process.env.AWK_GITHUB_TOKEN || '';
  try {
    const rel = await latest(token);
    if (rel.denied) {
      res.setHeader('Cache-Control', 'no-store');
      return res.status(503).json({ error: token ? 'token_ditolak' : 'belum_diatur' });
    }
    const { info } = rel;
    if (!info) return res.status(404).json({ error: 'tidak_ada_apk' });

    const dl = req.query?.dl ?? new URL(req.url, 'http://x').searchParams.get('dl');
    if (dl === '1') {
      // GitHub membalas dengan alamat unduhan bertanda tangan yang berlaku sebentar (beberapa menit; dipakai ulang 1 menit).
      if (dlCache && dlCache.assetId === info.assetId && Date.now() - dlCache.at < TTL) {
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('Location', dlCache.loc);
        return res.status(302).end();
      }
      const a = await gh(`/releases/assets/${info.assetId}`, token, { headers: { Accept: 'application/octet-stream' }, redirect: 'manual' });
      const loc = a.headers.get('location');
      if (a.status >= 300 && a.status < 400 && loc) {
        dlCache = { at: Date.now(), assetId: info.assetId, loc };
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('Location', loc);
        return res.status(302).end();
      }
      throw new Error(`Aset ${a.status}`);
    }
    const { assetId, ...pub } = info;
    res.setHeader('Cache-Control', 'public, s-maxage=60, stale-while-revalidate=300');
    return res.status(200).json(pub);
  } catch (e) {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(502).json({ error: 'gagal', detail: String(e?.message || e).slice(0, 200) });
  }
}
