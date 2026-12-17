export function guessMime(name) {
  const ext = (name.split('.').pop() || '').toLowerCase();
  return ({
    mp4: 'video/mp4', m4v: 'video/mp4', mkv: 'video/x-matroska', webm: 'video/webm', mov: 'video/quicktime', avi: 'video/x-msvideo', ts: 'video/mp2t',
    mp3: 'audio/mpeg', m4a: 'audio/mp4', flac: 'audio/flac', wav: 'audio/wav', ogg: 'audio/ogg', opus: 'audio/ogg',
    jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', heic: 'image/heic',
    pdf: 'application/pdf', txt: 'text/plain', md: 'text/markdown', csv: 'text/csv', json: 'application/json', srt: 'text/plain', ass: 'text/plain',
    zip: 'application/zip', rar: 'application/vnd.rar', '7z': 'application/x-7z-compressed', apk: 'application/vnd.android.package-archive',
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
