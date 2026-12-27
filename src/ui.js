export const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const P = {
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3a14 14 0 0 1 0 18a14 14 0 0 1 0-18"/>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1"/>',
  file: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/>',
  doc: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/><path d="m8.5 12 1.2 5 1.6-4 1.6 4 1.2-5"/>',
  sheet: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/><rect x="8" y="11.5" width="8" height="6" rx=".6"/><path d="M8 14.5h8M12 11.5v6"/>',
  slide: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/><rect x="8" y="11.5" width="8" height="5.5" rx=".6"/><path d="M10.5 13l2.5 1.25-2.5 1.25z"/>',
  code: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/><path d="m10 12-2 2.5 2 2.5M14 12l2 2.5-2 2.5"/>',
  apk: '<rect x="6" y="3" width="12" height="18" rx="2.5"/><path d="M10.5 18h3"/><path d="M9.5 9.5a2.5 2.5 0 0 1 5 0V12h-5z"/><path d="M9.8 7.4 9 6.4M14.2 7.4l.8-1"/>',
  image: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="m21 16-5-5-9 9"/>',
  video: '<rect x="3" y="5" width="13" height="14" rx="2"/><path d="m16 10 5-3v10l-5-3"/>',
  audio: '<path d="M9 18V6l10-2v12"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="16.5" cy="16" r="2.5"/>',
  pdf: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M8 13h8M8 17h5"/>',
  text: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M8 12h8M8 15h8M8 18h6"/>',
  archive: '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M12 3v2m0 2v2m0 2v2"/><rect x="10" y="13" width="4" height="4" rx="1"/>',
  star: '<path d="m12 3 2.8 5.8 6.2.9-4.5 4.4 1 6.2L12 17.4 6.5 20.3l1-6.2L3 9.7l6.2-.9z"/>',
  more: '<circle cx="12" cy="5" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="12" cy="19" r="1"/>',
  grid: '<rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><rect x="13" y="13" width="7" height="7" rx="1.5"/>',
  list: '<path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  scan: '<path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2"/><path d="M4 12h16"/>',
  upload: '<path d="M12 16V5m-5 5 5-5 5 5M5 20h14"/>',
  newf: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M12 11v5M9.5 13.5h5"/>',
  open: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/>',
  move: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M10 13h6m-2-2 2 2-2 2"/>',
  dl: '<path d="M12 4v11m-5-5 5 5 5-5M5 20h14"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5h.01"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
  restore: '<path d="M4 12a8 8 0 1 0 2.4-5.7L4 8.5M4 4v4.5h4.5"/>',
  cloud: '<path d="M7 18h10a4 4 0 0 0 .5-8 6 6 0 0 0-11.4 1.6A3.3 3.3 0 0 0 7 18z"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  kbd: '<rect x="2.5" y="6" width="19" height="12" rx="2.5"/><path d="M6.5 10h.01M10 10h.01M13.5 10h.01M17 10h.01M8 14h8"/>',
  send: '<path d="M21 3 10 14"/><path d="m21 3-7 18-4-7-7-4 18-7z"/>',
  back: '<path d="M15 6l-6 6 6 6"/>',
  fwd: '<path d="M9 6l6 6-6 6"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  refresh: '<path d="M20 12a8 8 0 1 1-2.4-5.7L20 8.5M20 4v4.5h-4.5"/>',
  logout: '<path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 16l-4-4 4-4M6 12h10"/>',
  home: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  play: '<path d="M8 5v14l11-7z"/>',
  pause: '<path d="M9 5v14M15 5v14"/>',
  stopall: '<circle cx="12" cy="12" r="9"/><path d="m9 9 6 6M15 9l-6 6"/>',
  warn: '<path d="M12 3 2 20h20zM12 10v4M12 17h.01"/>',
  offline: '<circle cx="12" cy="12" r="9"/><path d="M12 7.5v7M8.8 11.5 12 14.7l3.2-3.2M8.5 17h7"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7"/>',
  ext: '<path d="M14 4h6v6M20 4l-9 9M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4"/>',
  up: '<path d="M12 19V5m-6 6 6-6 6 6"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  bell: '<path d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a1.9 1.9 0 0 0 3.4 0"/>',
  battery: '<rect x="2" y="7" width="17" height="10" rx="2"/><path d="M22 11v2M6 10v4M10 10v4"/>',
  db: '<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"/>',
  wifi: '<path d="M2 8.8a15 15 0 0 1 20 0M5 12.5a10 10 0 0 1 14 0M8.5 16a5 5 0 0 1 7 0M12 19.5h.01"/>',
  layers: '<path d="m12 3 9 5-9 5-9-5z"/><path d="m3 13 9 5 9-5"/>',
  shield: '<path d="M12 3 4 6v6c0 4.5 3.4 8.3 8 9 4.6-.7 8-4.5 8-9V6z"/><path d="m9 12 2 2 4-4"/>',
  chevu: '<path d="m6 15 6-6 6 6"/>',
  chevd: '<path d="m6 9 6 6 6-6"/>',
  chevr: '<path d="m9 6 6 6-6 6"/>',
  down: '<path d="M12 5v14m-6-6 6 6 6-6"/>',
  all: '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="m8 12 3 3 5-6"/>',
};
export const ic = (n, c = '') => `<svg class="i ${c}" viewBox="0 0 24 24" aria-hidden="true">${P[n] || P.file}</svg>`;

