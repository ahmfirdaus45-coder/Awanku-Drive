// Format pesan Drive untuk pemindahan dari server (GitHub Actions).
// HARUS sama persis dengan src/worker/core.js, supaya file dari server tampil seperti hasil upload aplikasi.

export const TAG = '#awkdrive';
export const PART_SIZE = 1950 * 1024 * 1024; // < 2 GB per pesan, sama dengan aplikasi
export const UP_PART = 512 * 1024;

const short = (n, max) => (n.length > max ? n.slice(0, max - 1) + '…' : n);
export const caption = (meta) => `${meta.k === 'd' ? '📁 ' : ''}${short(meta.n || '', 80)}\n\n${TAG} ${JSON.stringify(meta)}`;

export function clipName(n) {
  n = String(n || '').replace(/[\r\n\t]+/g, ' ').trim() || 'Tanpa nama';
  if (n.length <= 200) return n;
  const dot = n.lastIndexOf('.');
  const ext = dot > 0 && n.length - dot <= 12 ? n.slice(dot) : '';
  return n.slice(0, 200 - ext.length - 1) + '…' + ext;
}

/** `name`, atau "nama (2).mp4", "nama (3).mp4", … kalau `taken(nama)` bilang sudah dipakai. */
export function freeName(name, taken) {
  if (!taken(name)) return name;
  const dot = name.lastIndexOf('.');
  const [a, b] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
  for (let i = 2; ; i++) if (!taken(`${a} (${i})${b}`)) return `${a} (${i})${b}`;
}

export function parseMeta(text) {
  // Tanda asli selalu sesudah baris kosong; nama file yang memuat "#awkdrive " tidak boleh mengecoh
  const t = text || '';
  let k = t.indexOf('\n\n' + TAG + ' ');
  k = k >= 0 ? k + 2 : t.lastIndexOf(TAG + ' ');
  if (k < 0) return null;
  try { return JSON.parse(t.slice(k + TAG.length + 1)); } catch { return null; }
}

export const rid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

/** Metadata pesan bagian ke-i dari sebuah file (bagian 0 membawa data lengkap). */
export function fileMeta({ id, i, count, name, parent, mime, size, cr }) {
  return i === 0
    ? { id, k: 'f', i, c: count, n: name, p: parent, m: mime, s: size, st: false, t: false, cr, e: cr }
    : { id, k: 'f', i, c: count, n: name };
}

export function folderMeta({ id, name, parent, cr }) {
  return { id, k: 'd', n: clipName(name), p: parent, st: false, t: false, cr, e: cr };
}

/** Rencana pecahan: [{ i, start, end, name }] dengan end eksklusif. */
export function pieces(size, name, partSize = PART_SIZE) {
  const count = Math.max(1, Math.ceil(size / partSize));
  return Array.from({ length: count }, (_, i) => ({
    i,
    start: i * partSize,
    end: Math.min(size, (i + 1) * partSize),
    name: count > 1 ? `${name}.part${String(i + 1).padStart(3, '0')}` : name,
  }));
}
