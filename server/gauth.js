// Token akses Google Drive untuk server pemindahan, dari secret AWK_GOOGLE_AUTH ({ c, s, r }).
// Izin hanya baca Drive (drive.readonly). Token akses berlaku sekitar 1 jam dan diperbarui otomatis.
// Token tidak pernah dicatat: di GitHub Actions setiap token baru juga disamarkan dari log (::add-mask::).

/**
 * @returns {null | (() => Promise<string|null>)} fungsi pemberi token (null kalau login Google belum disambungkan).
 * Kalau login dicabut/kedaluwarsa, fungsi mengembalikan null (server memakai cara lama) dan mencatat sekali.
 */
export function googleAuth(raw, { fetch: f = fetch, log = console.log, mask = !!process.env.GITHUB_ACTIONS, now = () => Date.now() } = {}) {
  let cfg;
  try { cfg = JSON.parse(raw || ''); } catch { return null; }
  if (!cfg?.c || !cfg?.s || !cfg?.r) return null;
  let tok = null, exp = 0, dead = false, pending = null;

  async function refresh() {
    const r = await f('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: cfg.c, client_secret: cfg.s, refresh_token: cfg.r, grant_type: 'refresh_token' }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.access_token) {
      if (j.error === 'invalid_grant' || j.error === 'invalid_client' || j.error === 'unauthorized_client') {
        dead = true;
        log('Login Google di server tidak berlaku lagi (dicabut atau kedaluwarsa). Sambungkan ulang dari aplikasi; sementara memakai cara tanpa login.');
        return null;
      }
      throw new Error(`Token Google gagal diperbarui (${j.error || r.status})`);
    }
    if (mask) console.log(`::add-mask::${j.access_token}`);
    tok = j.access_token;
    exp = now() + Math.max(60, Number(j.expires_in || 3600) - 300) * 1000; // diperbarui 5 menit sebelum habis
    return tok;
  }

  const get = async () => {
    if (dead) return null;
    if (tok && now() < exp) return tok;
    pending ||= refresh().finally(() => { pending = null; });
    try { return await pending; } catch (e) { log(e.message); return null; }
  };
  get.dead = () => dead;
  get.fresh = () => { exp = 0; return get(); }; // paksa token baru (mis. setelah 401)
  return get;
}
