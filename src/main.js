import './fonts.css';
import './style.css';
import './premium.css';
import * as tg from './tg.js';
import { startDrive } from './app.js';
import { esc } from './ui.js';
import { startAutoUpdate } from './update.js';
import { needLogin, isAuthLost } from './authstate.js';
import { readStep, saveStep, clearStep } from './loginstep.js';
import { readPrefs, applyTheme } from './prefs.js';
import { initLock, clearLock } from './lock.js';
import { offlineSupported, offlineList, openOfflineList } from './offline.js';
import './theme.css';
import './polish.css';

applyTheme(readPrefs().theme);

const app = document.getElementById('app');

function bootMsg(text, bad) {
  // Ada file offline: bisa dibuka walau belum tersambung ke Telegram
  const off = bad && offlineSupported && offlineList().length;
  app.innerHTML = `<div class="boot"><div class="logo big"></div><p>${esc(text)}</p>${bad ? '<button class="btn" style="color:#fff;text-decoration:underline" id="rt">Coba lagi</button>' : ''}${off ? `<button class="btn" style="color:#fff;text-decoration:underline" id="bo">Buka file offline (${off})</button>` : ''}</div>`;
  if (bad) document.getElementById('rt').onclick = () => location.reload();
  if (off) document.getElementById('bo').onclick = () => openOfflineList();
}

// Sesi dicabut di tengah pemakaian: lupakan login lalu kembali ke layar masuk.
// (Worker sudah memastikan lewat server utama Telegram, bukan karena jaringan putus.)
tg.on('authLost', async () => {
  await tg.forgetLogin();
  try { sessionStorage.setItem('awk_authlost', '1'); } catch {}
  location.reload();
});

// Login, channel, dan daftar Drive sudah tersimpan di perangkat: Drive langsung dibuka dari cache, lalu Telegram
// tersambung & disinkronkan di belakang (seperti Google Drive yang tampil dulu baru menyegarkan). Dulu layar
// "Menghubungkan ke Telegram…" menunggu tiga kali bolak-balik ke server sebelum satu file pun tampil.
const hasListCache = () => { try { return (localStorage.getItem('awk_list') || '').length > 2; } catch { return false; } };
let driveShown = false;
// Login mesin native (TDLib) ikut dikeluarkan. Tidak menghambat: di web tidak ada TDLib, dan paling lama ditunggu 5 detik.
const tdOut = () => Promise.race([
  import('./tdnative.js').then((m) => m.tdLogout()).catch(() => {}),
  new Promise((r) => setTimeout(r, 5000)),
]);
const onLogout = async () => {
  await tdOut();
  await tg.logout(); clearLock(); location.reload();
};
function showDrive() {
  if (driveShown) return;
  driveShown = true;
  startDrive(app, { onLogout });
}

async function boot() {
  // APK: cek versi baru saat dibuka (juga di layar masuk), tidak menunggu Telegram tersambung
  startAutoUpdate();
  if (!tg.configured) {
    return bootMsg('API Telegram belum diatur. Isi VITE_TG_API_ID dan VITE_TG_API_HASH (secret TG_API_ID & TG_API_HASH) lalu build ulang.', true);
  }
  const fast = hasListCache() && await tg.resumable();
  if (fast) showDrive();
  else bootMsg('Menghubungkan ke Telegram…');
  // Klien terus mencoba tersambung; kalau lama, beri tahu supaya tidak terlihat macet.
  const slow = fast ? 0 : setTimeout(() => {
    bootMsg(navigator.onLine === false
      ? 'Tidak ada koneksi internet. Awanku Drive akan tersambung otomatis begitu internet kembali.'
      : 'Masih mencoba terhubung ke Telegram… Pastikan internet kamu aktif.', true);
  }, navigator.onLine === false ? 3000 : 12000);
  let state;
  try {
    state = await tg.connect();
  } catch (e) {
    if (fast) { console.error(e); setTimeout(() => location.reload(), 5000); return; }
    return bootMsg('Gagal terhubung ke Telegram. Periksa koneksi internet kamu.', true);
  } finally {
    clearTimeout(slow);
  }
  if (state === 'lost') {
    // Telegram sendiri yang bilang sesi dicabut: baru di sini login dilupakan
    await tg.forgetLogin();
    try { sessionStorage.setItem('awk_authlost', '1'); } catch {}
  }
  if (needLogin(state)) {
    // Drive dari cache sempat tampil: muat ulang supaya layar masuk tampil bersih
    if (driveShown) return location.reload();
    return login();
  }
  await enterDrive();
}