export function kind(it) {
  if (it.k === 'folder') return 'folder';
  const m = it.m || '';
  const n = (it.n || '').toLowerCase();
  if (m.startsWith('image/')) return 'image';
  if (m.startsWith('video/') || /\.(mkv|mp4|webm|mov|avi|m4v|ts)$/.test(n)) return 'video';
  if (m.startsWith('audio/')) return 'audio';
  if (m === 'application/pdf' || n.endsWith('.pdf')) return 'pdf';
  if (m.startsWith('text/') || /json|csv|markdown/.test(m) || /\.(srt|ass|txt|md|log)$/.test(n)) return 'text';
  // EPUB memang berupa ZIP (application/epub+zip), tapi buku: masuk Dokumen, bukan Arsip
  if (/epub/.test(m) || n.endsWith('.epub')) return 'file';
  if (/zip|rar|7z|tar|gzip/.test(m)) return 'archive';
  return 'file';
}

/**
 * Jenis untuk ikon & warna kartu saja (tidak mengubah cara file dibuka): Word biru, Excel hijau,
 * PowerPoint oranye, kode, dan APK seperti di Google Drive / OneDrive. Selain itu sama dengan kind().
 */
export function look(it) {
  const k = kind(it);
  if (k !== 'file' && k !== 'text') return k;
  const n = (it.n || '').toLowerCase();
  const m = it.m || '';
  if (/\.(docx?|odt|rtf|pages|epub)$/.test(n) || /wordprocessing|msword|opendocument\.text|epub/.test(m)) return 'doc';
  if (/\.(xlsx?|xlsm|ods|csv|tsv|numbers)$/.test(n) || /spreadsheet|ms-excel|text\/csv/.test(m)) return 'sheet';
  if (/\.(pptx?|odp|key)$/.test(n) || /presentation|ms-powerpoint/.test(m)) return 'slide';
  if (/\.apk$/.test(n) || /android\.package/.test(m)) return 'apk';
  if (/\.(js|mjs|ts|jsx|tsx|json|html?|css|py|java|kt|c|cpp|h|cs|go|rs|php|rb|sh|xml|ya?ml|sql|dart|swift)$/.test(n)) return 'code';
  return k;
}

