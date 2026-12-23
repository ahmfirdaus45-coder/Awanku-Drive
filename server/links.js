// Kenali jenis link yang ditempel, dan cara mengunduhnya di server.
// Dipakai di workflow GitHub Actions (server/transfer.js) dan di api/transfer.js (cek sebelum dikirim).

/**
 * Ambil link untuk satu pemindahan: paling banyak `max`, dan totalnya muat di catatan Telegram (batas 4096 karakter,
 * ada ruang untuk kemajuan). Sisanya dikembalikan supaya bisa dikirim sebagai pemindahan berikutnya, bukan dibuang.
 */
export function takeBatch(links, { max = 20, chars = 2600 } = {}) {
  const take = [];
  let len = 0;
  for (const u of links) {
    if (take.length >= max || (take.length && len + u.length + 3 > chars)) break;
    take.push(u);
    len += u.length + 3;
  }
  return { take, rest: links.slice(take.length) };
}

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
 * kind: gdrive | gdrive-folder | onedrive | sharepoint | mega | acefile | mediafire | mediafire-folder | direct (Dropbox & Pixeldrain diubah jadi link langsung)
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
    // resourcekey: file lama yang dibagikan lewat link perlu kunci ini, kalau tidak Google menjawab "tidak ditemukan"
    const rk = u.searchParams.get('resourcekey');
    if (id && /^[\w-]{10,}$/.test(id)) return { kind: 'gdrive', url: `https://drive.google.com/uc?id=${id}${rk && /^[\w-]+$/.test(rk) ? `&resourcekey=${rk}` : ''}`, label: 'Google Drive' };
    return null;
  }
  if (host === '1drv.ms' || host === 'onedrive.live.com' || host === 'my.microsoftpersonalcontent.com') {
    return { kind: 'onedrive', url: u.href, label: 'OneDrive' };
  }
  if (host.endsWith('.sharepoint.com')) {
    // OneDrive kantor/kampus (SharePoint). Link "siapa saja yang punya link" dibuka sebagai tamu (cookie tamu),
    // lalu isinya dibaca lewat API SharePoint. Link yang perlu login ditolak dengan pesan jelas.
    return { kind: 'sharepoint', url: u.href, label: 'OneDrive kampus/kantor', ms: true };
  }
  if (host === 'mega.nz' || host === 'mega.co.nz') {
    // Kunci ada di bagian # (tidak pernah dikirim ke server Mega oleh browser, tapi dipakai megadl)
    if (!u.hash || u.hash.length < 10) return null;
    return { kind: 'mega', url: u.href, label: /\/folder\//.test(u.pathname) || /^#F!/.test(u.hash) ? 'Mega (folder)' : 'Mega' };
  }
  if (host === 'acefile.co' || host.endsWith('.acefile.co')) {
    // Acefile cuma pembungkus: isinya file Google Drive. ID Drive-nya dibaca dari halaman Acefile di server.
    const id = /^\/(?:f|player|download)\/(\w+)/.exec(u.pathname)?.[1];
    if (id) return { kind: 'acefile', url: `https://acefile.co/f/${id}`, label: 'Acefile' };
    return null;
  }
  if (host === 'mediafire.com' || host.endsWith('.mediafire.com')) {
    if (/^download\d*\./.test(host)) return { kind: 'direct', url: u.href, label: 'MediaFire' };
    if (/^\/(?:file|file_premium|view|download)\//.test(u.pathname) || /^\/\?\w+$/.test(u.pathname + u.search)) return { kind: 'mediafire', url: u.href, label: 'MediaFire' };
    if (/^\/folder\//.test(u.pathname)) return { kind: 'mediafire-folder', url: u.href, label: 'MediaFire (folder)' };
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
