// Inti Telegram (berjalan di Web Worker supaya enkripsi tidak bikin UI macet).
import { TelegramClient, Api } from 'telegram';
import { StringSession } from 'telegram/sessions';
import { computeCheck } from 'telegram/Password';
import { generateRandomLong } from 'telegram/Helpers';
import { MTProtoSender } from 'telegram/network';
import bigInt from 'big-integer';
import { Buffer } from 'buffer';
import { authResult, isAuthLost } from '../authstate.js';
import { readSpan } from './span.js';
import { abortable, usable } from './upnet.js';
import { stallGuard, retireSender } from './stall.js';
import { loginToken } from '../tdlink.js';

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
// Selesai setelah pemuatan pertama (berhasil atau gagal). Aksi pada item menunggu ini, supaya
// daftar dari cache bisa langsung dipakai saat aplikasi dibuka.
let markLoaded;
export const loaded = new Promise((r) => { markLoaded = r; });

const saveSession = () => emit('session', client.session.save());
/** Untuk fitur pemindahan dari link (remote.js). */
export const live = () => ({ client, peer, API_ID, API_HASH });

// Cek channel tersimpan dikirim bersamaan dengan cek sesi (bukan berurutan), supaya membuka Drive hemat satu
// kali bolak-balik ke server Telegram. Hasilnya dipakai openStorage().
let preChan = null;
const chanOf = (saved) => { const [id, hash] = saved.split(':'); return new Api.InputChannel({ channelId: bigInt(id), accessHash: bigInt(hash) }); };
export async function connect({ session, channel, pending }) {
  if (!API_ID || !API_HASH) throw new Error('API Telegram belum diatur');
  client = new TelegramClient(new StringSession(session || pending || ''), API_ID, API_HASH, {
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
  if (!session) return authResult(false);
  preChan = null;
  if (channel && /^-?\d+:-?\d+$/.test(channel)) {
    const p = client.invoke(new Api.channels.GetChannels({ id: [chanOf(channel)] })).then(() => null, (e) => e);
    preChan = { saved: channel, p };
  }
  // Jangan pakai client.checkAuthorization(): error apa pun (timeout, jaringan, server sibuk) dianggap
  // "belum login", sehingga app minta login ulang padahal sesinya masih berlaku.
  return authResult(true, await probeAuth());
}

/** Cek sesi ke server utama Telegram. Hasil: null kalau berlaku, atau error terakhir. Dicoba beberapa kali. */
export async function probeAuth(tries = 3) {
  let last = null;
  for (let i = 0; i < tries; i++) {
    try {
      await client.invoke(new Api.updates.GetState());
      return null;
    } catch (e) {
      last = e;
      if (isAuthLost(e)) return e; // jawaban pasti dari Telegram, tidak perlu diulang
      if (i < tries - 1) await sleep(1500 * (i + 1));
    }
  }
  return last || new Error('tidak diketahui');
}

// ---------- login ----------
export async function sendCode(phone) {
  // Sesi baru disimpan setelah login berhasil, supaya login yang belum selesai tidak dikira "sesi dicabut"
  const r = await client.sendCode({ apiId: API_ID, apiHash: API_HASH }, phone);
  return { hash: r.phoneCodeHash, session: client.session.save() }; // sambungan sementara, untuk melanjutkan langkah kode (src/loginstep.js)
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
/** Profil akun Telegram yang sedang masuk (untuk halaman Akun & Pengaturan). */
export async function me() {
  const u = await client.getMe();
  return { first: u?.firstName || '', last: u?.lastName || '', user: u?.username || '', phone: u?.phone || '' };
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
    const pre = preChan?.saved === saved ? preChan.p : null;
    preChan = null;
    try {
      const err = pre ? await pre : null;
      if (err) throw err;
      if (!pre) await client.invoke(new Api.channels.GetChannels({ id: [inputChannel] }));
      return;
    } catch (e) {
      // Hanya cari ulang channel kalau Telegram memang menolak channel ini. Kalau cuma jaringan/timeout,
      // pakai channel tersimpan supaya Drive tetap terbuka (daftar dari cache) dan tersinkron nanti.
      if (isAuthLost(e)) throw e;
      if (!/^(CHANNEL_|CHAT_|PEER_ID_INVALID)/.test(e?.errorMessage || '')) return;
    }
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
// Baris pertama hanya tampilan di Telegram; dipendekkan supaya keterangan tidak melewati batas 1024 karakter.
const short = (n, max) => (n.length > max ? n.slice(0, max - 1) + '…' : n);
const caption = (meta) => `${meta.k === 'd' ? '📁 ' : ''}${short(meta.n || '', 80)}\n\n${TAG} ${JSON.stringify(meta)}`;
/** Nama maks. 200 karakter (ekstensi tetap), supaya muat di keterangan Telegram. */
export function clipName(n) {
  n = String(n || '').replace(/[\r\n\t]+/g, ' ').trim() || 'Tanpa nama';
  if (n.length <= 200) return n;
  const dot = n.lastIndexOf('.');
  const ext = dot > 0 && n.length - dot <= 12 ? n.slice(dot) : '';
  return n.slice(0, 200 - ext.length - 1) + '…' + ext;
}
/** Deskripsi file/folder: maks. 300 karakter, spasi berlebih dirapikan (baris baru tetap). */
export function clipDesc(d) {
  d = String(d || '').replace(/\r/g, '').replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  return d.length > 300 ? d.slice(0, 300).trimEnd() : d;
}
function parseMeta(text) {
  // Tanda asli selalu sesudah baris kosong; nama file yang memuat "#awkdrive " tidak boleh mengecoh
  const t = text || '';
  let k = t.indexOf('\n\n' + TAG + ' ');
  k = k >= 0 ? k + 2 : t.lastIndexOf(TAG + ' ');
  if (k < 0) return null;
  try { return JSON.parse(t.slice(k + TAG.length + 1)); } catch { return null; }
}
const rid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
function pick(m) {
  return { n: m.n || 'Tanpa nama', p: m.p || 'root', m: m.m || '', s: m.s || 0, st: !!m.st, t: !!m.t, td: m.td || 0, vg: m.vg || '', vh: !!m.vh, fc: m.fc || '', ds: m.ds || '', c: m.cr || 0, e: m.e || m.cr || 0 };
}
/** Versi ringan item untuk UI (bisa dikirim antar thread). */
function summary(it) {
  const o = { id: it.id, k: it.k, n: it.n, p: it.p, m: it.m, s: it.s, st: it.st, t: it.t, td: it.td, vg: it.vg, vh: it.vh, fc: it.fc || '', ds: it.ds || '', c: it.c, e: it.e };
  if (it.k === 'file') {
    o.broken = !!it.broken;
    o.pieces = it.parts.length;
    o.count = it.meta?.c || 1;
    // Tanda subtitle dari server, untuk daftar hardsub (src/hardlist.js)
    for (const k of ['sb', 'si', 'hs']) if (it.meta?.[k]) o[k] = it.meta[k];
    o.hasThumb = !!it.meta?.tm || (it.parts[0]?.doc?.thumbs || []).some((t) => !(t instanceof Api.PhotoStrippedSize) && !(t instanceof Api.PhotoPathSize));
  }
  return o;
}
const get = (id) => {
  const it = store.get(id);
  if (!it) throw new Error('Item tidak ditemukan, coba muat ulang');
  return it;
};

// Item yang dibuat/diunggah selama pemuatan berjalan, supaya tidak hilang saat daftar diganti.
// Begitu juga ubahan nama/lokasi dan penghapusan selama pemuatan.
let addedDuringLoad = null, editedDuringLoad = null, deletedDuringLoad = null;
const remember = (it) => { store.set(it.id, it); addedDuringLoad?.set(it.id, it); };
let loading = null;
// Daftar dari channel sudah pernah terbaca utuh. Sebelum itu store bisa kosong (pemuatan pertama gagal):
// hapus dan lanjutkan upload tidak boleh menganggap "tidak ada" sebagai "sudah tidak ada".
let storeOk = false;
export function loadAll() {
  // Dua permintaan muat ulang bersamaan cukup dijalankan sekali
  if (!loading) {
    addedDuringLoad = new Map(); editedDuringLoad = new Map(); deletedDuringLoad = new Set();
    loading = loadAllInner().finally(() => { loading = null; addedDuringLoad = editedDuringLoad = deletedDuringLoad = null; markLoaded(); });
  }
  return loading;
}
async function loadAllInner() {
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
      if (!f) files.set(meta.id, (f = { id: meta.id, k: 'file', parts: [], extra: [] }));
      const i = meta.i || 0;
      // Bagian kembar (pesan terkirim dua kali): pakai yang paling lama, sisanya hanya ikut dihapus.
      // Pesan dibaca dari yang terbaru, jadi yang belakangan dibaca adalah yang lebih lama.
      const dup = f.parts.findIndex((p) => p.i === i);
      if (dup >= 0) { f.extra.push(f.parts[dup].msgId); f.parts.splice(dup, 1); }
      f.parts.push({ i, msgId: m.id, size: Number(doc.size), doc, msg: m });
      if (i === 0) Object.assign(f, { msgId: m.id, meta, msg: m, ...pick(meta) });
    }
  }
  store.clear();
  for (const [k, v] of folders) store.set(k, v);
  for (const [k, v] of addedDuringLoad || []) if (!folders.has(k) && !files.has(k)) store.set(k, v);
  for (const f of files.values()) {
    f.parts.sort((a, b) => a.i - b.i);
    if (!f.meta) { f.meta = { id: f.id, k: 'f', n: f.parts[0]?.msg?.message?.split('\n')[0] || 'File tanpa nama', p: 'root', c: 0 }; Object.assign(f, pick(f.meta)); }
    const want = f.meta.c || 1;
    f.broken = f.parts.length !== want || f.parts.some((p, i) => p.i !== i);
    if (!f.broken) f.s = f.parts.reduce((a, p) => a + p.size, 0);
    store.set(f.id, f);
  }
  // Upload berpotongan yang selesai saat daftar sedang dibaca: pembacaan bisa baru melihat sebagian
  // potongannya; versi lengkap dari upload yang dipakai, bukan yang tampak rusak.
  for (const [k, v] of addedDuringLoad || []) if (!v.broken && store.get(k)?.broken) store.set(k, v);
  for (const [k, meta] of editedDuringLoad || []) {
    const it = store.get(k);
    if (it && (it.meta?.e || 0) < (meta.e || 0)) { it.meta = meta; Object.assign(it, pick(meta)); }
  }
  for (const k of deletedDuringLoad || []) store.delete(k);
  storeOk = true;
  return [...store.values()].map(summary);
}

// Dua ubahan untuk item yang sama bersamaan (mis. tanggal sampah otomatis + Pulihkan) dulu sama-sama mulai dari
// keterangan lama, dan yang terakhir sampai menimpa yang lain (item bisa balik ke Sampah). Sekarang antre per item.
const editQ = new Map();
export function editMeta(id, patch) {
  const r = (editQ.get(id) || Promise.resolve()).catch(() => {}).then(() => editMetaNow(id, patch));
  editQ.set(id, r);
  r.catch(() => {}).finally(() => { if (editQ.get(id) === r) editQ.delete(id); });
  return r;
}
async function editMetaNow(id, patch) {
  const item = get(id);
  if (patch.n != null) patch = { ...patch, n: clipName(patch.n) };
  if (patch.ds != null) patch = { ...patch, ds: clipDesc(patch.ds) };
  const meta = { ...item.meta, ...patch, e: Date.now() };
  if (!meta.ds) delete meta.ds;
  // Keterangan Telegram maks. 1024 karakter: deskripsi dipendekkan kalau perlu supaya tetap muat
  while (meta.ds && caption(meta).length > 1024) meta.ds = meta.ds.slice(0, Math.max(0, meta.ds.length - Math.max(8, caption(meta).length - 1024))).trimEnd();
  if (meta.ds === '') delete meta.ds;
  try {
    // Dicoba ulang saat koneksi putus sebentar, seperti upload
    await retry(() => client.invoke(new Api.messages.EditMessage({ peer, id: item.msgId, message: caption(meta) })));
  } catch (e) {
    if (e.errorMessage !== 'MESSAGE_NOT_MODIFIED') throw e;
  }
  item.meta = meta;
  Object.assign(item, pick(meta));
  editedDuringLoad?.set(id, meta);
  if (item.k === 'file' && !item.broken) item.s = item.parts.reduce((a, p) => a + p.size, 0);
  return summary(item);
}

export async function createFolder(name, parent) {
  const now = Date.now();
  const meta = { id: rid(), k: 'd', n: clipName(name), p: parent, st: false, t: false, cr: now, e: now };
  // randomId tetap supaya percobaan ulang tidak membuat folder dobel
  const randomId = generateRandomLong();
  let msgId;
  try {
    const r = await retry(() => client.invoke(new Api.messages.SendMessage({ peer, message: caption(meta), randomId })));
    msgId = findMsgId(r);
  } catch (e) {
    if (e.errorMessage !== 'RANDOM_ID_DUPLICATE') throw e;
    msgId = await findSentFolder(meta.id);
    if (!msgId) throw e;
  }
  const it = { id: meta.id, k: 'folder', msgId, meta, ...pick(meta) };
  remember(it);
  return summary(it);
}

/**
 * Salin file: kirim ulang dokumen yang sama (tanpa unggah ulang) dengan id dan nama baru.
 * File asli tidak diubah. Kalau gagal di tengah, bagian salinan yang sudah terkirim dihapus lagi.
 */
export async function copyFile(id, name, parent) {
  const src = get(id);
  if (src.k !== 'file' || src.broken || !src.parts.length) throw new Error('File ini tidak bisa disalin');
  const now = Date.now();
  const count = src.parts.length;
  const n = clipName(name);
  const item = { id: rid(), k: 'file', parts: [], extra: [] };
  try {
    for (const part of src.parts) {
      const i = part.i;
      const meta = i === 0
        ? { id: item.id, k: 'f', i, c: count, n, p: parent || 'root', m: src.m, s: src.s, st: false, t: false, cr: now, e: now, ...(src.meta?.tm ? { tm: src.meta.tm } : {}) }
        : { id: item.id, k: 'f', i, c: count, n };
      const randomId = generateRandomLong();
      let msg;
      for (let a = 0; ; a++) {
        const d = part.doc;
        try {
          const r = await retry(() => client.invoke(new Api.messages.SendMedia({
            peer,
            media: new Api.InputMediaDocument({ id: new Api.InputDocument({ id: d.id, accessHash: d.accessHash, fileReference: d.fileReference }) }),
            message: caption(meta),
            randomId,
          })));
          msg = (r.updates || []).map((u) => u.message).find((m) => m?.media?.document);
          if (!msg) msg = { id: findMsgId(r), media: { document: d } };
          break;
        } catch (e) {
          if (e.errorMessage === 'FILE_REFERENCE_EXPIRED' && a < 2) { await refreshPart(part); continue; }
          if (e.errorMessage === 'RANDOM_ID_DUPLICATE') { msg = await findSent(item.id, i); if (msg) break; }
          throw e;
        }
      }
      const doc = msg.media.document;
      item.parts.push({ i, msgId: msg.id, size: Number(doc.size), doc, msg });
      if (i === 0) Object.assign(item, { msgId: msg.id, meta, msg, ...pick(meta) });
    }
  } catch (e) {
    const ids = item.parts.map((p) => p.msgId).filter(Boolean);
    if (ids.length) await client.invoke(new Api.channels.DeleteMessages({ channel: inputChannel, id: ids })).catch(() => {});
    throw e;
  }
  item.broken = false;
  item.s = item.parts.reduce((a, p) => a + p.size, 0);
  remember(item);
  return summary(item);
}

// ---------- bagikan link ----------
// File dikirim ulang (tanpa unggah ulang) ke channel lain milik pengguna: channel publik (link t.me)
// atau channel privat tempat bot bagikan jadi admin (link lewat Vercel). Channel penyimpanan tidak disentuh.
const sharePeer = (key) => {
  const [id, hash] = String(key || '').split(':');
  if (!id || !hash) throw new Error('Channel bagikan belum dipilih');
  return { p: new Api.InputPeerChannel({ channelId: bigInt(id), accessHash: bigInt(hash) }), c: new Api.InputChannel({ channelId: bigInt(id), accessHash: bigInt(hash) }), id };
};

/** Channel siaran yang dikelola pengguna (selain penyimpanan Drive): [{ key, id, title, username }]. */
export async function shareChannels() {
  const out = [];
  const own = peer?.channelId?.toString();
  for await (const d of client.iterDialogs({})) {
    const c = d.entity;
    if (!(c instanceof Api.Channel) || !c.broadcast || c.left) continue;
    if (!c.creator && !c.adminRights?.postMessages) continue;
    if (c.id.toString() === own || c.title === CH_TITLE) continue;
    out.push({ key: `${c.id}:${c.accessHash}`, id: c.id.toString(), title: c.title || '', username: c.username || c.usernames?.find((u) => u.active)?.username || '' });
  }
  return out;
}

/** Kirim file ke channel bagikan. Hasil: [{ i, msgId, size }] per bagian, urut. */
export async function shareTo(id, key) {
  const src = get(id);
  if (src.k !== 'file' || src.broken || !src.parts.length) throw new Error('File ini tidak bisa dibagikan');
  const { p, c } = sharePeer(key);
  const sent = [];
  const count = src.parts.length;
  try {
    for (const part of src.parts) {
      const randomId = generateRandomLong();
      for (let a = 0; ; a++) {
        const d = part.doc;
        try {
          const r = await retry(() => client.invoke(new Api.messages.SendMedia({
            peer: p,
            media: new Api.InputMediaDocument({ id: new Api.InputDocument({ id: d.id, accessHash: d.accessHash, fileReference: d.fileReference }) }),
            message: count > 1 ? `${short(src.n, 900)} (bagian ${part.i + 1} dari ${count})` : short(src.n, 1000),
            randomId,
          })));
          sent.push({ i: part.i, msgId: findMsgId(r), size: part.size });
          break;
        } catch (e) {
          if (e.errorMessage === 'FILE_REFERENCE_EXPIRED' && a < 2) { await refreshPart(part); continue; }
          throw e;
        }
      }
    }
  } catch (e) {
    const ids = sent.map((x) => x.msgId).filter(Boolean);
    if (ids.length) await client.invoke(new Api.channels.DeleteMessages({ channel: c, id: ids })).catch(() => {});
    throw e;
  }
  return sent;
}

/** Hentikan bagikan: hapus pesan salinan di channel bagikan. File di Drive tidak tersentuh. */
export async function unshare(key, ids) {
  const { c } = sharePeer(key);
  const list = (ids || []).map(Number).filter((x) => x > 0);
  if (list.length) await retry(() => client.invoke(new Api.channels.DeleteMessages({ channel: c, id: list })));
  return true;
}

/**
 * Simpan daftar isi situs (JSON) di channel bagikan. Kalau sudah ada (oldId), pesannya disunting supaya
 * alamat situs tidak berubah. Hasil: id pesan manifest.
 */
export async function publishManifest(key, json, oldId) {
  const { p } = sharePeer(key);
  const file = await client.uploadFile({ file: new File([json], 'awanku-situs.json', { type: 'application/json' }), workers: 1 });
  const media = new Api.InputMediaUploadedDocument({
    file,
    mimeType: 'application/json',
    attributes: [new Api.DocumentAttributeFilename({ fileName: 'awanku-situs.json' })],
  });
  const caption = '#awksite Daftar isi situs Awanku Drive. Jangan dihapus selama situs masih dipakai.';
  if (oldId) {
    try {
      await retry(() => client.invoke(new Api.messages.EditMessage({ peer: p, id: Number(oldId), media, message: caption })));
      return Number(oldId);
    } catch (e) {
      // Pesan lama sudah dihapus: buat baru (alamat situs ikut berubah)
      if (!/MESSAGE_ID_INVALID|MESSAGE_EDIT_TIME_EXPIRED|MESSAGE_AUTHOR_REQUIRED/.test(e.errorMessage || '')) throw e;
    }
  }
  const r = await retry(() => client.invoke(new Api.messages.SendMedia({ peer: p, media, message: caption, randomId: generateRandomLong() })));
  return findMsgId(r);
}

export async function deleteItems(ids) {
  // Dulu: pemuatan pertama gagal -> store kosong -> tidak ada yang terhapus tapi dilaporkan berhasil, lalu app
  // membuang salinan offline dan menghentikan link bagikan. Item kembali lagi saat sinkron berikutnya.
  if (!storeOk && ids.some((id) => !store.has(id))) throw new Error('Daftar Drive belum termuat. Muat ulang dulu, lalu coba lagi');
  const msgIds = [];
  // Foto gambar kecil yang masih dipakai item lain (di luar yang dihapus). Dulu diperiksa per file dengan
  // memindai seluruh daftar dan ids.includes: kosongkan sampah ribuan item bisa menahan worker bermenit-menit.
  const del = new Set(ids);
  const tmUsed = new Set();
  for (const o of store.values()) if (!del.has(o.id) && o.meta?.tm) tmUsed.add(o.meta.tm);
  const tmGone = new Set();
  for (const id of ids) {
    const it = store.get(id);
    if (!it) continue;
    if (it.k === 'folder') msgIds.push(it.msgId);
    else {
      it.parts.forEach((p) => msgIds.push(p.msgId));
      (it.extra || []).forEach((x) => msgIds.push(x));
      // Foto gambar kecil ikut dihapus kalau tidak dipakai salinan file ini
      const tm = it.meta?.tm;
      if (tm && !tmUsed.has(tm) && !tmGone.has(tm)) { tmGone.add(tm); msgIds.push(tm); }
    }
  }
  for (let i = 0; i < msgIds.length; i += 100) {
    const chunk = msgIds.slice(i, i + 100);
    await retry(() => client.invoke(new Api.channels.DeleteMessages({ channel: inputChannel, id: chunk })));
  }
  ids.forEach((id) => { store.delete(id); deletedDuringLoad?.add(id); addedDuringLoad?.delete(id); });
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
// Banyak jalur unggah/unduh berjalan bersamaan: tanda "Menunggu koneksi" hanya tampil selama ada jalur yang benar-benar menunggu,
// dan baru hilang setelah semua jalur pulih (dulu satu jalur lambat menyalakannya walau jalur lain lancar, atau sebaliknya)
let netWaiters = 0;
async function retry(fn, signal) {
  let waiting = false;
  const done = () => { if (waiting) { waiting = false; netWaiters = Math.max(0, netWaiters - 1); if (!netWaiters) emit('netWait', false); } };
  for (let a = 0; ; a++) {
    try {
      if (signal?.aborted) throw new Error('CANCELLED');
      // Batal langsung berlaku, walau permintaan yang sedang jalan belum dijawab
      const r = await (signal ? abortable(fn(), signal) : fn());
      done();
      return r;
    } catch (e) {
      // Kesalahan permintaan (kode 400-an selain batas laju 420) tidak akan sembuh dengan dicoba ulang
      const badReq = e.code >= 400 && e.code < 500 && e.code !== 420 && !e.seconds;
      const fatal = signal?.aborted || e.message === 'CANCELLED' || badReq || (e.errorMessage && FATAL.test(e.errorMessage)) || /FILE_PART_\d+_MISSING/.test(e.errorMessage || '') || a >= 45;
      if (fatal) { done(); throw signal?.aborted ? new Error('CANCELLED') : e; }
      // Jeda/Batal harus langsung berlaku juga saat menunggu (batas laju Telegram bisa beberapa menit)
      const nap = (ms) => abortable(sleep(ms), signal).catch((x) => { done(); throw x; });
      if (e.seconds) { await nap(e.seconds * 1000 + 500); continue; }
      if (a >= 1 && !waiting) { waiting = true; if (!netWaiters++) emit('netWait', true); }
      await nap(Math.min(30000, 1000 * 2 ** Math.min(a, 5)));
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

// ---------- koneksi tambahan khusus upload ----------
// Satu koneksi ke Telegram cuma sanggup mengirim beberapa ratus KB/detik karena tiap bagian ditunggu
// balasannya. Aplikasi Telegram resmi memakai beberapa koneksi sekaligus untuk upload; di sini juga.
// Koneksi memakai kunci sesi yang sudah ada (hanya dibaca, sesi tidak diubah) ke server media DC sendiri.
const UP_CONNS = 4; // koneksi tambahan
const UP_PER_CONN = 2; // bagian yang dikirim bersamaan per koneksi
const UP_IDLE_MS = 60 * 1000;
const UP_SEND_MS = 60 * 1000; // batas waktu satu bagian lewat koneksi tambahan
let upPool = null; // Promise<sender[]>
let upUsers = 0;
let upIdle = null;

let openUpSender = async () => {
  const dcId = client.session.dcId;
  const key = client.session.getAuthKey(dcId);
  if (!dcId || !key?.getKey?.()) return null;
  const sender = new MTProtoSender(key, {
    logger: client._log,
    dcId,
    retries: 2,
    delay: 1000,
    autoReconnect: true,
    connectTimeout: 10,
    authKeyCallback: () => {}, // jangan pernah menyimpan kunci baru ke sesi
    isMainSender: false,
    onConnectionBreak: () => { sender.__dead = true; },
    client,
    securityChecks: true,
    _exportedSenderPromises: new Map(),
    reconnectRetries: 3,
  });
  const dc = await client.getDC(dcId, true);
  const conn = sender.connect(new client._connection({
    ip: dc.ipAddress,
    port: dc.port,
    dcId,
    loggers: client._log,
    proxy: client._proxy,
    testServers: client.testServers,
    socket: client.networkSocket,
  }), false);
  let ok;
  try {
    ok = await Promise.race([conn, sleep(15000).then(() => { throw new Error('timeout'); })]);
  } catch (e) {
    // Koneksi yang terlambat tersambung sesudah batas waktu dulu dibiarkan hidup (WebSocket & ping terus jalan)
    closeUpSender(sender);
    conn.then(() => closeUpSender(sender), () => {});
    throw e;
  }
  if (ok === false) { closeUpSender(sender); return null; }
  sender.dcId = dcId;
  sender.userDisconnected = false;
  return sender;
};
const closeUpSender = (s) => { try { s.disconnect(); } catch {} };

// Koneksi tambahan yang sudah mati (putus, atau kiriman terlalu lama) tidak pernah pulih sendiri. Antrean upload
// beruntun (cadangan galeri, banyak video) meminjam kumpulan yang sama terus-menerus sehingga kumpulan itu tidak pernah
// dibuat ulang; dulu sesudah satu sinyal putus, semua upload berikutnya hanya lewat koneksi utama (lambat).
const UP_REFILL_MS = 30 * 1000;
let upRefillAt = 0;
const upGone = (s) => !s || s.__dead || (!s.isReconnecting && !s.isConnected());
async function borrowUpSenders() {
  upUsers++;
  clearTimeout(upIdle);
  if (!upPool) {
    upRefillAt = Date.now();
    upPool = Promise.all(Array.from({ length: UP_CONNS }, () => openUpSender().catch(() => null)))
      .then((list) => list.filter(Boolean));
  } else if (Date.now() - upRefillAt > UP_REFILL_MS) {
    upRefillAt = Date.now();
    upPool = upPool.catch(() => []).then(async (list) => {
      const live = list.filter((x) => !upGone(x));
      if (live.length >= UP_CONNS) return list;
      list.filter(upGone).forEach((x) => x && closeUpSender(x));
      const add = await Promise.all(Array.from({ length: UP_CONNS - live.length }, () => openUpSender().catch(() => null)));
      return [...live, ...add.filter(Boolean)];
    });
  }
  return upPool;
}
function releaseUpSenders() {
  upUsers = Math.max(0, upUsers - 1);
  if (upUsers || !upPool) return;
  clearTimeout(upIdle);
  upIdle = setTimeout(async () => {
    if (upUsers || !upPool) return;
    const p = upPool;
    upPool = null;
    (await p.catch(() => [])).forEach(closeUpSender);
  }, UP_IDLE_MS);
}

async function uploadBlob(blob, name, { fileId, done, onProg, onPart, signal } = {}) {
  const total = Math.max(1, Math.ceil(blob.size / UP_PART));
  const big = blob.size > 10 * 1024 * 1024;
  fileId = fileId || generateRandomLong();
  const bits = done && done.length === total ? done : new Uint8Array(total);
  const partLen = (i) => Math.min(UP_PART, blob.size - i * UP_PART);
  let sent = 0;
  for (let i = 0; i < total; i++) if (bits[i]) sent += partLen(i);
  const queue = [];
  for (let i = 0; i < total; i++) if (!bits[i]) queue.push(i);
  // File kecil cukup lewat koneksi utama; mulai ~4 MB pakai koneksi tambahan.
  const pooled = queue.length >= 8;
  const senders = pooled ? await borrowUpSenders() : [];
  const make = (i, bytes) => (big
    ? new Api.upload.SaveBigFilePart({ fileId, filePart: i, fileTotalParts: total, bytes })
    : new Api.upload.SaveFilePart({ fileId, filePart: i, bytes }));
  // Kirim lewat koneksi tambahan ke-`slot`; kalau koneksinya putus, pakai koneksi utama.
  // Koneksi tambahan yang gagal menyambung ulang membiarkan permintaannya menggantung selamanya,
  // jadi tiap kiriman dibatasi waktunya; koneksi itu lalu tidak dipakai lagi.
  const send = (req, slot) => {
    const s = senders.length ? senders[slot % senders.length] : null;
    if (s && usable(s)) {
      let t;
      return Promise.race([
        client.invokeWithSender(req, s),
        new Promise((_, rej) => { t = setTimeout(() => { s.__dead = true; rej(new Error('UP_SENDER_TIMEOUT')); }, UP_SEND_MS); }),
      ]).finally(() => clearTimeout(t));
    }
    return client.invoke(req);
  };
  const sendPart = async (i, slot = 0) => {
    const bytes = Buffer.from(await blob.slice(i * UP_PART, (i + 1) * UP_PART).arrayBuffer());
    await retry(() => send(make(i, bytes), slot), signal);
  };
  onProg?.(sent);
  // Baca bagian berikutnya selagi bagian sekarang dikirim, supaya jaringan tidak menunggu pembacaan file.
  const read = (i) => blob.slice(i * UP_PART, (i + 1) * UP_PART).arrayBuffer().then((b) => Buffer.from(b));
  // Satu jalur gagal: jalur lain berhenti juga, supaya tidak terus mengirim bagian file yang sudah gagal.
  // Jalur yang sedang menunggu jawaban/percobaan ulang (bisa sampai ~20 menit) ikut dihentikan lewat sinyal lokal:
  // dulu jalur itu tetap jalan sesudah upload dinyatakan gagal, tanda "Menunggu koneksi" tidak hilang, dan
  // "Coba lagi" membuat rombongan jalur kedua di file yang sama.
  let stop = false;
  const lac = new AbortController();
  const onOuter = () => lac.abort();
  if (signal?.aborted) lac.abort(); else signal?.addEventListener('abort', onOuter, { once: true });
  const worker = async (slot) => {
    try {
      await lane(slot);
    } catch (e) {
      stop = true;
      queue.length = 0;
      lac.abort();
      throw e;
    }
  };
  const lane = async (slot) => {
    let next = queue.length ? queue.shift() : -1;
    let nextBytes = next >= 0 ? read(next) : null;
    while (next >= 0 && !stop) {
      if (lac.signal.aborted) throw new Error('CANCELLED');
      const i = next;
      const bytes = await nextBytes;
      next = queue.length ? queue.shift() : -1;
      nextBytes = next >= 0 ? read(next) : null;
      nextBytes?.catch(() => {});
      await retry(() => send(make(i, bytes), slot), lac.signal);
      if (stop) return;
      bits[i] = 1;
      sent += partLen(i);
      onProg?.(sent);
      onPart?.(bits);
    }
  };
  const lanes = senders.length ? senders.length * UP_PER_CONN : big ? 4 : 3;
  try {
    await Promise.all(Array.from({ length: Math.min(lanes, Math.max(1, queue.length)) }, (_, k) => worker(k)));
  } finally {
    signal?.removeEventListener('abort', onOuter);
    if (pooled) releaseUpSenders();
  }
  if (signal?.aborted) throw new Error('CANCELLED');
  const input = big
    ? new Api.InputFileBig({ id: fileId, parts: total, name })
    : new Api.InputFile({ id: fileId, parts: total, name, md5Checksum: '' });
  return { input, sendPart };
}

const partial = new Map(); // itemId -> item yang sebagian bagiannya sudah terkirim

/**
 * Upload file (dipecah otomatis kalau > ~1,9 GB). Bisa melanjutkan dari `resume`:
 * { itemId, cr, piecesDone, cur: { piece, fileId, done } }.
 */
export async function uploadFile({ file, parent, mime, thumb, resume, name: wanted }, { onProg, onState, signal }) {
  const size = file.size;
  if (!(size > 0)) throw new Error(size === 0 ? 'File kosong tidak bisa diunggah' : 'Ukuran file tidak diketahui, tidak bisa diunggah');
  const count = Math.max(1, Math.ceil(size / PART_SIZE));
  const name = clipName(wanted || file.name);
  const st = resume ? { ...resume } : { itemId: rid(), cr: Date.now(), piecesDone: 0, cur: null };
  // Item setengah jadi dari percobaan sebelumnya di sesi ini (belum ada di daftar sampai selesai)
  let ex = store.get(st.itemId) || partial.get(st.itemId);
  if (!ex && st.piecesDone > 0 && !storeOk) {
    // Melanjutkan upload besar sebelum daftar terbaca: baca dulu, jangan langsung ulang dari nol
    // (bagian 1,95 GB yang sudah terkirim dulu dikirim ulang dan jadi pesan kembar)
    await loadAll().catch(() => {});
    if (!storeOk) throw new Error('Daftar Drive belum termuat, upload dilanjutkan nanti');
    ex = store.get(st.itemId) || partial.get(st.itemId);
  }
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
  let lastState = 0, restarts = 0;
  for (let i = st.piecesDone; i < count; i++) {
    const start = i * PART_SIZE;
    const blob = file.slice(start, Math.min(size, start + PART_SIZE));
    const pname = count > 1 ? `${name}.part${String(i + 1).padStart(3, '0')}` : name;
    const totalParts = Math.max(1, Math.ceil(blob.size / UP_PART));
    if (!st.cur || st.cur.piece !== i) st.cur = { piece: i, fileId: generateRandomLong().toString(), done: '', rnd: generateRandomLong().toString() };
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
      ? { id: st.itemId, k: 'f', i, c: count, n: name, p: parent, m: mime, s: size, st: false, t: false, cr: st.cr, e: Date.now() }
      : { id: st.itemId, k: 'f', i, c: count, n: name };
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
    let r, msg;
    // randomId tetap sama di setiap percobaan ulang: Telegram mengabaikan kiriman kembar,
    // jadi koneksi putus setelah terkirim tidak membuat bagian dobel. Disimpan di keadaan upload sebelum dikirim,
    // supaya Jeda/Batal tepat saat kiriman akhir lalu Lanjutkan juga tidak menggandakan pesan.
    if (!st.cur.rnd) st.cur.rnd = generateRandomLong().toString();
    onState(st);
    const randomId = bigInt(st.cur.rnd);
    let restart = false;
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
          randomId,
        })), signal);
        break;
      } catch (e) {
        // Sudah terkirim di percobaan sebelumnya (koneksi putus sebelum jawaban sampai): pakai pesan itu
        if (e.errorMessage === 'RANDOM_ID_DUPLICATE') {
          msg = await findSent(st.itemId, i);
          if (msg) break;
          throw e;
        }
        const miss = /FILE_PART_(\d+)_MISSING/.exec(e.errorMessage || '');
        if (!miss) throw e;
        // Telegram membuang bagian yang dikirim lama sebelumnya (upload dilanjutkan jauh hari kemudian):
        // kalau yang hilang banyak, kirim ulang potongan ini dari awal daripada satu-satu selamanya
        if (a >= 8) { restart = true; break; }
        await sendPart(Number(miss[1])); // bagian yang hilang di server: kirim ulang
      }
    }
    if (restart) {
      if (++restarts > 2) throw new Error('Bagian file di Telegram hilang terus, coba unggah ulang');
      st.cur = { piece: i, fileId: generateRandomLong().toString(), done: '', rnd: generateRandomLong().toString() };
      onState(st);
      i--;
      continue;
    }
    if (!msg) msg = (r.updates || []).map((u) => u.message).find((m) => m?.media?.document);
    const doc = msg?.media?.document;
    const msgId = msg?.id ?? findMsgId(r);
    item.parts.push({ i, msgId, size: doc ? Number(doc.size) : blob.size, doc, msg });
    if (i === 0) Object.assign(item, { msgId, meta, msg, ...pick(meta) });
    if (i + 1 < count) partial.set(item.id, item);
    st.piecesDone = i + 1;
    st.cur = null;
    onState(st);
  }
  item.parts.sort((a, b) => a.i - b.i);
  item.broken = false;
  item.s = size;
  if (!item.meta) item.meta = { id: item.id, k: 'f', c: count };
  partial.delete(item.id);
  remember(item);
  return summary(item);
}

