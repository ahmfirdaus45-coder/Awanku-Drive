// Inti Telegram (berjalan di Web Worker supaya enkripsi tidak bikin UI macet).
import { TelegramClient, Api } from 'telegram';
import { StringSession } from 'telegram/sessions';
import { computeCheck } from 'telegram/Password';
import { generateRandomLong } from 'telegram/Helpers';
import bigInt from 'big-integer';
import { Buffer } from 'buffer';

const API_ID = Number(import.meta.env.VITE_TG_API_ID || 0);
const API_HASH = String(import.meta.env.VITE_TG_API_HASH || '');

const TAG = '#awkdrive';
const CH_TITLE = 'Awanku Drive';
const CH_ABOUT = 'Penyimpanan file Awanku Drive. Jangan hapus atau ubah pesan di channel ini.';
export const PART_SIZE = 1950 * 1024 * 1024; // < 2 GB per pesan (4000 bagian x 512 KB)
const UP_PART = 512 * 1024;
export const CHUNK = 512 * 1024;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let emit = () => {};
export const setEmit = (f) => { emit = f; };

let client = null;
let peer = null;
let inputChannel = null;
const store = new Map(); // id -> item lengkap (dengan dokumen Telegram)

const saveSession = () => emit('session', client.session.save());

export async function connect({ session }) {
  if (!API_ID || !API_HASH) throw new Error('API Telegram belum diatur');
  client = new TelegramClient(new StringSession(session || ''), API_ID, API_HASH, {
    connectionRetries: Infinity,
    retryDelay: 2000,
    autoReconnect: true,
    useWSS: true,
    deviceModel: 'Awanku Drive',
    appVersion: '1.0',
    systemVersion: 'Web',
  });
  client.setLogLevel('error');
  await client.connect();
  return client.checkAuthorization();
}

