// Kunci aplikasi: PIN (semua perangkat) + sidik jari/wajah (APK). Layar kunci menutupi seluruh
// aplikasi saat dibuka dan setelah ditinggal beberapa saat. Tidak menyentuh login Telegram.
import { Capacitor, registerPlugin } from '@capacitor/core';
import { pinOk, newSalt, hashPin, same, needLock, waitAfter } from './lockcore.js';
import { esc, ic } from './ui.js';
import './lock.css';

const L = Capacitor.isNativePlatform() ? registerPlugin('Lock') : null;
const KEY = 'awk_lock';
const BG = 'awk_lock_bg'; // kapan aplikasi terakhir ditinggal
const DEF = { on: false, hash: '', salt: '', len: 4, bio: true, after: 60, fails: 0, until: 0 };
const get = () => { try { return { ...DEF, ...(JSON.parse(localStorage.getItem(KEY)) || {}) }; } catch { return { ...DEF }; } };
const put = (c) => { try { localStorage.setItem(KEY, JSON.stringify(c)); } catch {} };
const ls = { get: (k) => { try { return Number(localStorage.getItem(k)) || 0; } catch { return 0; } }, set: (k, v) => { try { if (v) localStorage.setItem(k, String(v)); else localStorage.removeItem(k); } catch {} } };

let cfg = get();
let locked = false;
let skipUntil = 0;
let forgot = null;
let bioInfo = null;

/** Lewati kunci sekali (mis. saat membuka pemilih file sistem yang membuat app "ditinggal"). */
export function skipLockOnce(ms = 10 * 60 * 1000) {
  skipUntil = Date.now() + ms;
  // Browser desktop tidak menganggap dialog pilih file sebagai "ditinggal": begitu jendela fokus lagi,
  // pengecualian ini habis, supaya kunci tidak terlewat saat tab ditinggal sungguhan nanti.
  if (!L) window.addEventListener('focus', () => setTimeout(() => { skipUntil = 0; }, 2000), { once: true });
}
export const lockOn = () => cfg.on;
/** Matikan kunci (dipakai saat keluar dari akun). */
export function clearLock() { put({ ...DEF }); cfg = get(); ls.set(BG, 0); }
export const isLocked = () => locked;
/** Ringkasan untuk halaman Pengaturan. */
export function lockSummary() {
  if (!cfg.on) return 'Mati';
  const t = cfg.after ? (cfg.after >= 60 ? `${Math.round(cfg.after / 60)} menit` : `${cfg.after} detik`) : '';
  return `Aktif${L && cfg.bio ? ' · PIN dan sidik jari' : ' · PIN'}${t ? ` · kunci lagi setelah ${t}` : ' · kunci langsung'}`;
}

async function bio() {
  if (!L) return { biometric: false, hardware: false };
  if (bioInfo) return bioInfo;
  try { bioInfo = await L.available(); } catch { bioInfo = { biometric: false, hardware: false }; }
  return bioInfo;
}

/** Pasang kunci. Panggil sekali saat aplikasi mulai. onForgot: keluar dari akun. */
export function initLock({ onForgot }) {
  forgot = onForgot;
  if (cfg.on) show();
  const left = () => { if (cfg.on && !locked && !ls.get(BG)) ls.set(BG, Date.now()); };
  const back = () => {
    if (!cfg.on || locked) return;
    const at = ls.get(BG);
    ls.set(BG, 0);
    if (Date.now() < skipUntil) { skipUntil = 0; return; }
    if (needLock(cfg, at)) show();
  };
  document.addEventListener('visibilitychange', () => (document.visibilityState === 'hidden' ? left() : back()));
  // Di APK, halaman sengaja tetap "terlihat" selama upload/unduhan supaya tidak diperlambat, jadi
  // visibilitychange tidak muncul. Aktivitas Android mengabari langsung saat app ditinggal/dibuka lagi.
  // Diteruskan juga sebagai event 'awk-app' (detail 'pause'/'resume') untuk bagian lain aplikasi.
  window.awkAppState = (s) => {
    try { if (s === 'pause') left(); else back(); } catch (e) { console.error(e); }
    window.dispatchEvent(new CustomEvent('awk-app', { detail: s }));
  };
}