/** Cari pesan bagian `i` dari item `id` di antara pesan terbaru channel. */
async function findSent(id, i) {
  const hit = (m) => { const meta = parseMeta(m.message); return meta?.id === id && (meta.i || 0) === i && m.media?.document; };
  // Lanjutan upload bisa terjadi lama sesudahnya (pesan lain sudah menumpuk): cari menurut id dulu, lalu pesan terbaru
  let searchErr = null;
  try {
    for await (const m of client.iterMessages(peer, { search: id, limit: 50 })) if (hit(m)) return m;
  } catch (e) { searchErr = e; }
  for await (const m of client.iterMessages(peer, { limit: 200 })) if (hit(m)) return m;
  // Pencarian gagal dan tidak ketemu di 200 pesan terbaru: belum tentu belum terkirim. Jangan bilang "tidak ada"
  // (pemanggil lalu mengunggah ulang dan file jadi dobel); biar dicoba lagi nanti.
  if (searchErr) throw searchErr;
  return null;
}

/** Cari pesan folder `id` di antara pesan terbaru channel. */
async function findSentFolder(id) {
  for await (const m of client.iterMessages(peer, { limit: 50 })) {
    if (parseMeta(m.message)?.id === id) return m.id;
  }
  return null;
}

// ---------- download ----------
const cache = new Map();
const CACHE_MAX = 32;

