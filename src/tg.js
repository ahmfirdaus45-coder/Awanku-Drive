// Proksi di thread UI: semua kerja Telegram dikirim ke Web Worker.
import { readStep, clearStep } from './loginstep.js';
import { readSharedB64, nativeThumb } from './share.js';
import { guessMime, hasKnownExt, nameWithExt, SNIFF_BYTES } from './mime.js';
import { getThumb, putThumb, clearThumbs } from './thumbcache.js';
import * as session from './session.js';
import { abortable } from './worker/upnet.js';
export { guessMime };

export const configured = !!(import.meta.env.VITE_TG_API_ID && import.meta.env.VITE_TG_API_HASH);
export const CHUNK = 512 * 1024;

const LS = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch {} },
  del: (k) => { try { localStorage.removeItem(k); } catch {} },
};

const worker = new Worker(new URL('./worker/index.js', import.meta.url), { type: 'module' });
let seq = 0;
const calls = new Map();
const listeners = new Map();
export const on = (name, fn) => { if (!listeners.has(name)) listeners.set(name, new Set()); listeners.get(name).add(fn); };
const fire = (name, data) => listeners.get(name)?.forEach((f) => { try { f(data); } catch (e) { console.error(e); } });
const mkErr = (e) => Object.assign(new Error(e?.message || 'Gagal'), e || {});

worker.onmessage = async (ev) => {
  const m = ev.data;
  if (m.t === 'ret') {
    const c = calls.get(m.id);
    if (!c) return;
    calls.delete(m.id);
    m.ok ? c.res(m.val) : c.rej(mkErr(m.err));
  } else if (m.t === 'ev') {
    if (m.name === 'session') { session.save('awk_session', m.data); clearStep(); }
    else if (m.name === 'channel') session.save('awk_channel', m.data);
    fire(m.name, m.data);
  } else if (m.t === 'req') {
    try {
      let val;
      if (m.fn === 'readShared') val = await readSharedB64(m.args);
      worker.postMessage({ t: 'res', id: m.id, ok: true, val });
    } catch (e) {
      worker.postMessage({ t: 'res', id: m.id, ok: false, err: { message: e?.message || String(e) } });
    }
  }
};
worker.onerror = (e) => console.error('worker error', e.message);

// Panggilan yang butuh sambungan & channel penyimpanan menunggu sampai pembukaan selesai (setReady), supaya Drive
// dari cache perangkat bisa langsung tampil sambil Telegram tersambung di belakang. Langkah pembukaan & login tidak menunggu.
const BOOT_FNS = new Set(['connect', 'sendCode', 'signIn', 'signInPassword', 'openStorage', 'logout']);
let isReady = false, markReady;
const readyP = new Promise((r) => { markReady = r; });
export function setReady() { isReady = true; markReady(); }
function call(fn, ...args) {
  if (!isReady && !BOOT_FNS.has(fn)) return readyP.then(() => rawCall(fn, ...args));
  return rawCall(fn, ...args);
}
function rawCall(fn, ...args) {
  return new Promise((res, rej) => {
    const id = ++seq;
    calls.set(id, { res, rej });
    worker.postMessage({ t: 'call', id, fn, args });
  });
}

// ---------- login ----------
/**
 * Sambung ke Telegram dengan login tersimpan. Hasil: 'none' | 'ok' | 'lost' | 'offline' (lihat authstate.js).
 * 'offline' tetap dianggap masuk: login tidak pernah dihapus hanya karena internet/server bermasalah.
 */
/** Ada login & channel tersimpan, jadi Drive dari cache bisa dibuka sebelum Telegram tersambung. */
export async function resumable() {
  await session.restore();
  return !!(session.get('awk_session') && session.get('awk_channel'));
}
export async function connect() {
  await session.restore();
  return call('connect', { session: session.get('awk_session') || '', channel: session.get('awk_channel') || '', pending: readStep()?.session || '' });
}
export const sendCode = (phone) => call('sendCode', phone);
export const signIn = (phone, hash, code) => call('signIn', phone, hash, code);
export const signInPassword = (pw) => call('signInPassword', pw);
export const me = () => call('me');
export async function logout() {
  try { await call('logout'); } catch {}
  await forgetLogin();
}
/** Lupakan login dan semua cache di perangkat ini. HANYA saat pengguna Keluar atau Telegram mencabut sesi. */
export async function forgetLogin() {
  ['awk_jobs', 'awk_list', 'awk_me'].forEach(LS.del);
  clearStep();
  // catatan transfer per halaman (awk_jobs:<id>, awk_hb:<id>, awk_live:<id>, awk_cmd:<id>)
  try { Object.keys(localStorage).filter((k) => /^awk_(jobs|hb|live|cmd):/.test(k)).forEach(LS.del); } catch {}
  clearThumbs();
  // Salinan offline dan isi dokumen yang sudah dibaca untuk pencarian ikut dihapus: setelah keluar
  // (termasuk lewat "Lupa PIN"), tidak ada file pribadi yang tertinggal di perangkat.
  await Promise.all([
    import('./offline.js').then((m) => m.clearOffline()).catch((e) => console.warn('hapus offline', e)),
    import('./docindex.js').then((m) => m.clearIndex()).catch(() => {}),
  ]);
  await session.forget();
}
export const openStorage = () => call('openStorage', session.get('awk_channel') || '');