function unlock() {
  locked = false;
  cfg = { ...get(), fails: 0, until: 0 };
  put(cfg);
  const el = document.getElementById('lk');
  if (el) { el.classList.add('out'); setTimeout(() => el.remove(), 220); }
  document.documentElement.classList.remove('lk-on');
}

async function tryBio(el) {
  if (!cfg.bio || !(await bio()).biometric || !L) return;
  const r = await L.auth({ title: 'Buka Awanku Drive', subtitle: 'Pakai sidik jari atau wajah', negative: 'Pakai PIN' }).catch(() => ({ ok: false }));
  if (r.ok) unlock();
  else if (r.reason === 'error' && r.msg) el.querySelector('.lk-msg').textContent = r.msg;
}

// Penghitung PIN salah dipakai bersama layar kunci dan Pengaturan (disimpan di awk_lock), jadi jeda
// tidak bisa diakali dengan pindah dari layar kunci ke "Matikan kunci"/"Ganti PIN" atau sebaliknya.
const pinWait = () => Math.max(0, (get().until || 0) - Date.now());
const tooMany = (ms) => `Terlalu banyak salah. Coba lagi dalam ${Math.ceil(ms / 1000)} detik`;
/** Catat satu PIN salah. Hasil: lama jeda sebelum boleh mencoba lagi (ms, 0 = boleh langsung). */
function pinFailed() {
  const c = get();
  c.fails = (c.fails || 0) + 1;
  const wait = waitAfter(c.fails);
  c.until = wait ? Date.now() + wait : 0;
  put(c);
  cfg = c;
  return wait;
}

function show() {
  if (locked && document.getElementById('lk')) return;
  locked = true;
  // Pemutar video bawaan tampil di atas halaman: tutup dulu supaya tidak terlihat di atas layar kunci
  window.dispatchEvent(new Event('awk-lock'));
  document.documentElement.classList.add('lk-on');
  const el = document.createElement('div');
  el.id = 'lk';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-label', 'Awanku Drive terkunci');
  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'bio', '0', 'del'];
  el.innerHTML = `<div class="lk-box">
    <div class="logo big"></div>
    <h2>Awanku Drive terkunci</h2>
    <p class="lk-msg">Masukkan PIN</p>
    <div class="lk-dots">${'<i></i>'.repeat(cfg.len || 4)}</div>
    <div class="lk-pad">${keys.map((k) => k === 'bio'
      ? `<button class="lk-k lk-bio" data-k="bio" aria-label="Sidik jari" hidden>${FP}</button>`
      : k === 'del' ? `<button class="lk-k lk-del" data-k="del" aria-label="Hapus">⌫</button>`
      : `<button class="lk-k" data-k="${k}">${k}</button>`).join('')}</div>
    <button class="lk-forgot" id="lkf">Lupa PIN?</button>
  </div>`;
  document.body.appendChild(el);
  let pin = '';
  let checking = false;
  const dots = () => el.querySelectorAll('.lk-dots i').forEach((d, i) => d.classList.toggle('on', i < pin.length));
  const msg = (t, bad) => { const m = el.querySelector('.lk-msg'); m.textContent = t; m.classList.toggle('bad', !!bad); };
  const check = async () => {
    if (checking) return;
    const w = pinWait();
    if (w) { pin = ''; dots(); return msg(tooMany(w), true); }
    checking = true;
    const ok = same(await hashPin(pin, cfg.salt), cfg.hash);
    checking = false;
    if (ok) return unlock();
    const wait = pinFailed();
    pin = '';
    dots();
    el.querySelector('.lk-dots').classList.add('shake');
    setTimeout(() => el.querySelector('.lk-dots')?.classList.remove('shake'), 400);
    msg(wait ? tooMany(wait) : 'PIN salah, coba lagi', true);
  };
  const press = (k) => {
    if (k === 'bio') return tryBio(el);
    if (k === 'del') { pin = pin.slice(0, -1); dots(); return; }
    if (pin.length >= (cfg.len || 4) || checking) return;
    pin += k;
    dots();
    if (pin.length === (cfg.len || 4)) setTimeout(check, 80);
  };
  el.querySelectorAll('.lk-k').forEach((b) => (b.onclick = () => press(b.dataset.k)));
  el.addEventListener('keydown', (e) => {
    if (/^\d$/.test(e.key)) press(e.key);
    else if (e.key === 'Backspace') press('del');
  });
  el.tabIndex = -1;
  el.focus();
  el.querySelector('#lkf').onclick = () => {
    const d = document.createElement('div');
    d.className = 'lk-ask';
    d.innerHTML = `<div class="lk-askb"><h3>Lupa PIN?</h3><p>Kamu bisa keluar dari akun untuk mematikan kunci, lalu masuk lagi dengan Telegram. File kamu tetap aman.</p>
      <div class="row"><button class="btn" id="lkn">Batal</button><button class="btn p" id="lky">Keluar dari akun</button></div></div>`;
    el.appendChild(d);
    d.querySelector('#lkn').onclick = () => d.remove();
    d.querySelector('#lky').onclick = async () => {
      d.querySelector('#lky').disabled = true;
      put({ ...DEF });
      cfg = get();
      try { await forgot?.(); } catch (e) { console.error(e); location.reload(); }
    };
  };
  bio().then((b) => {
    const btn = el.querySelector('.lk-bio');
    if (b.biometric && cfg.bio) {
      btn.hidden = false;
      if (document.visibilityState === 'visible') tryBio(el);
      else document.addEventListener('visibilitychange', function once() {
        if (document.visibilityState !== 'visible') return;
        document.removeEventListener('visibilitychange', once);
        if (locked) tryBio(el);
      });
    }
  });
}