async function enterDrive() {
  if (!driveShown) bootMsg('Menyiapkan penyimpanan…');
  try {
    await tg.openStorage();
  } catch (e) {
    if (driveShown) { console.error(e); tg.setReady(); return; }
    return bootMsg('Gagal membuka channel penyimpanan: ' + tg.errText(e), true);
  }
  tg.setReady();
  showDrive();
}

function login() {
  let lost = false;
  try { lost = sessionStorage.getItem('awk_authlost') === '1'; sessionStorage.removeItem('awk_authlost'); } catch {}
  let phone = '';
  let hash = '';
  // Minta kode, lalu catat langkahnya: aplikasi boleh ditutup Android selagi orangnya melihat kode di Telegram
  const ask = async () => {
    const r = await tg.sendCode(phone);
    hash = r.hash;
    saveStep({ step: 'code', phone, hash, session: r.session });
  };
  const view = (step, err = '') => {
    const f = {
      phone: `<label for="v">Nomor HP Telegram</label><input id="v" type="tel" inputmode="tel" autocomplete="tel" placeholder="+62 812 3456 7890" value="${esc(phone)}" required>
        <p class="hint">Kode masuk akan dikirim ke aplikasi Telegram kamu.</p><button class="btn p big">Kirim kode</button>`,
      code: `<label for="v">Kode dari Telegram</label><input id="v" inputmode="numeric" autocomplete="one-time-code" placeholder="12345" required>
        <p class="hint">Cek chat dari akun resmi "Telegram" di aplikasi Telegram, dikirim ke ${esc(phone)}.</p><button class="btn p big">Masuk</button><button type="button" class="btn" id="again">Kirim ulang kode</button><button type="button" class="btn" id="back">Ganti nomor</button>`,
      password: `<label for="v">Kata sandi verifikasi dua langkah</label><input id="v" type="password" autocomplete="current-password" required>
        <p class="hint">Akun kamu memakai verifikasi dua langkah. Masukkan kata sandi Telegram kamu.</p><button class="btn p big">Masuk</button><button type="button" class="btn" id="back">Ganti nomor</button>`,
    }[step];
    app.innerHTML = `<div class="login"><div class="hero"><div class="logo big"></div><h1>Awanku Drive</h1>
      <p>Simpan file tanpa batas kapasitas di akun Telegram kamu sendiri. File disimpan di channel privat yang hanya bisa kamu lihat.</p></div>
      <form>${f}${err ? `<p class="err">${esc(err)}</p>` : ''}</form></div>`;
    const input = document.getElementById('v');
    input.focus();
    document.getElementById('back')?.addEventListener('click', () => { clearStep(); view('phone'); });
    document.getElementById('again')?.addEventListener('click', async (e) => {
      e.target.disabled = true;
      try { await ask(); view('code'); } catch (x) { view('code', tg.errText(x)); }
    });
    app.querySelector('form').onsubmit = async (e) => {
      e.preventDefault();
      const v = input.value.trim();
      if (!v) return;
      const btn = app.querySelector('.btn.p');
      btn.disabled = true;
      btn.innerHTML = '<span class="spin"></span>';
      try {
        if (step === 'phone') {
          phone = v.replace(/[^\d+]/g, '');
          if (phone.startsWith('0')) phone = '+62' + phone.slice(1);
          if (!phone.startsWith('+')) phone = '+' + phone;
          await ask();
          view('code');
        } else if (step === 'code') {
          const r = await tg.signIn(phone, hash, v.replace(/\D/g, ''));
          if (r === 'password') { const s = readStep(); if (s) saveStep({ ...s, step: 'password' }); view('password'); }
          else enterDrive();
        } else {
          await tg.signInPassword(v);
          enterDrive();
        }
      } catch (err) {
        // Sambungan sementaranya sudah tidak berlaku: kodenya tidak akan pernah cocok, minta yang baru
        if (step !== 'phone' && isAuthLost(err)) { clearStep(); return view('phone', 'Permintaan kode tadi sudah tidak berlaku. Kirim kode lagi.'); }
        view(step, tg.errText(err));
      }
    };
  };
  const kept = lost ? null : readStep();
  if (kept) { phone = kept.phone; hash = kept.hash; return view(kept.step); }
  clearStep();
  view('phone', lost ? 'Sesi login kamu berakhir atau dicabut dari perangkat lain. Silakan masuk lagi, file kamu tetap aman.' : '');
}

// Kunci aplikasi (PIN/sidik jari) menutupi layar sebelum apa pun tampil. Lupa PIN = keluar dari akun.
initLock({
  onForgot: async () => {
    try { await tdOut(); } catch {}
    try { await tg.logout(); } catch { await tg.forgetLogin().catch(() => {}); }
    location.reload();
  },
});
boot();