export function errText(e) {
  const m = e?.errorMessage || e?.message || String(e);
  const map = {
    PHONE_NUMBER_INVALID: 'Nomor HP tidak valid. Pakai format +62…',
    PHONE_CODE_INVALID: 'Kode salah. Cek lagi kode dari Telegram.',
    PHONE_CODE_EXPIRED: 'Kode sudah kedaluwarsa. Minta kode baru.',
    PASSWORD_HASH_INVALID: 'Kata sandi verifikasi dua langkah salah.',
    PHONE_NUMBER_UNOCCUPIED: 'Nomor ini belum terdaftar di Telegram.',
    PHONE_NUMBER_BANNED: 'Nomor ini diblokir Telegram.',
    API_ID_INVALID: 'API ID/hash salah. Periksa secret TG_API_ID dan TG_API_HASH.',
    CANCELLED: 'Dibatalkan',
    AUTH_KEY_UNREGISTERED: 'Sesi login berakhir. Silakan masuk lagi.',
    SESSION_REVOKED: 'Sesi login dicabut dari perangkat lain. Silakan masuk lagi.',
    MEDIA_CAPTION_TOO_LONG: 'Nama file terlalu panjang',
    MESSAGE_TOO_LONG: 'Nama terlalu panjang',
    CHANNEL_PRIVATE: 'Channel penyimpanan tidak bisa diakses. Coba keluar lalu masuk lagi.',
    CHAT_WRITE_FORBIDDEN: 'Channel penyimpanan tidak bisa ditulisi. Coba keluar lalu masuk lagi.',
    FILE_REFERENCE_EXPIRED: 'Tautan file kedaluwarsa, coba lagi',
    MESSAGE_ID_INVALID: 'Item sudah tidak ada di Telegram. Muat ulang Drive.',
  };
  if (e?.seconds) return e.seconds < 60 ? `Terlalu banyak permintaan. Tunggu ${e.seconds} detik.` : `Terlalu banyak permintaan. Tunggu ${Math.ceil(e.seconds / 60)} menit.`;
  if (/timeout|disconnect|network|websocket|connection/i.test(m)) return 'Koneksi internet terputus';
  return map[m] || m;
}

// ---------- data ----------
export async function loadAll(onProgress) {
  const off = (n) => onProgress?.(n);
  on('loadProgress', off);
  try {
    const list = await call('loadAll');
    return new Map(list.map((it) => [it.id, it]));
  } finally {
    listeners.get('loadProgress')?.delete(off);
  }
}
export async function editMeta(item, patch) {
  Object.assign(item, await call('editMeta', item.id, patch));
}
export const createFolder = (name, parent) => call('createFolder', name, parent);
export const copyFile = (id, name, parent) => call('copyFile', id, name, parent);
export const shareChannels = () => call('shareChannels');
export const shareTo = (id, key) => call('shareTo', id, key);
export const unshare = (key, ids) => call('unshare', key, ids);
export const publishManifest = (key, json, oldId) => call('publishManifest', key, json, oldId || 0);
export const deleteItems = (list) => call('deleteItems', list.map((it) => it.id));
export const readAt = (id, offset, length, b64 = false, prefetch = 3) => call('readAt', id, offset, length, b64, prefetch);

/** Iterasi isi file per potongan 512 KB (Uint8Array, atau base64 kalau b64). */
export async function* iterFile(item, signal, b64 = false) {
  let off = 0;
  while (off < item.s) {
    if (signal?.aborted) throw new Error('CANCELLED');
    // Saat Telegram belum tersambung (mode pesawat, baru membuka app) readAt menunggu lama: Batal harus langsung berlaku
    const v = await abortable(readAt(item.id, off, Math.min(CHUNK, item.s - off), b64), signal);
    const len = b64 ? Math.floor((v.length * 3) / 4) - (v.endsWith('==') ? 2 : v.endsWith('=') ? 1 : 0) : v.byteLength;
    if (!len) throw new Error('Data file tidak lengkap');
    off += len;
    yield b64 ? v : new Uint8Array(v);
  }
}

