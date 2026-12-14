// Lapisan Telegram: login, channel penyimpanan, metadata, upload & download per potongan.
import { TelegramClient, Api } from 'telegram';
import { StringSession } from 'telegram/sessions';
import { computeCheck } from 'telegram/Password';
import { generateRandomLong } from 'telegram/Helpers';
import bigInt from 'big-integer';
import { Buffer } from 'buffer';

const API_ID = Number(import.meta.env.VITE_TG_API_ID || 0);
const API_HASH = String(import.meta.env.VITE_TG_API_HASH || '');
export const configured = !!(API_ID && API_HASH);

const TAG = '#awkdrive';
const CH_TITLE = 'Awanku Drive';
const CH_ABOUT = 'Penyimpanan file Awanku Drive. Jangan hapus atau ubah pesan di channel ini.';
export const PART_SIZE = 1950 * 1024 * 1024; // batas aman < 2 GB per pesan
const UP_PART = 512 * 1024;
export const CHUNK = 512 * 1024; // ukuran potongan download (wajib kelipatan 4 KB, 1 MB habis dibagi)

const LS = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch {} },
  del: (k) => { try { localStorage.removeItem(k); } catch {} },
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let client = null;
let peer = null; // InputPeerChannel
let inputChannel = null;

const saveSession = () => LS.set('awk_session', client.session.save());

export async function connect() {
  client = new TelegramClient(new StringSession(LS.get('awk_session') || ''), API_ID, API_HASH, {
    connectionRetries: 10,
    useWSS: true,
    deviceModel: 'Awanku Drive',
    appVersion: '1.0',
    systemVersion: (navigator.platform || 'Web').slice(0, 30),
  });
  client.setLogLevel('error');
  await client.connect();
  return client.checkAuthorization();
}

// ---------- login ----------
export async function sendCode(phone) {
  const r = await client.sendCode({ apiId: API_ID, apiHash: API_HASH }, phone);
  return r.phoneCodeHash;
}
export async function signIn(phone, hash, code) {
  try {
    await client.invoke(new Api.auth.SignIn({ phoneNumber: phone, phoneCodeHash: hash, phoneCode: code }));
  } catch (e) {
    if (e.errorMessage === 'SESSION_PASSWORD_NEEDED') return 'password';
    throw e;
  }
  saveSession();
  return 'ok';
}
export async function signInPassword(pw) {
  const info = await client.invoke(new Api.account.GetPassword());
  const check = await computeCheck(info, pw);
  await client.invoke(new Api.auth.CheckPassword({ password: check }));
  saveSession();
}
export async function me() {
  return client.getMe();
}
export async function logout() {
  try { await client.invoke(new Api.auth.LogOut()); } catch {}
  ['awk_session', 'awk_channel'].forEach(LS.del);
}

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
  };
  if (e?.seconds) return `Terlalu banyak percobaan. Tunggu ${Math.ceil(e.seconds / 60)} menit.`;
  return map[m] || m;
}

// ---------- channel penyimpanan ----------
function usePeer(id, hash) {
  peer = new Api.InputPeerChannel({ channelId: bigInt(id), accessHash: bigInt(hash) });
  inputChannel = new Api.InputChannel({ channelId: bigInt(id), accessHash: bigInt(hash) });
}
export async function openStorage() {
  const saved = LS.get('awk_channel');
  if (saved) {
    const [id, hash] = saved.split(':');
    usePeer(id, hash);
    try {
      await client.invoke(new Api.channels.GetChannels({ id: [inputChannel] }));
      return;
    } catch { LS.del('awk_channel'); }
  }
  // Cari channel yang dulu dibuat app ini (misal setelah login ulang / perangkat baru)
  for await (const d of client.iterDialogs({})) {
    const c = d.entity;
    if (c instanceof Api.Channel && c.broadcast && c.creator && c.title === CH_TITLE) {
      LS.set('awk_channel', `${c.id}:${c.accessHash}`);
      return usePeer(c.id.toString(), c.accessHash.toString());
    }
  }
  const r = await client.invoke(new Api.channels.CreateChannel({ title: CH_TITLE, about: CH_ABOUT, broadcast: true }));
  const c = r.chats[0];
  LS.set('awk_channel', `${c.id}:${c.accessHash}`);
  usePeer(c.id.toString(), c.accessHash.toString());
}

// ---------- metadata ----------
const caption = (meta) => `${meta.k === 'd' ? '📁 ' : ''}${meta.n || ''}\n\n${TAG} ${JSON.stringify(meta)}`;
function parseMeta(text) {
  const k = (text || '').lastIndexOf(TAG + ' ');
  if (k < 0) return null;
  try { return JSON.parse(text.slice(k + TAG.length + 1)); } catch { return null; }
}
export const rid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