// ---------- login ----------
export async function sendCode(phone) {
  const r = await client.sendCode({ apiId: API_ID, apiHash: API_HASH }, phone);
  saveSession();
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
export async function logout() {
  try { await client.invoke(new Api.auth.LogOut()); } catch {}
}

// ---------- channel penyimpanan ----------
function usePeer(id, hash) {
  peer = new Api.InputPeerChannel({ channelId: bigInt(id), accessHash: bigInt(hash) });
  inputChannel = new Api.InputChannel({ channelId: bigInt(id), accessHash: bigInt(hash) });
  emit('channel', `${id}:${hash}`);
}
export async function openStorage(saved) {
  if (saved) {
    const [id, hash] = saved.split(':');
    usePeer(id, hash);
    try {
      await client.invoke(new Api.channels.GetChannels({ id: [inputChannel] }));
      return;
    } catch {}
  }
  for await (const d of client.iterDialogs({})) {
    const c = d.entity;
    if (c instanceof Api.Channel && c.broadcast && c.creator && c.title === CH_TITLE) {
      return usePeer(c.id.toString(), c.accessHash.toString());
    }
  }
  const r = await client.invoke(new Api.channels.CreateChannel({ title: CH_TITLE, about: CH_ABOUT, broadcast: true }));
  const c = r.chats[0];
  usePeer(c.id.toString(), c.accessHash.toString());
}

// ---------- metadata ----------
// Batas caption Telegram 1024 karakter (UTF-16). Baris pertama cuma untuk dibaca manusia,
// jadi dipotong kalau perlu; data JSON di belakangnya tidak boleh terpotong.
const CAP_MAX = 1000;
/** Potong teks ke maks `n` satuan UTF-16 tanpa membelah emoji. */
function cut(t, n) {
  let out = '';
  for (const ch of t) { if (out.length + ch.length > n) break; out += ch; }
  return out;
}
function caption(meta) {
  let m = meta;
  let tail = `${TAG} ${JSON.stringify(m)}`;
  // nama sangat panjang: pendekkan nama yang disimpan, sisakan ekstensinya
  const ext = /\.[^.]{1,10}$/.exec(meta.n || '')?.[0] || '';
  for (let guard = 0; tail.length > CAP_MAX - 40 && m.n && guard < 20; guard++) {
    const base = m.n.endsWith('…' + ext) ? m.n.slice(0, -(ext.length + 1)) : m.n.slice(0, m.n.length - ext.length);
    const keep = Math.max(10, base.length - (tail.length - (CAP_MAX - 40)) - 2);
    m = { ...m, n: cut(base, keep) + '…' + ext };
    tail = `${TAG} ${JSON.stringify(m)}`;
    if (keep === 10) break;
  }
  let head = `${m.k === 'd' ? '📁 ' : ''}${m.n || ''}`;
  const room = CAP_MAX - tail.length - 2;
  if (head.length > room) head = room > 1 ? cut(head, room - 1) + '…' : '';
  return `${head}\n\n${tail}`;
}
function parseMeta(text) {
  const k = (text || '').lastIndexOf(TAG + ' ');
  if (k < 0) return null;
  try { return JSON.parse(text.slice(k + TAG.length + 1)); } catch { return null; }
}
const rid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
function pick(m) {
  return { n: m.n || 'Tanpa nama', p: m.p || 'root', m: m.m || '', s: m.s || 0, st: !!m.st, t: !!m.t, c: m.cr || 0, e: m.e || m.cr || 0 };
}
/** Versi ringan item untuk UI (bisa dikirim antar thread). */
function summary(it) {
  const o = { id: it.id, k: it.k, n: it.n, p: it.p, m: it.m, s: it.s, st: it.st, t: it.t, c: it.c, e: it.e };
  if (it.k === 'file') {
    o.broken = !!it.broken;
    o.pieces = it.parts.length;
    o.count = it.meta?.c || 1;
    o.hasThumb = (it.parts[0]?.doc?.thumbs || []).some((t) => !(t instanceof Api.PhotoStrippedSize) && !(t instanceof Api.PhotoPathSize));
  }
  return o;
}
const get = (id) => {
  const it = store.get(id);
  if (!it) throw new Error('Item tidak ditemukan, coba muat ulang');
  return it;
};

export async function loadAll() {
  const folders = new Map();
  const files = new Map();
  let n = 0;
  for await (const m of client.iterMessages(peer, {})) {
    if (++n % 200 === 0) emit('loadProgress', n);
    const meta = parseMeta(m.message);
    if (!meta || !meta.id) continue;
    if (meta.k === 'd') {
      folders.set(meta.id, { id: meta.id, k: 'folder', msgId: m.id, meta, ...pick(meta) });
    } else if (meta.k === 'f') {
      const doc = m.media?.document;
      if (!doc) continue;
      let f = files.get(meta.id);
      if (!f) files.set(meta.id, (f = { id: meta.id, k: 'file', parts: [], dup: [] }));
      const i = meta.i || 0;
      // Bagian ganda (pesan terkirim dua kali saat sinyal putus-nyambung): pakai yang paling lama,
      // sisanya dicatat supaya ikut terhapus saat file dihapus permanen.
      const old = f.parts.find((p) => p.i === i);
      if (old) {
        if (m.id > old.msgId) { f.dup.push(m.id); continue; }
        f.dup.push(old.msgId);
        f.parts.splice(f.parts.indexOf(old), 1);
      }
      f.parts.push({ i, msgId: m.id, size: Number(doc.size), doc, msg: m });
      if (i === 0) Object.assign(f, { msgId: m.id, meta, msg: m, ...pick(meta) });
    }
  }
  store.clear();
  for (const [k, v] of folders) store.set(k, v);
  for (const f of files.values()) {
    f.parts.sort((a, b) => a.i - b.i);
    if (!f.meta) { f.meta = { id: f.id, k: 'f', n: f.parts[0]?.msg?.message?.split('\n')[0] || 'File tanpa nama', p: 'root', c: 0 }; Object.assign(f, pick(f.meta)); }
    const want = f.meta.c || 1;
    f.broken = f.parts.length !== want || f.parts.some((p, i) => p.i !== i);
    if (!f.broken) f.s = f.parts.reduce((a, p) => a + p.size, 0);
    store.set(f.id, f);
  }
  return [...store.values()].map(summary);
}

export async function editMeta(id, patch) {
  const item = get(id);
  const meta = { ...item.meta, ...patch, e: Date.now() };
  try {
    await retry(() => client.invoke(new Api.messages.EditMessage({ peer, id: item.msgId, message: caption(meta) })));
  } catch (e) {
    if (e.errorMessage !== 'MESSAGE_NOT_MODIFIED') throw e;
  }
  item.meta = meta;
  Object.assign(item, pick(meta));
  if (item.k === 'file' && !item.broken) item.s = item.parts.reduce((a, p) => a + p.size, 0);
  return summary(item);
}

export async function createFolder(name, parent) {
  const now = Date.now();
  const meta = { id: rid(), k: 'd', n: name, p: parent, st: false, t: false, cr: now, e: now };
  const randomId = generateRandomLong();
  const r = await retry(() => client.invoke(new Api.messages.SendMessage({ peer, message: caption(meta), randomId })));
  const it = { id: meta.id, k: 'folder', msgId: findMsgId(r), meta, ...pick(meta) };
  store.set(it.id, it);
  return summary(it);
}

export async function deleteItems(ids) {
  const msgIds = [];
  for (const id of ids) {
    const it = store.get(id);
    if (!it) continue;
    if (it.k === 'folder') msgIds.push(it.msgId);
    else { it.parts.forEach((p) => msgIds.push(p.msgId)); (it.dup || []).forEach((d) => msgIds.push(d)); }
  }
  for (let i = 0; i < msgIds.length; i += 100) {
    const chunkIds = msgIds.slice(i, i + 100);
    await retry(() => client.invoke(new Api.channels.DeleteMessages({ channel: inputChannel, id: chunkIds })));
  }
  ids.forEach((id) => store.delete(id));
}

function findMsgId(updates) {
  const list = updates.updates || [];
  for (const u of list) if (u.message?.id) return u.message.id;
  for (const u of list) if (u instanceof Api.UpdateMessageID) return u.id;
  return updates.id;
}

// ---------- upload ----------
const FATAL = /^(FILE_PARTS_INVALID|FILE_PART_SIZE_INVALID|FILE_PART_TOO_BIG|FILE_PART_EMPTY|FILE_PART_INVALID|AUTH_KEY_UNREGISTERED|USER_DEACTIVATED|SESSION_REVOKED|CHANNEL_INVALID|CHAT_WRITE_FORBIDDEN|CHANNEL_PRIVATE|RANDOM_ID_DUPLICATE)/;

/** Jalankan fungsi Telegram dengan percobaan ulang: tahan sinyal putus sampai ~20 menit. */
let waitCount = 0; // berapa proses yang sedang menunggu koneksi (upload paralel)
const isFatal = (e) => {
  if (e.message === 'CANCELLED') return true;
  if (e.errorMessage && (FATAL.test(e.errorMessage) || /FILE_PART_\d+_MISSING/.test(e.errorMessage))) return true;
  // Permintaan yang memang ditolak server (bukan masalah sinyal) tidak perlu diulang 45 kali
  return [400, 401, 403, 406].includes(e.code);
};
async function retry(fn, signal) {
  let waiting = false;
  const done = () => { if (waiting) { waiting = false; if (--waitCount === 0) emit('netWait', false); } };
  for (let a = 0; ; a++) {
    try {
      if (signal?.aborted) throw new Error('CANCELLED');
      const r = await fn();
      done();
      return r;
    } catch (e) {
      const fatal = signal?.aborted || isFatal(e) || a >= 45;
      if (fatal) { done(); throw signal?.aborted ? new Error('CANCELLED') : e; }
      if (e.seconds) { await sleep(e.seconds * 1000 + 500); continue; }
      if (a >= 1 && !waiting) { waiting = true; if (waitCount++ === 0) emit('netWait', true); }
      await sleep(Math.min(30000, 1000 * 2 ** Math.min(a, 5)));
    }
  }
}

// bitset bagian yang sudah terkirim <-> teks rentang "0-99,101-120"
const encodeBits = (b) => {
  const out = [];
  for (let i = 0; i < b.length; i++) {
    if (!b[i]) continue;
    let j = i;
    while (j + 1 < b.length && b[j + 1]) j++;
    out.push(i === j ? `${i}` : `${i}-${j}`);
    i = j;
  }
  return out.join(',');
};
const decodeBits = (s, n) => {
  const b = new Uint8Array(n);
  for (const r of (s || '').split(',')) {
    if (!r) continue;
    const [x, y] = r.split('-').map(Number);
    for (let i = x; i <= (y ?? x) && i < n; i++) b[i] = 1;
  }
  return b;
};

async function uploadBlob(blob, name, { fileId, done, onProg, onPart, signal } = {}) {
  const total = Math.max(1, Math.ceil(blob.size / UP_PART));
  const big = blob.size > 10 * 1024 * 1024;
  fileId = fileId || generateRandomLong();
  const bits = done && done.length === total ? done : new Uint8Array(total);
  const partLen = (i) => Math.min(UP_PART, blob.size - i * UP_PART);
  let sent = 0;
  for (let i = 0; i < total; i++) if (bits[i]) sent += partLen(i);
  const sendPart = async (i) => {
    const bytes = Buffer.from(await blob.slice(i * UP_PART, (i + 1) * UP_PART).arrayBuffer());
    await retry(() => client.invoke(big
      ? new Api.upload.SaveBigFilePart({ fileId, filePart: i, fileTotalParts: total, bytes })
      : new Api.upload.SaveFilePart({ fileId, filePart: i, bytes })), signal);
  };
  const queue = [];
  for (let i = 0; i < total; i++) if (!bits[i]) queue.push(i);
  onProg?.(sent);
  const worker = async () => {
    while (queue.length) {
      if (signal?.aborted) throw new Error('CANCELLED');
      const i = queue.shift();
      await sendPart(i);
      bits[i] = 1;
      sent += partLen(i);
      onProg?.(sent);
      onPart?.(bits);
    }
  };
  await Promise.all(Array.from({ length: Math.min(big ? 3 : 1, Math.max(1, queue.length)) }, worker));
  const input = big
    ? new Api.InputFileBig({ id: fileId, parts: total, name })
    : new Api.InputFile({ id: fileId, parts: total, name, md5Checksum: '' });
  return { input, sendPart };
}

/**
 * Upload file (dipecah otomatis kalau > ~1,9 GB). Bisa melanjutkan dari `resume`:
 * { itemId, cr, piecesDone, cur: { piece, fileId, done } }.
 */
export async function uploadFile({ file, parent, mime, thumb, resume }, { onProg, onState, signal }) {
  const size = file.size;
  if (!(size > 0)) throw new Error(size === 0 ? 'File kosong tidak bisa diunggah' : 'Ukuran file tidak diketahui, tidak bisa diunggah');
  const count = Math.max(1, Math.ceil(size / PART_SIZE));
  const st = resume ? { ...resume } : { itemId: rid(), cr: Date.now(), piecesDone: 0, cur: null };
  const ex = store.get(st.itemId);
  if (ex?.k === 'file') {
    const have = new Set(ex.parts.map((p) => p.i));
    let k = 0;
    while (have.has(k)) k++;
    if (k !== st.piecesDone) { st.piecesDone = k; st.cur = null; }
    if (ex.meta?.cr) st.cr = ex.meta.cr;
  } else if (st.piecesDone > 0) {
    // Bagian lama tidak ditemukan di channel (mungkin terhapus): ulang dari awal
    st.piecesDone = 0;
    st.cur = null;
  }
  onState(st);
  const item = ex?.k === 'file' ? ex : { id: st.itemId, k: 'file', parts: [] };
  item.parts = item.parts.filter((p) => p.i < st.piecesDone);
  let lastState = 0;
  for (let i = st.piecesDone; i < count; i++) {
    const start = i * PART_SIZE;
    const blob = file.slice(start, Math.min(size, start + PART_SIZE));
    const pname = count > 1 ? `${file.name}.part${String(i + 1).padStart(3, '0')}` : file.name;
    const totalParts = Math.max(1, Math.ceil(blob.size / UP_PART));
    if (!st.cur || st.cur.piece !== i) st.cur = { piece: i, fileId: generateRandomLong().toString(), done: '' };
    const { input, sendPart } = await uploadBlob(blob, pname, {
      fileId: bigInt(st.cur.fileId),
      done: decodeBits(st.cur.done, totalParts),
      onProg: (b) => onProg((start + b) / size),
      onPart: (bits) => {
        st.cur.done = encodeBits(bits);
        if (Date.now() - lastState > 2000) { lastState = Date.now(); onState(st); }
      },
      signal,
    });
    const meta = i === 0
      ? { id: st.itemId, k: 'f', i, c: count, n: file.name, p: parent, m: mime, s: size, st: false, t: false, cr: st.cr, e: Date.now() }
      : { id: st.itemId, k: 'f', i, c: count, n: file.name };
    const attributes = [new Api.DocumentAttributeFilename({ fileName: pname })];
    let thumbFile;
    if (i === 0 && thumb?.buf) {
      try {
        thumbFile = (await uploadBlob(new Blob([thumb.buf]), 'thumb.jpg', { signal })).input;
        if (mime.startsWith('video/')) attributes.push(new Api.DocumentAttributeVideo({ duration: thumb.dur || 0, w: thumb.w, h: thumb.h, supportsStreaming: true }));
        else attributes.push(new Api.DocumentAttributeImageSize({ w: thumb.w, h: thumb.h }));
      } catch (e) {
        if (signal?.aborted) throw e;
        thumbFile = undefined;
      }
    }
    let r;
    for (let a = 0; ; a++) {
      try {
        r = await retry(() => client.invoke(new Api.messages.SendMedia({
          peer,
          media: new Api.InputMediaUploadedDocument({
            file: input,
            mimeType: count > 1 ? 'application/octet-stream' : (mime || 'application/octet-stream'),
            attributes,
            thumb: thumbFile,
            forceFile: true,
          }),
          message: caption(meta),
          randomId: generateRandomLong(),
        })), signal);
        break;
      } catch (e) {
        const miss = /FILE_PART_(\d+)_MISSING/.exec(e.errorMessage || '');
        if (!miss || a > 50) throw e;
        await sendPart(Number(miss[1])); // bagian yang hilang di server: kirim ulang
      }
    }
    const msg = (r.updates || []).map((u) => u.message).find((m) => m?.media?.document);
    const doc = msg?.media?.document;
    item.parts.push({ i, msgId: msg?.id ?? findMsgId(r), size: doc ? Number(doc.size) : blob.size, doc, msg });
    if (i === 0) Object.assign(item, { msgId: msg?.id ?? findMsgId(r), meta, msg, ...pick(meta) });
    st.piecesDone = i + 1;
    st.cur = null;
    onState(st);
  }
  item.parts.sort((a, b) => a.i - b.i);
  item.broken = false;
  item.s = size;
  if (!item.meta) item.meta = { id: item.id, k: 'f', c: count };
  store.set(item.id, item);
  return summary(item);
}

// ---------- download ----------
const cache = new Map();
const CACHE_MAX = 32;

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
      if (a >= 6) throw e;
      await sleep(800 * (a + 1));
    }
  }
}
function chunk(part, offset) {
  const key = `${part.msgId}:${offset}`;
  if (cache.has(key)) {
    const p = cache.get(key);
    cache.delete(key);
    cache.set(key, p);
    return p;
  }
  const p = fetchChunk(part, offset);
  p.catch(() => cache.delete(key));
  cache.set(key, p);
  while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
  return p;
}

/** Byte [start, end] inklusif, menyeberangi batas bagian bila perlu. */
export async function readRange(id, start, end, prefetch = 2) {
  const item = get(id);
  if (item.broken) throw new Error('Upload file ini belum selesai');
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
  if (list.length === 1) return list[0].slice();
  const n = list.reduce((a, b) => a + b.length, 0);
  const u = new Uint8Array(n);
  let o = 0;
  for (const b of list) { u.set(b, o); o += b.length; }
  return u;
}

export async function thumb(id) {
  const item = get(id);
  const sizes = (item.parts[0]?.doc?.thumbs || []).filter((t) => !(t instanceof Api.PhotoStrippedSize) && !(t instanceof Api.PhotoPathSize));
  if (!sizes.length) return null;
  const buf = await client.downloadMedia(item.parts[0].msg, { thumb: sizes[sizes.length - 1] });
  return buf ? new Uint8Array(buf) : null;
}