const FP = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M12 11v3a8 8 0 0 1-1.2 4.2"/><path d="M8.5 7.6A5 5 0 0 1 17 11v1.5"/><path d="M7 11a5 5 0 0 1 .3-1.7"/><path d="M16.9 15.5a12 12 0 0 1-1 3.5"/><path d="M9 14.5a9 9 0 0 1-.8 3"/><path d="M5 18a10 10 0 0 0 1-4.5V11a6 6 0 0 1 .8-3"/><path d="M4.3 6.5A9 9 0 0 1 21 11v.5"/></svg>';

// ---- layar pengaturan ----

/** h: { ov, showOv, close, toast } */
export function openLockSettings(h) {
  const { ov, showOv, close, toast } = h;
  const $ = (s) => ov.querySelector(s);
  const after = [[0, 'Langsung'], [60, '1 menit'], [300, '5 menit']];
  async function main() {
    cfg = get();
    const b = await bio();
    ov.className = 'ov c';
    ov.innerHTML = `<div class="dlg lset" role="dialog" aria-label="Kunci aplikasi">
      <div class="ph"><h3>Kunci aplikasi</h3><button class="x" id="lx" aria-label="Tutup">${ic('close')}</button></div>
      <p class="lnote">Minta PIN${L ? ' atau sidik jari' : ''} setiap kali Awanku Drive dibuka, supaya file kamu tidak bisa dilihat orang lain yang memegang HP.</p>
      <label class="lrow sw"><span><b>Kunci Awanku Drive</b><small>${cfg.on ? `PIN ${cfg.len} angka aktif` : 'Mati'}</small></span><input type="checkbox" id="lon" ${cfg.on ? 'checked' : ''}><i></i></label>
      ${cfg.on ? `
        ${b.hardware ? `<label class="lrow sw"><span><b>Buka dengan sidik jari</b><small>${b.biometric ? 'Atau wajah, sesuai yang terdaftar di HP' : 'Daftarkan sidik jari dulu di pengaturan keamanan HP'}</small></span><input type="checkbox" id="lbio" ${cfg.bio && b.biometric ? 'checked' : ''} ${b.biometric ? '' : 'disabled'}><i></i></label>` : ''}
        <div class="lrow col"><span><b>Kunci lagi setelah ditinggal</b><small>Saat kamu pindah ke aplikasi lain lalu kembali</small></span>
          <div class="lseg">${after.map(([v, t]) => `<button data-a="${v}" aria-pressed="${Number(cfg.after) === v}">${t}</button>`).join('')}</div></div>
        <button class="lrow" id="lch"><span><b>Ganti PIN</b><small>Pakai 4 sampai 6 angka</small></span>${ic('edit')}</button>
        <button class="btn" id="lnow">Kunci sekarang</button>` : ''}
    </div>`;
    showOv();
    $('#lx').onclick = close;
    $('#lon').onchange = (e) => {
      const want = e.target.checked;
      e.target.checked = !want;
      if (want) setPin(() => { toast('Kunci aplikasi aktif'); main(); });
      else verify('Matikan kunci', () => { put({ ...DEF }); cfg = get(); toast('Kunci aplikasi dimatikan'); main(); });
    };
    const bb = $('#lbio');
    if (bb) bb.onchange = (e) => { put({ ...get(), bio: e.target.checked }); cfg = get(); };
    ov.querySelectorAll('.lseg button').forEach((x) => (x.onclick = () => {
      put({ ...get(), after: Number(x.dataset.a) });
      cfg = get();
      ov.querySelectorAll('.lseg button').forEach((y) => y.setAttribute('aria-pressed', y === x));
    }));
    const ch = $('#lch');
    if (ch) ch.onclick = () => verify('Ganti PIN', () => setPin(() => { toast('PIN diganti'); main(); }));
    const now = $('#lnow');
    if (now) now.onclick = () => { close(); show(); };
  }
  /** Minta PIN lama dulu sebelum mengubah pengaturan kunci. */
  function verify(title, then) {
    pinDlg(title, 'Masukkan PIN kamu sekarang', async (v, err) => {
      const w = pinWait();
      if (w) return err(tooMany(w));
      cfg = get();
      if (!(same(await hashPin(v, cfg.salt), cfg.hash))) {
        const wait = pinFailed();
        return err(wait ? tooMany(wait) : 'PIN salah');
      }
      put({ ...get(), fails: 0, until: 0 });
      cfg = get();
      then();
    });
  }
  function setPin(done) {
    pinDlg('Buat PIN', 'Pakai 4 sampai 6 angka yang mudah kamu ingat', (v, err) => {
      if (!pinOk(v)) return err('PIN harus 4 sampai 6 angka');
      pinDlg('Ulangi PIN', 'Masukkan PIN yang sama sekali lagi', async (w, err2) => {
        if (w !== v) return err2('PIN tidak sama. Coba lagi.');
        const salt = newSalt();
        const hash = await hashPin(v, salt);
        const b = await bio();
        put({ ...get(), on: true, salt, hash, len: v.length, bio: b.biometric, fails: 0, until: 0 });
        cfg = get();
        done();
      });
    });
  }
  function pinDlg(title, hint, onOk) {
    ov.className = 'ov c';
    ov.innerHTML = `<form class="dlg lset"><div class="ph"><h3>${esc(title)}</h3><button type="button" class="x" id="lx" aria-label="Kembali">${ic('close')}</button></div>
      <p class="lnote">${esc(hint)}</p>
      <input id="lpin" class="lpin" type="password" inputmode="numeric" pattern="[0-9]*" maxlength="6" autocomplete="off" required>
      <p class="lerr" id="lerr"></p>
      <div class="row"><button type="button" class="btn" id="lc">Batal</button><button class="btn p">Lanjut</button></div></form>`;
    showOv();
    const inp = $('#lpin');
    inp.focus();
    inp.oninput = () => { inp.value = inp.value.replace(/\D/g, '').slice(0, 6); $('#lerr').textContent = ''; };
    $('#lx').onclick = main;
    $('#lc').onclick = main;
    ov.querySelector('form').onsubmit = async (e) => {
      e.preventDefault();
      const btn = ov.querySelector('.btn.p');
      btn.disabled = true;
      await onOk(inp.value, (t) => { btn.disabled = false; $('#lerr').textContent = t; inp.value = ''; inp.focus(); });
    };
  }
  main();
}