/** Ambil semua item dari channel. Hasil: Map id -> item */
export async function loadAll(onProgress) {
  const folders = new Map();
  const files = new Map();
  let n = 0;
  for await (const m of client.iterMessages(peer, {})) {
    n++;
    if (n % 200 === 0) onProgress?.(n);
    const meta = parseMeta(m.message);
    if (!meta || !meta.id) continue;
    if (meta.k === 'd') {
      folders.set(meta.id, { id: meta.id, k: 'folder', msgId: m.id, meta, ...pick(meta) });
    } else if (meta.k === 'f') {
      const doc = m.media?.document;
      if (!doc) continue;
      let f = files.get(meta.id);
      if (!f) files.set(meta.id, (f = { id: meta.id, k: 'file', parts: [] }));
      f.parts.push({ i: meta.i || 0, msgId: m.id, size: Number(doc.size), doc, msg: m });
      if ((meta.i || 0) === 0) Object.assign(f, { msgId: m.id, meta, msg: m, ...pick(meta) });
    }
  }
  const out = new Map(folders);
  for (const f of files.values()) {
    f.parts.sort((a, b) => a.i - b.i);
    if (!f.meta) { f.meta = { id: f.id, k: 'f', n: 'File tanpa nama', p: 'root' }; Object.assign(f, pick(f.meta)); }
    f.broken = f.parts.length !== (f.meta.c || 1);
    f.s = f.parts.reduce((a, p) => a + p.size, 0);
    out.set(f.id, f);
  }
  return out;
}
function pick(m) {
  return { n: m.n || 'Tanpa nama', p: m.p || 'root', m: m.m || '', s: m.s || 0, st: !!m.st, t: !!m.t, c: m.cr || 0, e: m.e || m.cr || 0 };
}

export async function editMeta(item, patch) {
  const meta = { ...item.meta, ...patch, e: Date.now() };
  try {
    await client.invoke(new Api.messages.EditMessage({ peer, id: item.msgId, message: caption(meta) }));
  } catch (e) {
    if (e.errorMessage !== 'MESSAGE_NOT_MODIFIED') throw e;
  }
  item.meta = meta;
  Object.assign(item, pick(meta));
  if (item.k === 'file') item.s = item.parts.reduce((a, p) => a + p.size, 0);
}

export async function createFolder(name, parent) {
  const now = Date.now();
  const meta = { id: rid(), k: 'd', n: name, p: parent, st: false, t: false, cr: now, e: now };
  const r = await client.invoke(new Api.messages.SendMessage({ peer, message: caption(meta), randomId: generateRandomLong() }));
  const msgId = findMsgId(r);
  return { id: meta.id, k: 'folder', msgId, meta, ...pick(meta) };
}

export async function deleteItems(list) {
  const ids = [];
  for (const it of list) {
    if (it.k === 'folder') ids.push(it.msgId);
    else it.parts.forEach((p) => ids.push(p.msgId));
  }
  for (let i = 0; i < ids.length; i += 100) {
    await client.invoke(new Api.channels.DeleteMessages({ channel: inputChannel, id: ids.slice(i, i + 100) }));
  }
}

function findMsgId(updates) {
  const list = updates.updates || [];
  for (const u of list) if (u.message?.id) return u.message.id;
  for (const u of list) if (u instanceof Api.UpdateMessageID) return u.id;
  return updates.id;
}

// ---------- upload ----------
async function uploadBlob(blob, name, onProg, signal) {
  const total = Math.max(1, Math.ceil(blob.size / UP_PART));
  const big = blob.size > 10 * 1024 * 1024;
  const fileId = generateRandomLong();
  let next = 0;
  let sent = 0;
  const worker = async () => {
    while (next < total) {
      if (signal?.aborted) throw new Error('CANCELLED');
      const i = next++;
      const bytes = Buffer.from(await blob.slice(i * UP_PART, (i + 1) * UP_PART).arrayBuffer());
      for (let a = 0; ; a++) {
        try {
          await client.invoke(big
            ? new Api.upload.SaveBigFilePart({ fileId, filePart: i, fileTotalParts: total, bytes })
            : new Api.upload.SaveFilePart({ fileId, filePart: i, bytes }));
          break;
        } catch (e) {
          if (signal?.aborted) throw new Error('CANCELLED');
          if (e.seconds) await sleep(e.seconds * 1000 + 500);
          else if (a >= 5) throw e;
          else await sleep(1500 * (a + 1));
        }
      }
      sent += bytes.length;
      onProg?.(sent);
    }
  };
  await Promise.all(Array.from({ length: Math.min(big ? 4 : 1, total) }, worker));
  return big
    ? new Api.InputFileBig({ id: fileId, parts: total, name })
    : new Api.InputFile({ id: fileId, parts: total, name, md5Checksum: '' });
}