// Alamat blob thumbnail di memori. Drive besar (ribuan foto) dulu menumpuk semua blob sampai aplikasi
// ditutup; sekarang yang paling lama tidak dipakai dilepas kalau lebih dari THUMB_MAX.
const thumbs = new Map();
const thumbDone = new Map(); // id -> alamat yang sudah siap, supaya kartu yang digambar ulang langsung memakai gambarnya
const THUMB_MAX = 600;
function trimThumbs() {
  for (const [id, p] of thumbs) {
    if (thumbs.size <= THUMB_MAX) break;
    thumbs.delete(id);
    thumbDone.delete(id);
    p.then((u) => u && URL.revokeObjectURL(u));
  }
}
// Unduhan thumbnail dari Telegram dibatasi 6 sekaligus, yang terakhir diminta lebih dulu: saat menggulir cepat,
// gambar yang sedang di layar tidak antre di belakang gambar yang sudah lewat.
const TH_PAR = 6;
let thRun = 0;
const thQ = [];
function thPump() {
  while (thRun < TH_PAR && thQ.length) {
    const { id, res } = thQ.pop();
    thRun++;
    // Unduhan thumbnail tidak punya penjaga macet seperti potongan file: yang menggantung dilepas setelah 30 detik,
    // kalau tidak, enam yang menggantung (sinyal jelek) membuat semua thumbnail berhenti dimuat sampai aplikasi dibuka ulang
    let to;
    const limit = new Promise((_, rej) => { to = setTimeout(() => rej(new Error('timeout')), 30000); });
    Promise.race([call('thumb', id), limit]).then(res, () => res(null)).finally(() => { clearTimeout(to); thRun--; thPump(); });
  }
}
const fetchThumb = (id) => new Promise((res) => { thQ.push({ id, res }); thPump(); });
/** Alamat thumbnail yang sudah siap (tanpa menunggu), atau '' kalau belum. */
export const thumbNow = (id) => thumbDone.get(id) || '';
export function thumbUrl(item) {
  const had = thumbs.get(item.id);
  if (had) { thumbs.delete(item.id); thumbs.set(item.id, had); } // tandai baru dipakai
  if (!thumbs.has(item.id)) {
    // Thumbnail disimpan di perangkat, jadi tidak diunduh ulang setiap kali aplikasi dibuka
    const p = (async () => {
      let buf = await getThumb(item.id);
      if (!buf) {
        buf = await fetchThumb(item.id);
        if (buf) putThumb(item.id, buf);
      }
      const u = buf ? URL.createObjectURL(new Blob([buf], { type: 'image/jpeg' })) : null;
      if (u && thumbs.get(item.id) === p) thumbDone.set(item.id, u);
      return u;
    })().catch(() => { thumbs.delete(item.id); thumbDone.delete(item.id); return null; });
    thumbs.set(item.id, p);
    trimThumbs();
  }
  return thumbs.get(item.id);
}

/** Kirim permintaan streaming (dari service worker) langsung ke worker lewat port. */
export function forwardRange(msg, port) {
  worker.postMessage({ t: 'range', id: msg.id, start: msg.start, end: msg.end }, [port]);
}

// ---------- upload ----------
export function cancelUpload(jobId) {
  worker.postMessage({ t: 'cancel', jobId });
  import('./tdnative.js').then((m) => m.tdCancelUpload(jobId)).catch(() => {});
}

/**
 * Upload file. opts: { jobId, resume, onProg(p), onState(st) }.
 * file: File biasa, atau SharedFile dari menu Bagikan.
 */
/** Baca byte awal file (File biasa atau dari menu Bagikan) untuk mengenali jenisnya. */
async function headBytes(file) {
  if (file.shared) {
    const { readSharedB64 } = await import('./share.js');
    const s = atob(await readSharedB64({ id: file.id, offset: 0, length: Math.min(file.size, SNIFF_BYTES) }));
    return Uint8Array.from(s, (c) => c.charCodeAt(0));
  }
  return new Uint8Array(await file.slice(0, SNIFF_BYTES).arrayBuffer());
}