async function refreshPart(part) {
  const [m] = await client.getMessages(peer, { ids: [part.msgId] });
  if (m?.media?.document) { part.doc = m.media.document; part.msg = m; }
}
// 25 dtk, bukan 12: satu permintaan 512 KB di data seluler lemah (<45 KB/dtk) butuh lebih dari 12 dtk, dulu selalu
// dianggap macet, sambungannya diputus, dan unduhan/putar video gagal sesudah 7 percobaan
const guard = stallGuard({ ms: 25000 });
async function fetchChunk(part, offset) {
  for (let a = 0; ; a++) {
    // File yang baru diunggah kadang tercatat tanpa data dokumen (balasan Telegram tidak membawanya):
    // ambil dari pesannya dulu, supaya bisa langsung dibuka tanpa memuat ulang daftar
    if (!part.doc) await refreshPart(part).catch(() => {});
    const d = part.doc;
    if (!d) { if (a >= 2) throw new Error('File belum siap di Telegram. Coba lagi sebentar lagi.'); await sleep(800 * (a + 1)); continue; }
    let used = null;
    try {
      const r = await guard(d.dcId, async () => {
        const want = client.getSender(d.dcId);
        used = client._exportedSenderPromises.get(d.dcId);
        const sender = await want;
        used = client._exportedSenderPromises.get(d.dcId);
        if (sender.userDisconnected) throw Object.assign(new Error('Sambungan ke Telegram terputus'), { stalled: true });
        // Langsung lewat sender: jeda (FLOOD_WAIT) langsung dilaporkan dan ditunggu di bawah, bukan ditunggu diam-diam
        // di dalam library sehingga terlihat seperti sambungan macet
        return sender.send(new Api.upload.GetFile({
          location: new Api.InputDocumentFileLocation({ id: d.id, accessHash: d.accessHash, fileReference: d.fileReference, thumbSize: '' }),
          offset: bigInt(offset),
          limit: CHUNK,
        }));
      });
      return new Uint8Array(r.bytes);
    } catch (e) {
      if (e?.stalled) retireSender(client, d.dcId, used);
      if (/^FILE_REFERENCE_/.test(e?.errorMessage || '') && a < 3) { await refreshPart(part).catch(() => {}); continue; }
      if (e?.seconds) { await sleep(e.seconds * 1000 + 300); continue; }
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

/** Byte [start, end] inklusif, menyeberangi batas bagian bila perlu (file 4 GB+ = beberapa pesan). */
export async function readRange(id, start, end, prefetch = 2) {
  const item = get(id);
  if (item.broken) throw new Error('Upload file ini belum selesai');
  return readSpan(item.parts, start, end, (pi, off) => chunk(item.parts[pi], off), { prefetch, chunk: CHUNK });
}

// ---------- mesin Telegram native di APK (TDLib, lihat src/tdnative.js) ----------

/** Id channel Drive (angka, sebagai teks) untuk TDLib. */
export function tdChannel() {
  if (!peer) throw new Error('Penyimpanan belum terbuka');
  return String(peer.channelId);
}

/** Letak file di channel: id pesan + ukuran tiap bagian, supaya TDLib bisa membaca langsung. */
export async function tdInfo(id) {
  await loaded;
  const it = get(id);
  if (it.k !== 'file' || it.broken || !it.parts.length) throw new Error('File belum lengkap');
  return { chan: tdChannel(), parts: it.parts.map((p) => [p.msgId, p.size]) };
}

/**
 * Setujui login mesin native ("Tautkan perangkat") dengan login aplikasi ini, jadi tidak perlu kode OTP.
 * link: tg://login?token=<base64url> dari TDLib.
 */
export async function tdAccept(link) {
  const b = loginToken(link);
  if (!client) throw new Error('Belum tersambung ke Telegram');
  await client.invoke(new Api.auth.AcceptLoginToken({ token: Buffer.from(b, 'base64') }));
  return 'ok';
}

/** Upload lewat TDLib: id item + keterangan, formatnya sama dengan uploadFile() (satu bagian). */
export function tdUpMeta({ name, parent, mime, size, itemId, cr }) {
  const now = Date.now();
  const meta = { id: itemId || rid(), k: 'f', i: 0, c: 1, n: clipName(name), p: parent, m: mime, s: size, st: false, t: false, cr: cr || now, e: now };
  return { meta, caption: caption(meta), chan: tdChannel() };
}

/** Upload TDLib selesai: catat item di daftar (data dokumen diambil dari pesannya). */
export async function tdUpDone({ meta, msgId, size }) {
  const part = { i: 0, msgId, size };
  await refreshPart(part).catch(() => {});
  if (part.doc) part.size = Number(part.doc.size);
  const item = { id: meta.id, k: 'file', parts: [part], extra: [], msgId, meta, msg: part.msg, ...pick(meta), broken: false };
  item.s = part.size;
  remember(item);
  return summary(item);
}

/** Upload TDLib yang mungkin sudah terkirim sebelum aplikasi sempat mencatatnya. */
export async function tdUpFind(id) {
  const m = await findSent(id, 0);
  return m ? { msgId: m.id, size: Number(m.media.document.size) } : null;
}

export async function thumb(id) {
  const item = get(id);
  // Gambar kecil yang dibuat belakangan oleh server untuk file lama: foto kecil terpisah, ditautkan lewat meta.tm
  if (item.meta?.tm && !item.parts[0]?.doc?.thumbs?.length) {
    const [m] = await client.getMessages(peer, { ids: [item.meta.tm] });
    if (!m?.media?.photo) return null;
    const buf = await client.downloadMedia(m, {});
    return buf ? new Uint8Array(buf) : null;
  }
  for (let a = 0; ; a++) {
    const sizes = (item.parts[0]?.doc?.thumbs || []).filter((t) => !(t instanceof Api.PhotoStrippedSize) && !(t instanceof Api.PhotoPathSize));
    if (!sizes.length) return null;
    try {
      const buf = await client.downloadMedia(item.parts[0].msg, { thumb: sizes[sizes.length - 1] });
      return buf ? new Uint8Array(buf) : null;
    } catch (e) {
      // Aplikasi sudah lama terbuka: izin unduh dari Telegram kedaluwarsa, minta yang baru lalu coba sekali lagi
      if (a > 0 || !/^FILE_REFERENCE_/.test(e?.errorMessage || '')) throw e;
      await refreshPart(item.parts[0]);
    }
  }
}