/** Upload satu file (dipecah otomatis kalau > ~1,9 GB). Mengembalikan item baru. */
export async function uploadFile(file, parent, onProg, signal) {
  if (!(file.size > 0)) throw new Error(file.size < 0 || Number.isNaN(file.size) ? 'Ukuran file tidak diketahui, tidak bisa diunggah' : 'File kosong tidak bisa diunggah');
  const id = rid();
  const now = Date.now();
  const count = Math.max(1, Math.ceil(file.size / PART_SIZE));
  const mime = file.type || guessMime(file.name);
  const thumb = await makeThumb(file, mime).catch(() => null);
  const item = { id, k: 'file', parts: [], broken: false };
  let done = 0;
  for (let i = 0; i < count; i++) {
    const blob = file.slice(i * PART_SIZE, Math.min(file.size, (i + 1) * PART_SIZE));
    const pname = count > 1 ? `${file.name}.part${String(i + 1).padStart(3, '0')}` : file.name;
    const inFile = await uploadBlob(blob, pname, (b) => onProg?.((done + b) / file.size), signal);
    const meta = i === 0
      ? { id, k: 'f', i, c: count, n: file.name, p: parent, m: mime, s: file.size, st: false, t: false, cr: now, e: now }
      : { id, k: 'f', i, c: count, n: file.name };
    const attributes = [new Api.DocumentAttributeFilename({ fileName: pname })];
    let thumbFile;
    if (i === 0 && thumb) {
      thumbFile = await uploadBlob(thumb.blob, 'thumb.jpg');
      if (mime.startsWith('video/')) attributes.push(new Api.DocumentAttributeVideo({ duration: thumb.dur || 0, w: thumb.w, h: thumb.h, supportsStreaming: true }));
      else attributes.push(new Api.DocumentAttributeImageSize({ w: thumb.w, h: thumb.h }));
    }
    const r = await client.invoke(new Api.messages.SendMedia({
      peer,
      media: new Api.InputMediaUploadedDocument({
        file: inFile,
        mimeType: count > 1 ? 'application/octet-stream' : (mime || 'application/octet-stream'),
        attributes,
        thumb: thumbFile,
        forceFile: true,
      }),
      message: caption(meta),
      randomId: generateRandomLong(),
    }));
    const msg = (r.updates || []).map((u) => u.message).find((m) => m?.media?.document);
    const doc = msg?.media?.document;
    item.parts.push({ i, msgId: msg?.id ?? findMsgId(r), size: doc ? Number(doc.size) : blob.size, doc, msg });
    if (i === 0) Object.assign(item, { msgId: msg?.id ?? findMsgId(r), meta, msg, ...pick(meta) });
    done += blob.size;
  }
  item.s = file.size;
  return item;
}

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

async function makeThumb(file, mime) {
  const draw = (src, w, h) => {
    const sc = Math.min(1, 320 / Math.max(w, h));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w * sc));
    c.height = Math.max(1, Math.round(h * sc));
    c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
    return new Promise((res) => c.toBlob((b) => res(b), 'image/jpeg', 0.6));
  };
  if (file.shared) {
    // File dari menu Bagikan: buat thumbnail hanya untuk gambar kecil
    if (!mime.startsWith('image/') || file.size > 20 * 1024 * 1024) return null;
    file = new Blob([await file.arrayBuffer()], { type: mime });
  }
  if (mime.startsWith('image/') && file.size < 60 * 1024 * 1024) {
    const bmp = await createImageBitmap(file);
    const blob = await draw(bmp, bmp.width, bmp.height);
    return blob && { blob, w: bmp.width, h: bmp.height };
  }
  if (mime.startsWith('video/')) {
    const url = URL.createObjectURL(file);
    try {
      const v = document.createElement('video');
      v.muted = true; v.preload = 'metadata'; v.playsInline = true; v.src = url;
      await withTimeout(new Promise((res, rej) => { v.onloadeddata = res; v.onerror = rej; }), 8000);
      const dur = isFinite(v.duration) ? v.duration : 0;
      v.currentTime = Math.min(dur * 0.2, 20) || 1;
      await withTimeout(new Promise((res) => { v.onseeked = res; }), 8000);
      const blob = await draw(v, v.videoWidth, v.videoHeight);
      return blob && { blob, w: v.videoWidth, h: v.videoHeight, dur: Math.round(dur) };
    } finally { URL.revokeObjectURL(url); }
  }
  return null;
}
const withTimeout = (p, ms) => Promise.race([p, sleep(ms).then(() => { throw new Error('timeout'); })]);

