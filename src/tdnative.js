// Mesin Telegram native di APK (TDLib, library resmi Telegram; lihat android/.../Td.java).
//
// Video diputar langsung lewat TDLib, tidak lagi lewat klien Telegram di WebView. TDLib butuh login sendiri.
// Login itu dibuat otomatis dengan cara "Tautkan perangkat": TDLib meminta token, lalu login aplikasi ini
// menyetujuinya (tanpa kode OTP). Akun dengan verifikasi 2 langkah diminta kata sandi Telegram sekali.
// Selama mesin native belum siap, semuanya tetap jalan lewat cara lama.
import { Capacitor, registerPlugin } from '@capacitor/core';
import * as tg from './tg.js';
import { slots, progressWatch, watchJob, retry, sentError } from './tdguard.js';

const TD = Capacitor.isNativePlatform() ? registerPlugin('Td') : null;
export const tdSupported = !!TD;

let st = { state: 'off' };
let fail = '';
let chatOk = false;
let lastLink = '';
let autoQr = false;   // login otomatis sudah dicoba sekali di sesi ini
let pwAsked = false;  // kata sandi sudah ditanyakan otomatis sekali
let accepting = false;
let autoAcceptOff = false; // persetujuan otomatis gagal bukan karena token kedaluwarsa: jangan diulang tiap link QR baru
let pwOpen = null;          // dialog kata sandi yang sedang terbuka (supaya tidak muncul dua kali)
let note = null;            // galat terakhir jalur native yang membuat upload/unduh beralih ke cara lama
let hooks = { onChange() {}, toast() {}, ask: null };

const changed = () => { try { hooks.onChange(); } catch {} };
const msgOf = (e) => tg.errText(e);

/** Mesin native siap membaca file Drive. */
export const tdReady = () => st.state === 'ready' && chatOk;

async function ensureChat() {
  if (chatOk) return;
  try {
    const channelId = await tg.remote('tdChannel');
    await TD.chat({ channelId });
    chatOk = true;
    fail = '';
  } catch (e) {
    fail = 'Channel Drive belum terbaca: ' + msgOf(e);
  }
  changed();
}

async function accept(link) {
  if (accepting || !link || link === lastLink) return;
  accepting = true;
  lastLink = link;
  try {
    await tg.remote('tdAccept', link);
    fail = '';
  } catch (e) {
    const m = e?.errorMessage || '';
    // Token kedaluwarsa: TDLib sendiri akan memberi link baru
    if (!/AUTH_TOKEN_EXPIRED|AUTH_TOKEN_INVALID/.test(m)) {
      // Gagal karena alasan lain (mis. sesi terlalu baru): link QR berikutnya tidak disetujui otomatis lagi
      // sampai pengguna memilih "Coba lagi" di Pengaturan
      autoAcceptOff = true;
      fail = /SESSION_TOO_FRESH/.test(m)
        ? 'Login aplikasi ini masih terlalu baru untuk menyetujui perangkat lain. Coba lagi besok, atau masuk pakai kode.'
        : 'Login otomatis gagal: ' + msgOf(e);
    }
  } finally {
    accepting = false;
    changed();
  }
}

async function onState(s) {
  if (!s) return;
  st = s;
  if (s.state !== 'ready') chatOk = false;
  changed();
  if (s.state === 'phone' && !autoQr) {
    autoQr = true;
    TD.qr().catch((e) => { fail = 'Login otomatis gagal: ' + msgOf(e); changed(); });
  } else if (s.state === 'qr') {
    if (!autoAcceptOff) accept(s.link);
  } else if (s.state === 'password' && !pwAsked) {
    pwAsked = true;
    askPassword();
  } else if (s.state === 'ready') {
    ensureChat();
  }
}

/** Minta kata sandi Telegram. Kalau dialognya sedang terbuka (dari onState dan codeLogin), pakai yang sama. */
function askPassword(err = '') {
  if (!pwOpen) pwOpen = askPasswordNow(err).finally(() => { pwOpen = null; });
  return pwOpen;
}