export async function uploadFile(file, parent, { jobId, resume, onProg, onState, name }) {
  // Nama tanpa ekstensi ("Episode 1"): beri ekstensi dari isi file, misalnya "Episode 1.mkv", tanpa mengubah isinya
  let nm = name || file.name;
  if (!resume?.piecesDone && !hasKnownExt(nm)) {
    try { nm = nameWithExt(nm, await headBytes(file)); } catch {}
  }
  name = nm;
  const t = file.type && file.type !== 'application/octet-stream' ? file.type : '';
  const mime = t || guessMime(nm);
  const thumb = resume?.piecesDone ? null : await makeThumb(file, mime).catch(() => null);
  // APK: file dari HP diunggah lewat mesin Telegram native (TDLib) kalau sudah siap
  if (file.shared) {
    const { tdUpload, tdTrack } = await import('./tdnative.js');
    let r = null;
    try {
      // tdTrack: alasan beralih ke cara lama dicatat untuk Pengaturan > Mesin Telegram native
      r = await tdTrack(tdUpload({ file, parent, mime, name, thumb, resume, jobId, onProg, onState }), 'upload');
    } catch (e) {
      // e.sent: file sudah (atau mungkin sudah) terkirim lewat mesin native. Jangan diunggah ulang lewat cara lama
      // (file jadi dobel); job dibiarkan gagal, "Lanjutkan" memeriksa channel dulu.
      if (e?.message === 'CANCELLED' || e?.sent) throw e;
      console.warn('upload native gagal, pakai cara lama', e);
    }
    if (r) return r;
    // Pindah ke cara lama: lanjutan berikutnya juga lewat cara lama
    if (resume?.td) { const { td, ...rest } = resume; resume = rest; }
  }
  const onP = (d) => { if (d.jobId === jobId) onProg?.(d.p); };
  const onS = (d) => { if (d.jobId === jobId) onState?.(d.st); };
  on('upProg', onP);
  on('upState', onS);
  try {
    const payload = file.shared ? { shared: true, id: file.id, name: file.name, size: file.size } : file;
    return await call('uploadFile', { jobId, file: payload, parent, mime, thumb, resume, name });
  } finally {
    listeners.get('upProg')?.delete(onP);
    listeners.get('upState')?.delete(onS);
  }
}

const withTimeout = (p, ms) => Promise.race([p, new Promise((_, r) => setTimeout(() => r(new Error('timeout')), ms))]);
async function makeThumb(file, mime) {
  if (file.shared && (mime.startsWith('image/') || mime.startsWith('video/'))) {
    const t = await nativeThumb(file, mime);
    if (t) return t;
  }
  if (file.shared) {
    if (!mime.startsWith('image/') || file.size > 20 * 1024 * 1024) return null;
    file = new Blob([await file.arrayBuffer()], { type: mime });
  }
  const draw = async (src, w, h) => {
    const sc = Math.min(1, 320 / Math.max(w, h));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w * sc));
    c.height = Math.max(1, Math.round(h * sc));
    c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
    const b = await new Promise((res) => c.toBlob(res, 'image/jpeg', 0.6));
    return b ? b.arrayBuffer() : null;
  };
  if (mime.startsWith('image/') && file.size < 60 * 1024 * 1024) {
    const bmp = await createImageBitmap(file);
    try {
      const buf = await draw(bmp, bmp.width, bmp.height);
      return buf && { buf, w: bmp.width, h: bmp.height };
    } finally { bmp.close?.(); } // foto besar: lepas memori gambar penuh segera, tidak menunggu dibersihkan
  }
  if (mime.startsWith('video/')) {
    const url = URL.createObjectURL(file);
    const v = document.createElement('video');
    try {
      v.muted = true; v.preload = 'metadata'; v.playsInline = true; v.src = url;
      await withTimeout(new Promise((res, rej) => { v.onloadeddata = res; v.onerror = rej; }), 8000);
      const dur = isFinite(v.duration) ? v.duration : 0;
      v.currentTime = Math.min(dur * 0.2, 20) || 1;
      await withTimeout(new Promise((res) => { v.onseeked = res; }), 8000);
      const buf = await draw(v, v.videoWidth, v.videoHeight);
      return buf && { buf, w: v.videoWidth, h: v.videoHeight, dur: Math.round(dur) };
    } finally {
      // Lepas pemutar videonya juga: WebView Android hanya punya sedikit pemutar media, upload banyak video bisa kehabisan
      try { v.removeAttribute('src'); v.load(); } catch {}
      URL.revokeObjectURL(url);
    }
  }
  return null;
}

// ---------- pindah dari link (lihat pindah.js) ----------
export const remote = (fn, ...args) => call(fn, ...args);
