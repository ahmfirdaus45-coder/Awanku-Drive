export function guessMime(name) {
  // Nama tanpa titik ("mp4", "ts") bukan ekstensi
  const i = String(name || '').lastIndexOf('.');
  const ext = i > 0 ? String(name).slice(i + 1).toLowerCase() : '';
  return ({
    mp4: 'video/mp4', m4v: 'video/mp4', mkv: 'video/x-matroska', webm: 'video/webm', mov: 'video/quicktime', avi: 'video/x-msvideo', ts: 'video/mp2t', m2ts: 'video/mp2t', flv: 'video/x-flv', wmv: 'video/x-ms-wmv', '3gp': 'video/3gpp', mpg: 'video/mpeg', mpeg: 'video/mpeg',
    mp3: 'audio/mpeg', m4a: 'audio/mp4', flac: 'audio/flac', wav: 'audio/wav', ogg: 'audio/ogg', opus: 'audio/ogg', aac: 'audio/aac',
    jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', heic: 'image/heic', heif: 'image/heif', avif: 'image/avif', bmp: 'image/bmp', tif: 'image/tiff', tiff: 'image/tiff', svg: 'image/svg+xml',
    pdf: 'application/pdf', txt: 'text/plain', md: 'text/markdown', csv: 'text/csv', json: 'application/json', srt: 'text/plain', ass: 'text/plain', vtt: 'text/vtt',
    zip: 'application/zip', epub: 'application/epub+zip', gz: 'application/gzip', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', rar: 'application/vnd.rar', '7z': 'application/x-7z-compressed', apk: 'application/vnd.android.package-archive',
  })[ext] || 'application/octet-stream';
}


/**
 * Tipe yang dipakai untuk <video> di browser. MKV dilaporkan sebagai video/webm kalau browser tidak
 * mengenal video/x-matroska: Chrome/Edge memutar MKV berisi H.264/HEVC/VP9/AAC/Opus lewat jalur WebM.
 */
export function videoMime(it, canPlay = (t) => (typeof document === 'undefined' ? '' : document.createElement('video').canPlayType(t))) {
  const mkv = /\.mkv$/i.test(it.n || '') || it.m === 'video/x-matroska';
  if (!mkv) return it.m || guessMime(it.n || '');
  return canPlay('video/x-matroska') ? 'video/x-matroska' : 'video/webm';
}