async function askPasswordNow(err) {
  if (!hooks.ask) return;
  for (;;) {
    const pw = await hooks.ask({
      title: 'Kata sandi Telegram',
      text: `Pemutar video sekarang memakai mesin Telegram native yang lebih cepat. Akun kamu memakai verifikasi 2 langkah, jadi masukkan kata sandi Telegram sekali saja.${st.hint ? ` Petunjuk: ${st.hint}` : ''}`,
      type: 'password',
      ok: 'Sambungkan',
      err,
    });
    if (!pw) return;
    try {
      await TD.password({ password: pw });
      hooks.toast('Mesin native tersambung');
      return;
    } catch (e) {
      if (/PASSWORD_HASH_INVALID/.test(e?.message || '')) { err = 'Kata sandi salah, coba lagi.'; continue; }
      fail = msgOf(e);
      changed();
      return;
    }
  }
}

/** Login cadangan lewat nomor HP + kode dari Telegram (kalau cara otomatis tidak bisa). */
async function codeLogin() {
  if (!hooks.ask) return;
  const phone = await hooks.ask({ title: 'Nomor HP Telegram', text: 'Kode masuk dikirim ke aplikasi Telegram kamu.', type: 'tel', ok: 'Kirim kode' });
  if (!phone) return;
  let p = phone.replace(/[^\d+]/g, '');
  if (p.startsWith('0')) p = '+62' + p.slice(1);
  if (!p.startsWith('+')) p = '+' + p;
  try {
    // Dari langkah QR harus mulai ulang dulu supaya nomor HP bisa dipakai
    if (st.state === 'qr') {
      autoQr = true;
      await TD.logout();
      for (let i = 0; i < 40 && st.state !== 'phone'; i++) await new Promise((r) => setTimeout(r, 250));
    }
    await TD.phone({ phone: p });
    let err = '';
    for (;;) {
      const code = await hooks.ask({ title: 'Kode dari Telegram', text: `Cek chat dari akun resmi "Telegram", dikirim ke ${p}.`, type: 'code', ok: 'Masuk', err });
      if (!code) return;
      try { await TD.code({ code: code.replace(/\D/g, '') }); break; } catch (e) {
        if (/PHONE_CODE_INVALID/.test(e?.message || '')) { err = 'Kode salah, coba lagi.'; continue; }
        throw e;
      }
    }
    if (st.state === 'password') await askPassword();
  } catch (e) {
    fail = msgOf(e);
    changed();
  }
}

/** Hidupkan mesin native (sekali, sesudah Drive terbuka). */
export async function tdBoot(h = {}) {
  if (!TD) return;
  hooks = { ...hooks, ...h };
  const apiId = Number(import.meta.env.VITE_TG_API_ID || 0);
  const apiHash = String(import.meta.env.VITE_TG_API_HASH || '');
  if (!apiId || !apiHash) return;
  try {
    await TD.addListener('state', onState);
    await onState(await TD.init({ apiId, apiHash }));
  } catch (e) {
    fail = msgOf(e);
    changed();
  }
}

/** Letak file di Telegram untuk pemutar native, atau null (pemutar memakai cara lama). */
export async function tdInfo(it) {
  if (!tdReady()) return null;
  try { return await tg.remote('tdInfo', it.id); } catch { return null; }
}

let saveSeq = 0;
let saveWired = null;
const saveProg = new Map();

/**
 * Simpan file ke Documents/<path> lewat TDLib (native). Hasil { where, uri }, atau null kalau mesin native
 * belum siap (pemanggil memakai cara lama). Batal lewat signal (error 'CANCELLED').
 */
export async function tdSave(item, path, onProg, signal) {
  const info = await tdInfo(item);
  if (!info) return null;
  if (!saveWired) {
    saveWired = TD.addListener('save', ({ jid, done, total }) => saveProg.get(jid)?.(total ? Math.min(1, done / total) : 0));
  }
  await saveWired;
  const jid = `s${Date.now()}_${++saveSeq}`;
  saveProg.set(jid, (p) => onProg?.(p));
  const stop = () => TD.cancelSave({ jid }).catch(() => {});
  signal?.addEventListener('abort', stop);
  try {
    if (signal?.aborted) throw new Error('CANCELLED');
    const r = await TD.save({ jid, chan: info.chan, parts: info.parts, path });
    onProg?.(1);
    return { where: r.where, uri: r.uri };
  } catch (e) {
    if (signal?.aborted || /CANCELLED/.test(e?.message || '')) throw new Error('CANCELLED');
    throw e;
  } finally {
    signal?.removeEventListener('abort', stop);
    saveProg.delete(jid);
  }
}

