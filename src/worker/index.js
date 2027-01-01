// Web Worker: menjalankan klien Telegram di luar thread UI.
import './shim.js';
import * as core from './core.js';
import * as remote from './remote.js';
import { isAuthLost } from '../authstate.js';

const post = (msg, transfer = []) => self.postMessage(msg, transfer);
core.setEmit((name, data) => post({ t: 'ev', name, data }));

const errOut = (e) => ({ message: e?.message || String(e), errorMessage: e?.errorMessage, seconds: e?.seconds, code: e?.code });
// Sesi dicabut (misal dikeluarkan lewat Telegram > Perangkat): beri tahu UI supaya kembali ke layar masuk.
// Error sesi dari satu permintaan (misal unduhan dari server file Telegram lain) dipastikan dulu ke server
// utama. Login hanya dilupakan kalau server utama juga bilang sesi sudah tidak berlaku.
let authLostSent = false;
let verifying = null;
const checkAuth = (e) => {
  if (authLostSent || verifying || !isAuthLost(e)) return;
  verifying = core.probeAuth()
    .then((err) => {
      if (!authLostSent && err && isAuthLost(err)) { authLostSent = true; post({ t: 'ev', name: 'authLost', data: err.errorMessage }); }
    })
    .catch(() => {})
    .finally(() => { verifying = null; });
};
const jobs = new Map(); // jobId -> AbortController
const cancelledEarly = new Set(); // dibatalkan sebelum upload sempat mulai

// ---- permintaan dari worker ke thread utama (baca file dari menu Bagikan Android) ----
let reqSeq = 0;
const pending = new Map();
function request(fn, args) {
  return new Promise((res, rej) => {
    const id = ++reqSeq;
    pending.set(id, { res, rej });
    post({ t: 'req', id, fn, args });
  });
}
function b64ToBytes(b64) {
  const s = atob(b64);
  const u = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
  return u;
}
let readQ = Promise.resolve();
class SharedSlice {
  constructor(f, a, b) { this.f = f; this.a = a; this.size = Math.max(0, b - a); }
  slice(x = 0, y = this.size) { return new SharedSlice(this.f, this.a + x, this.a + Math.min(y, this.size)); }
  arrayBuffer() {
    // dibaca berurutan supaya sumber yang tidak bisa di-seek tetap lancar
    const run = async () => {
      const out = new Uint8Array(this.size);
      let o = 0;
      while (o < this.size) {
        const len = Math.min(2 * 1024 * 1024, this.size - o);
        const b = b64ToBytes(await request('readShared', { id: this.f.id, offset: this.a + o, length: len }));
        if (!b.length) throw new Error('File sumber terputus');
        out.set(b, o);
        o += b.length;
      }
      return out.buffer;
    };
    const p = readQ.then(run, run);
    readQ = p.catch(() => {});
    return p;
  }
}
class SharedFileReader {
  constructor(info) { Object.assign(this, info); }
  slice(a = 0, b = this.size) { return new SharedSlice(this, a, Math.min(b, this.size)); }
}

function toB64(u8) {
  let s = '';
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
  return btoa(s);
}

const api = {
  connect: core.connect,
  sendCode: core.sendCode,
  signIn: core.signIn,
  signInPassword: core.signInPassword,
  logout: core.logout,
  me: core.me,
  openStorage: core.openStorage,
  loadAll: core.loadAll,
  editMeta: core.editMeta,
  createFolder: core.createFolder,
  copyFile: core.copyFile,
  shareChannels: core.shareChannels,
  shareTo: core.shareTo,
  unshare: core.unshare,
  publishManifest: core.publishManifest,
  deleteItems: core.deleteItems,
  thumb: core.thumb,
  tdChannel: core.tdChannel,
  tdInfo: core.tdInfo,
  tdAccept: core.tdAccept,
  tdUpMeta: core.tdUpMeta,
  tdUpDone: core.tdUpDone,
  tdUpFind: core.tdUpFind,
  linkServer: remote.linkServer,
  linkServerPassword: remote.linkServerPassword,
  cancelLinkServer: remote.cancelLinkServer,
  helperStart: remote.helperStart,
  helperCode: remote.helperCode,
  helperResume: remote.helperResume,
  helperPassword: remote.helperPassword,
  helperCancel: remote.helperCancel,
  listJobs: remote.listJobs,
  subStatus: remote.subStatus,
  addJob: remote.addJob,
  editJob: remote.editJob,
  deleteJobs: remote.deleteJobs,
  getConfig: remote.getConfig,
  saveConfig: remote.saveConfig,
  async readAt(id, offset, length, b64, prefetch = 3) {
    const u = await core.readRange(id, offset, offset + length - 1, prefetch);
    return b64 ? toB64(u) : u;
  },
  async uploadFile(opts) {
    const { jobId } = opts;
    const ac = new AbortController();
    if (cancelledEarly.delete(jobId)) throw new Error('CANCELLED');
    jobs.set(jobId, ac);
    const file = opts.file.shared ? new SharedFileReader(opts.file) : opts.file;
    let lastP = 0;
    try {
      return await core.uploadFile({ ...opts, file }, {
        signal: ac.signal,
        onProg: (p) => {
          const now = Date.now();
          if (now - lastP > 300 || p >= 1) { lastP = now; post({ t: 'ev', name: 'upProg', data: { jobId, p } }); }
        },
        onState: (st) => post({ t: 'ev', name: 'upState', data: { jobId, st: JSON.parse(JSON.stringify(st)) } }),
      });
    } finally {
      jobs.delete(jobId);
    }
  },
};

// Fungsi yang butuh daftar item lengkap: tunggu pemuatan pertama selesai.
const NEED_STORE = new Set(['tdUpDone', 'tdUpFind', 'getConfig', 'saveConfig', 'listJobs', 'subStatus', 'addJob', 'editJob', 'deleteJobs', 'copyFile', 'shareTo', 'publishManifest', 'editMeta', 'deleteItems', 'thumb', 'readAt', 'uploadFile']);

self.onmessage = async (e) => {
  const m = e.data;
  if (m.t === 'call') {
    try {
      if (NEED_STORE.has(m.fn)) await core.loaded;
      let val = await api[m.fn](...(m.args || []));
      const transfer = [];
      if (val instanceof Uint8Array) { val = val.buffer.byteLength === val.byteLength ? val.buffer : val.slice().buffer; transfer.push(val); }
      post({ t: 'ret', id: m.id, ok: true, val }, transfer);
    } catch (err) {
      if (m.fn !== 'logout' && m.fn !== 'connect') checkAuth(err);
      post({ t: 'ret', id: m.id, ok: false, err: errOut(err) });
    }
  } else if (m.t === 'res') {
    const p = pending.get(m.id);
    if (!p) return;
    pending.delete(m.id);
    m.ok ? p.res(m.val) : p.rej(Object.assign(new Error(m.err?.message || 'Gagal'), m.err || {}));
  } else if (m.t === 'cancel') {
    const ac = jobs.get(m.jobId);
    if (ac) ac.abort();
    else cancelledEarly.add(m.jobId);
  } else if (m.t === 'range') {
    // permintaan streaming dari service worker, dijawab langsung lewat port
    const port = e.ports[0];
    try {
      await core.loaded;
      const u = await core.readRange(m.id, m.start, m.end);
      const buf = u.buffer.byteLength === u.byteLength ? u.buffer : u.slice().buffer;
      port.postMessage({ ok: true, buf }, [buf]);
    } catch (err) {
      checkAuth(err);
      port.postMessage({ ok: false, err: String(err?.message || err) });
    }
  }
};
