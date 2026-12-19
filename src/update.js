// Update dari dalam aplikasi (hanya APK Android).
// Info versi dibaca dari situs web Awanku Drive (fungsi /api/update di Vercel), bukan langsung dari GitHub,
// karena repo-nya privat dan token tidak boleh ada di dalam APK.
import { Capacitor, registerPlugin } from '@capacitor/core';
import { esc, ic } from './ui.js';
import { shouldOffer, dueAuto, progressText, SNOOZE } from './updver.js';
import { readPrefs } from './prefs.js';

const native = Capacitor.isNativePlatform();
const Updater = native ? registerPlugin('Updater') : null;
const BASE = (import.meta.env.VITE_UPDATE_URL || 'https://awanku-drive.vercel.app').replace(/\/+$/, '');
const API = `${BASE}/api/update`;
const LS = {
  get: (k) => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};

export const updateSupported = native;

let mine = null; // { code, name }
let box = null; // elemen dialog
let checking = null;
let state = 'idle'; // idle | offer | dl | ready | perm | done
let ready = null; // info APK yang sudah diunduh
let cur = 0; // nomor build yang sedang ditawarkan

async function installed() {
  if (!mine) mine = await Updater.info();
  return mine;
}

async function fetchInfo() {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 15000);
  try {
    const r = await fetch(`${API}?v=${Date.now()}`, { signal: ctl.signal, cache: 'no-store' });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(j.error || `HTTP ${r.status}`), { code: j.error });
    return j;
  } finally {
    clearTimeout(t);
  }
}

/** Versi terpasang untuk ditampilkan, misalnya "1.0.52". null di web. */
export async function versionName() {
  if (!native) return null;
  try { return (await installed()).name; } catch { return null; }
}

/**
 * Cek versi baru. manual = dari tombol "Periksa pembaruan" (hasilnya selalu diberi tahu).
 * Mengembalikan 'new' | 'latest' | 'error'.
 */
export function checkUpdate({ manual = false, notify } = {}) {
  if (!native) return Promise.resolve('error');
  if (checking) return checking;
  checking = (async () => {
    try {
      const me = await installed();
      const info = await fetchInfo();
      LS.set('awk_upd_last', Date.now());
      if (shouldOffer(info, me.code, { manual, skip: LS.get('awk_upd_skip') })) {
        if (state === 'idle' || state === 'done') offer(info, me);
        return 'new';
      }
      if (+info.code <= +me.code) Updater.cleanup().catch(() => {});
      if (manual) notify?.(`Awanku Drive sudah versi terbaru (v${me.name}).`);
      return 'latest';
    } catch (e) {
      if (manual) {
        const why = e?.code === 'belum_diatur' || e?.code === 'token_ditolak'
          ? 'Server pembaruan belum siap.'
          : 'Periksa koneksi internet kamu.';
        notify?.(`Gagal memeriksa pembaruan. ${why}`);
      }
      return 'error';
    } finally {
      checking = null;
    }
  })();
  return checking;
}

/** Dipasang sekali saat aplikasi mulai: cek saat dibuka dan saat kembali dari latar (paling sering tiap 6 jam). */
export function startAutoUpdate() {
  if (!native || startAutoUpdate.on) return;
  startAutoUpdate.on = true;
  // Tombol kembali Android menutup dialog ini dulu (dipanggil MainActivity sebelum awkBack aplikasi)
  window.awkUpdBack = () => {
    if (!box) return false;
    if (state === 'dl') return true; // jangan tutup saat mengunduh
    later();
    return true;
  };
  // Pengaturan > Periksa pembaruan otomatis (tombol "Periksa" manual tetap jalan)
  setTimeout(() => { if (readPrefs().autoUpd) checkUpdate(); }, 2500);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    // Kembali dari halaman izin "Pasang aplikasi tak dikenal": langsung lanjut pasang
    // Kembali tanpa menyalakan izin: jangan buka pengaturan lagi (dulu terus terlempar ke sana),
    // biarkan dialog "Satu izin lagi" tetap tampil supaya bisa pilih Nanti atau Buka pengaturan.
    if (state === 'perm') return afterPerm();
    if (readPrefs().autoUpd && dueAuto(LS.get('awk_upd_last'))) checkUpdate();
  });
}