// ---------- upload ----------
const TD_MAX = 1950 * 1024 * 1024; // file lebih besar dipecah, tetap lewat cara lama
// Upload native yang berjalan bersamaan dibatasi 3, sama dengan jumlah thread upload di TdPlugin.java. Kalau penuh,
// file berikutnya langsung lewat cara lama (tidak mengantre di Java, jadi penjaga macet di bawah tidak salah hitung).
// Slot baru dilepas saat Java benar-benar selesai, bukan saat JS menyerah.
const upSlots = slots(3);
const UP_STALL = 5 * 60 * 1000; // 5 menit tanpa kemajuan = macet
let upWired = null;
const upProg = new Map();
const b64 = (buf) => {
  const u = new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
  return btoa(s);
};

/** Catat upload native yang sudah terkirim. Dicoba ulang; kalau tetap gagal, galat bertanda sent (jangan unggah ulang). */
async function upDone(meta, msgId, size) {
  try {
    return await retry(() => tg.remote('tdUpDone', { meta, msgId, size }));
  } catch (e) {
    throw sentError('File sudah terkirim, tapi belum tercatat di daftar', e);
  }
}

/**
 * Upload file dari HP (menu Bagikan / pemilih file) lewat TDLib. Hasil ringkasan item, atau null kalau
 * mesin native belum siap / file tidak cocok / sudah 3 upload native berjalan (pemanggil memakai cara lama).
 * Batal: error 'CANCELLED'. Macet 5 menit atau mesin native terputus: upload native dibatalkan lalu Error biasa
 * (pemanggil beralih ke cara lama), kecuali file sudah terkirim penuh: galat bertanda sent (lihat sentError).
 */
export async function tdUpload({ file, parent, mime, name, thumb, resume, jobId, onProg, onState }) {
  if (!TD || !file?.shared || !(file.size > 0) || file.size > TD_MAX) return null;
  // Upload yang sudah mulai lewat cara lama dilanjutkan dengan cara itu juga
  if (resume && !resume.td) return null;
  if (!resume?.td && !tdReady()) return null;
  const { meta, caption, chan } = await tg.remote('tdUpMeta', { name, parent, mime, size: file.size, itemId: resume?.itemId, cr: resume?.cr });
  if (resume?.td) {
    // Aplikasi sempat mati / pencatatan gagal: mungkin sudah terkirim (diperiksa lewat cara lama, tidak butuh TDLib)
    // Gagal memeriksa (sinyal belum pulih) bukan berarti belum terkirim: dulu dianggap belum, lalu diunggah ulang (dobel)
    const hit = await tg.remote('tdUpFind', meta.id).catch((e) => { throw sentError('Belum bisa memeriksa channel, dicoba lagi nanti', e); });
    if (hit) return upDone(meta, hit.msgId, hit.size);
    if (!tdReady()) return null;
  }
  const jid = String(jobId);
  const args = {
    jid, shareId: file.id, name: meta.n, size: file.size, chan, caption,
    ...(thumb?.buf ? { thumb: b64(thumb.buf), tw: thumb.w, th: thumb.h } : {}),
  };
  if (!upWired) upWired = TD.addListener('up', ({ jid: j, done, total }) => upProg.get(j)?.(done, total));
  await upWired;
  if (!upSlots.take()) return null;
  onState?.({ itemId: meta.id, cr: meta.cr, piecesDone: 0, cur: null, td: 1 });
  const watch = progressWatch(UP_STALL);
  upProg.set(jid, (done, total) => {
    watch.seen(done);
    onProg?.(total ? Math.min(1, done / total) : 0);
  });
  let r;
  try {
    const job = Promise.resolve().then(() => TD.upload(args));
    job.then(() => upSlots.free(), () => upSlots.free());
    r = await watchJob(job, {
      why() {
        const down = st.state !== 'ready';
        if (!down && !watch.stalled()) return null;
        // Sudah terkirim penuh: pesannya mungkin sudah ada di channel, jangan diulang lewat cara lama
        if (watch.done >= file.size) return sentError('File mungkin sudah terkirim, perlu diperiksa');
        return new Error(down ? 'Mesin native terputus saat upload' : 'Upload lewat mesin native macet');
      },
      cancel: () => TD.cancelUpload({ jid }).catch(() => {}),
    });
  } catch (e) {
    if (/CANCELLED/.test(e?.message || '')) throw new Error('CANCELLED');
    throw e;
  } finally {
    upProg.delete(jid);
  }
  onProg?.(1);
  return upDone(meta, r.msgId, file.size);
}