// ---------- download ----------
const cache = new Map(); // key -> Promise<Uint8Array>
const CACHE_MAX = 24;

async function refreshPart(part) {
  const [m] = await client.getMessages(peer, { ids: [part.msgId] });
  if (m?.media?.document) { part.doc = m.media.document; part.msg = m; }
}

async function fetchChunk(part, offset) {
  for (let a = 0; ; a++) {
    const d = part.doc;
    try {
      const sender = await client.getSender(d.dcId);
      const r = await client.invokeWithSender(new Api.upload.GetFile({
        location: new Api.InputDocumentFileLocation({ id: d.id, accessHash: d.accessHash, fileReference: d.fileReference, thumbSize: '' }),
        offset: bigInt(offset),
        limit: CHUNK,
      }), sender);
      return new Uint8Array(r.bytes);
    } catch (e) {
      if (e.errorMessage === 'FILE_REFERENCE_EXPIRED' && a < 2) { await refreshPart(part); continue; }
      if (e.seconds) { await sleep(e.seconds * 1000 + 300); continue; }
      if (a >= 4) throw e;
      await sleep(800 * (a + 1));
    }
  }
}

function chunk(part, offset) {
  const key = `${part.msgId}:${offset}`;
  if (cache.has(key)) {
    const p = cache.get(key);
    cache.delete(key); cache.set(key, p);
    return p;
  }
  const p = fetchChunk(part, offset);
  p.catch(() => cache.delete(key));
  cache.set(key, p);
  while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
  return p;
}

/** Baca byte [start, end] (inklusif) dari file, menyeberangi batas potongan bila perlu. */
export async function readRange(item, start, end, prefetch = 2) {
  const out = [];
  let pos = start;
  let base = 0;
  for (const part of item.parts) {
    const pEnd = base + part.size - 1;
    if (pos > pEnd) { base += part.size; continue; }
    while (pos <= Math.min(end, pEnd)) {
      const local = pos - base;
      const aligned = local - (local % CHUNK);
      const bytes = await chunk(part, aligned);
      for (let k = 1; k <= prefetch; k++) {
        const nx = aligned + k * CHUNK;
        if (nx < part.size) chunk(part, nx).catch(() => {});
      }
      const from = local - aligned;
      const to = Math.min(bytes.length, end - base - aligned + 1);
      if (to <= from) return concat(out);
      out.push(bytes.subarray(from, to));
      pos = base + aligned + to;
    }
    if (pos > end) break;
    base += part.size;
  }
  return concat(out);
}
function concat(list) {
  if (list.length === 1) return list[0];
  const n = list.reduce((a, b) => a + b.length, 0);
  const u = new Uint8Array(n);
  let o = 0;
  for (const b of list) { u.set(b, o); o += b.length; }
  return u;
}

/** Iterasi seluruh isi file per potongan (untuk menyimpan/unduh). */
export async function* iterFile(item, signal) {
  for (const part of item.parts) {
    for (let off = 0; off < part.size; off += CHUNK) {
      if (signal?.aborted) throw new Error('CANCELLED');
      const b = await chunk(part, off);
      for (let k = 1; k <= 3; k++) if (off + k * CHUNK < part.size) chunk(part, off + k * CHUNK).catch(() => {});
      yield b;
    }
  }
}

// ---------- thumbnail ----------
const thumbs = new Map();
let thumbBusy = 0;
const thumbQ = [];
export function thumbUrl(item) {
  if (thumbs.has(item.id)) return thumbs.get(item.id);
  const p = new Promise((res) => thumbQ.push([item, res]));
  thumbs.set(item.id, p);
  pumpThumbs();
  return p;
}
async function pumpThumbs() {
  while (thumbBusy < 3 && thumbQ.length) {
    const [item, res] = thumbQ.shift();
    thumbBusy++;
    (async () => {
      try {
        const sizes = (item.parts[0]?.doc?.thumbs || []).filter((t) => !(t instanceof Api.PhotoStrippedSize) && !(t instanceof Api.PhotoPathSize));
        if (!sizes.length) return res(null);
        const buf = await client.downloadMedia(item.parts[0].msg, { thumb: sizes[sizes.length - 1] });
        res(buf ? URL.createObjectURL(new Blob([buf], { type: 'image/jpeg' })) : null);
      } catch { res(null); }
      finally { thumbBusy--; pumpThumbs(); }
    })();
  }
}