// ---------- tampilan ----------
const size = (b) => (b ? (b / 1048576).toLocaleString('id-ID', { maximumFractionDigits: 1 }) + ' MB' : '');
const when = (d) => (d ? new Date(d).toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' }) : '');

function shell(inner) {
  if (!box) {
    box = document.createElement('div');
    box.className = 'upd-ov';
    document.body.appendChild(box);
    requestAnimationFrame(() => box && box.classList.add('in'));
  }
  box.innerHTML = `<div class="upd" role="dialog" aria-modal="true" aria-labelledby="updh" tabindex="-1">${inner}</div>`;
  box.querySelector('.upd').focus();
  return box;
}
function closeBox() {
  const b = box;
  box = null;
  if (!b) return;
  b.classList.remove('in');
  setTimeout(() => b.remove(), 220);
}
function head(title, sub) {
  return `<div class="upd-top"><div class="upd-badge">${ic('dl')}</div><h3 id="updh">${esc(title)}</h3>${sub ? `<p>${esc(sub)}</p>` : ''}</div>`;
}

function offer(info, me) {
  state = 'offer';
  cur = +info.code;
  const meta = [`v${me.name} → v${info.version}`, size(info.size), when(info.date)].filter(Boolean).join(' · ');
  const notes = info.notes ? `<div class="upd-notes"><b>Yang baru</b><p>${esc(info.notes)}</p></div>` : '';
  const b = shell(`${head('Versi baru tersedia', meta)}<div class="upd-body">${notes}
    <p class="upd-hint">File, folder, dan login kamu tetap aman. Android akan meminta konfirmasi pemasangan.</p></div>
    <div class="upd-row"><button class="btn" id="updl">Nanti</button><button class="btn p" id="updy">Update sekarang</button></div>`);
  b.querySelector('#updl').onclick = later;
  b.querySelector('#updy').onclick = () => download(info);
}

function later() {
  // "Nanti": versi ini tidak ditawarkan otomatis lagi selama 24 jam (tombol Periksa pembaruan tetap bisa)
  if (cur && state !== 'dl') LS.set('awk_upd_skip', { code: cur, until: Date.now() + SNOOZE });
  state = 'idle';
  closeBox();
}

async function download(info) {
  state = 'dl';
  const b = shell(`${head('Mengunduh pembaruan', `Awanku Drive v${info.version}`)}<div class="upd-body">
    <div class="upd-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><u></u></div>
    <p class="upd-prog" id="updp">${esc(progressText(0, info.size))}</p>
    <p class="upd-hint">Kamu bisa tetap memakai aplikasi. Jangan tutup Awanku Drive sampai selesai.</p></div>`);
  const bar = b.querySelector('.upd-bar');
  const u = bar.querySelector('u');
  const p = b.querySelector('#updp');
  const h = await Updater.addListener('progress', ({ done, total }) => {
    const t = total > 0 ? total : info.size || 0;
    const pct = t ? Math.min(100, (done / t) * 100) : 0;
    u.style.width = pct.toFixed(1) + '%';
    bar.setAttribute('aria-valuenow', String(Math.floor(pct)));
    p.textContent = progressText(done, t);
  });
  try {
    ready = await Updater.download({ url: `${API}?dl=1&v=${info.code}` });
    h.remove();
    install();
  } catch (e) {
    h.remove();
    state = 'offer';
    const f = shell(`${head('Unduhan gagal', String(e?.message || 'Periksa koneksi internet kamu.'))}
      <div class="upd-row"><button class="btn" id="updl">Tutup</button><button class="btn p" id="updy">Coba lagi</button></div>`);
    f.querySelector('#updl').onclick = later;
    f.querySelector('#updy').onclick = () => download(info);
  }
}

async function afterPerm() {
  try {
    const i = await Updater.info();
    if (i?.canInstall === false) return;
  } catch {}
  if (state === 'perm') install();
}

async function install() {
  try {
    const r = await Updater.install();
    if (r.status === 'permission') {
      state = 'perm';
      const b = shell(`${head('Satu izin lagi', 'Izinkan Awanku Drive memasang pembaruan')}<div class="upd-body">
        <p>Di halaman yang terbuka, nyalakan <b>Izinkan dari sumber ini</b>, lalu kembali ke Awanku Drive. Pemasangan lanjut otomatis.</p></div>
        <div class="upd-row"><button class="btn" id="updl">Nanti</button><button class="btn p" id="updy">Buka pengaturan</button></div>`);
      b.querySelector('#updl').onclick = later;
      b.querySelector('#updy').onclick = install;
      return;
    }
    state = 'ready';
    const b = shell(`${head('Siap dipasang', ready ? `Awanku Drive v${ready.name}` : '')}<div class="upd-body">
      <p>Ketuk <b>Perbarui</b> di jendela Android. Kalau jendelanya tertutup, tekan tombol di bawah.</p></div>
      <div class="upd-row"><button class="btn" id="updl">Tutup</button><button class="btn p" id="updy">Pasang</button></div>`);
    b.querySelector('#updl').onclick = later;
    b.querySelector('#updy').onclick = install;
  } catch (e) {
    state = 'ready';
    const b = shell(`${head('Gagal membuka pemasang', String(e?.message || ''))}
      <div class="upd-row"><button class="btn" id="updl">Tutup</button><button class="btn p" id="updy">Coba lagi</button></div>`);
    b.querySelector('#updl').onclick = later;
    b.querySelector('#updy').onclick = install;
  }
}