export function tdCancelUpload(jobId) {
  if (TD) TD.cancelUpload({ jid: String(jobId) }).catch(() => {});
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Keluarkan login mesin native. Juga kalau mesinnya belum dihidupkan di sesi ini (mis. "Lupa PIN" di layar kunci
 * sebelum Drive terbuka): dihidupkan dulu sebentar supaya login lama yang tersimpan di HP ikut terhapus.
 */
export async function tdLogout() {
  if (!TD) return;
  try {
    let s = (await TD.state())?.state;
    if (s === 'off') {
      const apiId = Number(import.meta.env.VITE_TG_API_ID || 0);
      const apiHash = String(import.meta.env.VITE_TG_API_HASH || '');
      if (!apiId || !apiHash) return;
      s = (await TD.init({ apiId, apiHash }))?.state;
      for (let i = 0; i < 12 && (s === 'off' || s === 'none' || s === 'starting'); i++) {
        await sleep(250);
        s = (await TD.state())?.state;
      }
    }
    if (s === 'closing' || s === 'closed') return;
    await TD.logout();
  } catch {}
}

/**
 * Catat galat jalur native yang membuat upload/unduh beralih ke cara lama (tampil singkat di Pengaturan).
 * kind: 'upload' / 'unduhan'. Dibatalkan pengguna atau file sudah terkirim (e.sent) tidak dicatat.
 */
export function tdNote(err, kind) {
  if (!err || /CANCELLED/.test(err?.message || '') || err?.sent) return;
  let why = String(msgOf(err) || 'galat tidak dikenal').replace(/\s+/g, ' ').trim();
  if (why.length > 60) why = why.slice(0, 59).trimEnd() + '…';
  note = { kind, why };
  changed();
}

/** Bungkus panggilan native (tdUpload/tdSave): gagal dicatat lewat tdNote, berhasil menghapus catatan jenis itu. */
export function tdTrack(p, kind) {
  return p.then(
    (v) => { if (v && note?.kind === kind) { note = null; changed(); } return v; },
    (e) => { tdNote(e, kind); throw e; },
  );
}

/** Ringkasan untuk Pengaturan. */
export function tdSummary() {
  const s = st.state;
  if (s === 'ready') {
    if (!chatOk) return fail || 'Membaca channel Drive…';
    return note ? `Aktif · ${note.kind} terakhir pakai cara lama: ${note.why}` : 'Aktif. Video diputar langsung lewat TDLib, lebih cepat dan ringan.';
  }
  if (s === 'password') return 'Butuh kata sandi Telegram sekali (verifikasi 2 langkah). Ketuk untuk menyambungkan.';
  if (s === 'code') return 'Masukkan kode dari Telegram. Ketuk untuk melanjutkan.';
  if (fail) return fail + ' Ketuk untuk mencoba lagi.';
  if (s === 'off' || s === 'starting' || s === 'none') return 'Menyiapkan mesin native…';
  return 'Menyambungkan otomatis…';
}

/** Ketuk baris di Pengaturan. */
export async function tdOpen() {
  if (!TD) return;
  const s = st.state;
  if (s === 'ready') {
    if (!chatOk) return ensureChat();
    return hooks.toast('Mesin native sudah aktif');
  }
  if (s === 'password') return askPassword();
  if (s === 'code') {
    const code = await hooks.ask?.({ title: 'Kode dari Telegram', text: `Dikirim ke ${st.phone || 'nomor kamu'}.`, type: 'code', ok: 'Masuk' });
    if (code) TD.code({ code: code.replace(/\D/g, '') }).catch((e) => { fail = msgOf(e); changed(); });
    return;
  }
  if (fail && hooks.choose) {
    const c = await hooks.choose('Sambungkan mesin native', [['retry', 'Coba lagi otomatis'], ['code', 'Masuk pakai kode dari Telegram']]);
    if (c === 'code') return codeLogin();
    if (c !== 'retry') return;
  }
  fail = '';
  lastLink = '';
  autoAcceptOff = false;
  changed();
  if (s === 'qr') return accept(st.link);
  autoQr = true;
  TD.qr().catch((e) => { fail = 'Login otomatis gagal: ' + msgOf(e); changed(); });
}
