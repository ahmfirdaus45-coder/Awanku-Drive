// Kenali jenis link yang ditempel, dan cara mengunduhnya di server.
// Dipakai di workflow GitHub Actions (server/transfer.js) dan di api/transfer.js (cek sebelum dikirim).

/** Pecah teks tempelan jadi daftar link unik (satu per baris / dipisah spasi). */
export function splitLinks(text, max = 20) {
  const out = [];
  for (const raw of String(text || '').split(/[\s]+/)) {
    const s = raw.trim().replace(/^[<("']+|[>)"',.]+$/g, '');
    if (!/^https?:\/\//i.test(s)) continue;
    if (!out.includes(s)) out.push(s);
    if (out.length >= max) break;
  }
  return out;
}

/**
 * Jenis link -> { kind, url, label }.
 * kind: gdrive | gdrive-folder | onedrive | mega | direct (Dropbox & Pixeldrain diubah jadi link langsung)
 */
export function classify(input) {
  let u;
  try { u = new URL(String(input).trim()); } catch { return null; }
  if (!/^https?:$/.test(u.protocol)) return null;
  const host = u.hostname.toLowerCase().replace(/^www\./, '');

  if (host === 'drive.google.com' || host === 'docs.google.com' || host === 'drive.usercontent.google.com') {
    const folder = /\/folders\/([\w-]{10,})/.exec(u.pathname);
    if (folder) return { kind: 'gdrive-folder', url: `https://drive.google.com/drive/folders/${folder[1]}`, label: 'Google Drive (folder)' };
    const id = /\/d\/([\w-]{10,})/.exec(u.pathname)?.[1] || u.searchParams.get('id');
    if (id && /^[\w-]{10,}$/.test(id)) return { kind: 'gdrive', url: `https://drive.google.com/uc?id=${id}`, label: 'Google Drive' };
    return null;
  }
  if (host === '1drv.ms' || host === 'onedrive.live.com' || host === 'my.microsoftpersonalcontent.com') {
    return { kind: 'onedrive', url: u.href, label: 'OneDrive' };
  }
  if (host.endsWith('.sharepoint.com')) {
    // OneDrive kantor/kampus (SharePoint). Link "siapa saja yang punya link" bisa diunduh langsung dengan download=1;
    // link biasa (/r/ atau tanpa token) butuh login akun kampus dan akan ditolak dengan pesan jelas.
    u.searchParams.delete('web');
    u.searchParams.set('download', '1');
    return { kind: 'direct', url: u.href, label: 'OneDrive kampus/kantor', ms: true };
  }
  if (host === 'mega.nz' || host === 'mega.co.nz') {
    // Kunci ada di bagian # (tidak pernah dikirim ke server Mega oleh browser, tapi dipakai megadl)
    if (!u.hash || u.hash.length < 10) return null;
    return { kind: 'mega', url: u.href, label: /\/folder\//.test(u.pathname) || /^#F!/.test(u.hash) ? 'Mega (folder)' : 'Mega' };
  }
  if (host === 'dropbox.com' || host.endsWith('.dropbox.com')) {
    u.searchParams.delete('dl');
    u.searchParams.set('dl', '1');
    return { kind: 'direct', url: u.href, label: 'Dropbox' };
  }
  if (host === 'pixeldrain.com' || host === 'pixeldra.in') {
    const id = /^\/(?:u|api\/file)\/([\w-]+)/.exec(u.pathname)?.[1];
    if (id) return { kind: 'direct', url: `https://pixeldrain.com/api/file/${id}?download`, label: 'Pixeldrain' };
  }
  return { kind: 'direct', url: u.href, label: host };
}

/** Teks singkat untuk ditampilkan (tanpa bagian kunci/token). */
export function shortLink(input, max = 60) {
  try {
    const u = new URL(input);
    const s = u.hostname.replace(/^www\./, '') + u.pathname;
    return s.length > max ? s.slice(0, max - 1) + '…' : s;
  } catch {
    return String(input).slice(0, max);
  }
}

/** Nama file aman untuk disk (dipakai saat nama dari server tidak ada). */
export function nameFromUrl(input) {
  try {
    const last = decodeURIComponent(new URL(input).pathname.split('/').filter(Boolean).pop() || '');
    const n = last.replace(/[\\/:*?"<>|\x00-\x1f]+/g, '_').trim();
    return n && n !== 'download' ? n.slice(0, 180) : '';
  } catch {
    return '';
  }
}
