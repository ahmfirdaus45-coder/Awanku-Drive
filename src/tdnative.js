// Mesin Telegram native di APK (TDLib, library resmi Telegram; lihat android/.../Td.java).
//
// Video diputar langsung lewat TDLib, tidak lagi lewat klien Telegram di WebView. TDLib butuh login sendiri.
// Login itu dibuat otomatis dengan cara "Tautkan perangkat": TDLib meminta token, lalu login aplikasi ini
// menyetujuinya (tanpa kode OTP). Akun dengan verifikasi 2 langkah diminta kata sandi Telegram sekali.
// Selama mesin native belum siap, semuanya tetap jalan lewat cara lama.
import { Capacitor, registerPlugin } from '@capacitor/core';
import * as tg from './tg.js';

const TD = Capacitor.isNativePlatform() ? registerPlugin('Td') : null;
export const tdSupported = !!TD;

let st = { state: 'off' };
let fail = '';
let chatOk = false;
let lastLink = '';
let autoQr = false;   // login otomatis sudah dicoba sekali di sesi ini
let pwAsked = false;  // kata sandi sudah ditanyakan otomatis sekali
let accepting = false;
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
    accept(s.link);
  } else if (s.state === 'password' && !pwAsked) {
    pwAsked = true;
    askPassword();
  } else if (s.state === 'ready') {
    ensureChat();
  }
}

async function askPassword(err = '') {
  if (!hooks.ask) return;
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
  } catch (e) {
    if (/PASSWORD_HASH_INVALID/.test(e?.message || '')) return askPassword('Kata sandi salah, coba lagi.');
    fail = msgOf(e);
    changed();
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

export async function tdLogout() {
  if (!TD) return;
  try { await TD.logout(); } catch {}
}

/** Ringkasan untuk Pengaturan. */
export function tdSummary() {
  const s = st.state;
  if (s === 'ready') return chatOk ? 'Aktif. Video diputar langsung lewat TDLib, lebih cepat dan ringan.' : (fail || 'Membaca channel Drive…');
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
  changed();
  if (s === 'qr') return accept(st.link);
  autoQr = true;
  TD.qr().catch((e) => { fail = 'Login otomatis gagal: ' + msgOf(e); changed(); });
}