/** Nama jenis yang mudah dibaca untuk panel Detail ("Spreadsheet Excel", "Video MP4"), bukan tipe MIME mentah. */
export function typeName(it) {
  if (it.k === 'folder') return 'Folder';
  const ext = ((/\.([a-z0-9]{1,6})$/i.exec(it.n || '') || [])[1] || '').toUpperCase();
  const named = { doc: 'Dokumen Word', sheet: 'Spreadsheet', slide: 'Presentasi', apk: 'Aplikasi Android', code: 'Kode' };
  const map = { DOCX: 'Dokumen Word', DOC: 'Dokumen Word', ODT: 'Dokumen OpenDocument', RTF: 'Dokumen RTF', XLSX: 'Spreadsheet Excel', XLS: 'Spreadsheet Excel', CSV: 'Tabel CSV', ODS: 'Spreadsheet OpenDocument', PPTX: 'Presentasi PowerPoint', PPT: 'Presentasi PowerPoint', ODP: 'Presentasi OpenDocument', EPUB: 'Buku EPUB' };
  if (map[ext]) return map[ext];
  const base = { image: 'Gambar', video: 'Video', audio: 'Audio', pdf: 'Dokumen PDF', text: 'File teks', archive: 'Arsip' }[kind(it)] || named[look(it)] || 'File';
  if (base === 'Dokumen PDF') return base;
  return ext ? `${base} ${ext}` : base;
}

/** Kelompok untuk filter jenis: folder, image, video, audio, doc, archive, other. */
export function group(it) {
  const k = kind(it);
  if (k === 'pdf' || k === 'text') return 'doc';
  if (k === 'file') {
    const m = it.m || '';
    const n = (it.n || '').toLowerCase();
    if (/officedocument|msword|ms-excel|ms-powerpoint|opendocument|rtf|epub/.test(m) || /\.(docx?|xlsx?|pptx?|od[tsp]|rtf|epub|pages|numbers|key)$/.test(n)) return 'doc';
    return 'other';
  }
  return k;
}
export const GROUPS = [['folder', 'Folder'], ['image', 'Gambar'], ['video', 'Video'], ['audio', 'Audio'], ['doc', 'Dokumen'], ['archive', 'Arsip'], ['other', 'Lainnya']];
/** Chip jenis yang tampil di tab ini (Terbaru hanya berisi file, jadi tanpa "Folder"). */
export const typesFor = (tab) => (tab === 'recent' ? GROUPS.filter((g) => g[0] !== 'folder') : GROUPS);
/** Saringan jenis yang masih berlaku setelah pindah tab; kalau chipnya tidak ada di tab itu, saringan dilepas. */
export const typeFor = (type, tab) => (type && typesFor(tab).some((g) => g[0] === type) ? type : '');

export function fmt(b) {
  if (b == null) return '';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  b = +b;
  if (!Number.isFinite(b)) return '';
  const round = (x, k) => (k ? +x.toFixed(x < 10 ? 1 : 0) : Math.round(x));
  while (i < 4 && (b >= 1024 || round(b, i) >= 1024)) { b /= 1024; i++; }
  // Byte selalu bulat (dulu "733.4521 B" saat menampilkan bagian yang sudah terkirim)
  return (i ? b.toFixed(b < 10 ? 1 : 0).replace('.', ',') : Math.round(b)) + ' ' + u[i];
}
// Formatter & pembanding dibuat sekali: toLocaleDateString/localeCompare dengan opsi membuat formatter baru tiap panggilan
// (puluhan kali lebih lambat), padahal dipanggil untuk setiap kartu di setiap render.
const DAY = new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'short', year: 'numeric' });
const MONTH = new Intl.DateTimeFormat('id-ID', { month: 'long', year: 'numeric' });
const COLL = new Intl.Collator('id', { numeric: true });
const okT = (t) => t && Number.isFinite(new Date(t).getTime());
export const day = (t) => (okT(t) ? DAY.format(new Date(t)) : '');
/** "Desember 2026" */
export const monthYear = (t) => (Number.isFinite(new Date(t).getTime()) ? MONTH.format(new Date(t)) : '');
/** Urutan nama alami (file 2 sebelum file 10), seperti localeCompare(b, 'id', { numeric: true }). */
export const cmpName = (a, b) => COLL.compare(a, b);

/** Item pertama sesudah posisi i yang cocok (mis. episode berikutnya di folder yang sama). */
export function nextOf(list, i, ok) {
  for (let k = i + 1; k < list.length; k++) if (ok(list[k])) return list[k];
  return null;
}