const KNOWN = new Set(['mp4', 'm4v', 'mkv', 'webm', 'mov', 'avi', 'ts', 'm2ts', 'flv', 'wmv', '3gp', 'mpg', 'mpeg',
  'mp3', 'm4a', 'flac', 'wav', 'ogg', 'opus', 'aac', 'wma', 'jpg', 'jpeg', 'png', 'gif', 'webp', 'heic', 'heif', 'bmp', 'tif', 'tiff', 'avif', 'svg',
  'pdf', 'txt', 'md', 'csv', 'json', 'srt', 'ass', 'ssa', 'vtt', 'sub', 'zip', 'rar', '7z', 'gz', 'tgz', 'tar', 'bz2', 'xz', 'apk', 'xapk', 'apks', 'exe', 'msi', 'iso', 'img', 'dmg',
  'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'odt', 'ods', 'odp', 'rtf', 'epub', 'mobi', 'cbz', 'cbr', 'html', 'htm', 'xml', 'js', 'css', 'py', 'nfo', 'torrent']);

/** Nama sudah berakhiran ekstensi yang dikenal (".mkv", ".part001" tidak dihitung)? */
export function hasKnownExt(name) {
  const m = /\.([a-z0-9]{1,5})$/i.exec(String(name || ''));
  return !!m && KNOWN.has(m[1].toLowerCase());
}

/** Nama tanpa ekstensi yang dikenal (untuk mencocokkan "Episode 1" dengan "Episode 1.mkv"). */
export function stripKnownExt(name) {
  return hasKnownExt(name) ? String(name).replace(/\.[a-z0-9]{1,5}$/i, '') : String(name || '');
}

const at = (b, off, sig) => sig.every((x, i) => b[off + i] === x);
const ascii = (b, off, s) => at(b, off, [...s].map((c) => c.charCodeAt(0)));

/**
 * Tebak ekstensi dari byte awal file (tanda tangan "magic bytes"), tanpa mengubah isinya.
 * Mengembalikan misalnya 'mkv', 'mp4', 'jpg', atau '' kalau tidak dikenal.
 */
export function sniffExt(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
  if (b.length < 4) return '';
  if (at(b, 0, [0x1a, 0x45, 0xdf, 0xa3])) {
    // EBML: WebM atau Matroska, dibedakan dari DocType di header
    const head = String.fromCharCode(...b.subarray(0, Math.min(b.length, 64)));
    return head.includes('webm') ? 'webm' : 'mkv';
  }
  if (b.length >= 12 && ascii(b, 4, 'ftyp')) {
    const brand = String.fromCharCode(...b.subarray(8, 12)).toLowerCase();
    if (brand.startsWith('qt')) return 'mov';
    if (brand.startsWith('m4a') || brand.startsWith('m4b')) return 'm4a';
    if (/^(heic|heix|hevc|mif1|msf1|heim|heis)/.test(brand)) return 'heic';
    if (brand.startsWith('avif')) return 'avif';
    if (brand.startsWith('3g')) return '3gp';
    return 'mp4';
  }
  if (at(b, 0, [0xff, 0xd8, 0xff])) return 'jpg';
  if (at(b, 0, [0x89, 0x50, 0x4e, 0x47])) return 'png';
  if (ascii(b, 0, 'GIF8')) return 'gif';
  if (b.length >= 12 && ascii(b, 0, 'RIFF')) {
    if (ascii(b, 8, 'WEBP')) return 'webp';
    if (ascii(b, 8, 'AVI ')) return 'avi';
    if (ascii(b, 8, 'WAVE')) return 'wav';
    return '';
  }
  if (ascii(b, 0, '%PDF')) return 'pdf';
  if (ascii(b, 0, 'ID3')) return 'mp3';
  if (b[0] === 0xff && (b[1] & 0xe6) === 0xe2 && (b[2] >> 4) !== 15 && (b[2] >> 4) !== 0 && ((b[2] >> 2) & 3) !== 3) return 'mp3'; // MPEG layer III
  if (ascii(b, 0, 'fLaC')) return 'flac';
  if (ascii(b, 0, 'OggS')) return 'ogg';
  if (ascii(b, 0, 'FLV')) return 'flv';
  if (at(b, 0, [0x30, 0x26, 0xb2, 0x75])) return 'wmv';
  if (at(b, 0, [0x00, 0x00, 0x01, 0xba])) return 'mpg';
  if (b[0] === 0x47 && b.length >= 377 && b[188] === 0x47 && b[376] === 0x47) return 'ts';
  if (ascii(b, 0, 'Rar!')) return 'rar';
  if (at(b, 0, [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c])) return '7z';
  if (at(b, 0, [0x1f, 0x8b])) return 'gz';
  if (ascii(b, 0, 'BM') && b.length >= 14) return 'bmp';
  if (at(b, 0, [0x50, 0x4b, 0x03, 0x04])) {
    // ZIP; APK berisi AndroidManifest.xml, dokumen Office berisi [Content_Types].xml atau word/, xl/, ppt/
    const head = String.fromCharCode(...b.subarray(0, Math.min(b.length, 4096)));
    if (head.includes('AndroidManifest.xml') || head.includes('classes.dex')) return 'apk';
    if (head.includes('mimetypeapplication/epub+zip')) return 'epub';
    // Dulu cukup ada "word/" sehingga ZIP berisi folder "password/" atau "keyword/" dikira dokumen Word
    // Sekarang perlu berkas inti dokumennya, atau [Content_Types].xml milik Office.
    const ct = head.includes('[Content_Types].xml');
    if (head.includes('word/document.xml') || (ct && head.includes('word/'))) return 'docx';
    if (head.includes('xl/workbook.xml') || (ct && head.includes('xl/'))) return 'xlsx';
    if (head.includes('ppt/presentation.xml') || (ct && head.includes('ppt/'))) return 'pptx';
    return 'zip';
  }
  return '';
}

/** Nama yang sudah diberi ekstensi dari isi file kalau belum punya. Contoh: "Episode 1" + byte MKV jadi "Episode 1.mkv". */
export function nameWithExt(name, bytes) {
  if (hasKnownExt(name)) return name;
  const ext = sniffExt(bytes);
  return ext ? `${String(name).replace(/\.$/, '')}.${ext}` : name;
}

/** Banyak byte awal yang cukup untuk sniffExt. */
export const SNIFF_BYTES = 4096;
