// Halaman Pengaturan (dibuka dari menu Akun), gaya Google Drive / Dropbox / OneDrive.
// Hanya berisi pengaturan yang benar-benar dipakai aplikasi.
import { esc, ic, fmt } from './ui.js';
import { readPrefs, writePrefs, applyTheme, knowsNetType, UP_CHOICES } from './prefs.js';
import { cfgChanged } from './cfgsync.js';
import { bgSupported, bgStatus, askBattery, askNotif } from './bg.js';
import { updateSupported, checkUpdate, versionName } from './update.js';
import { clearThumbs, thumbStats } from './thumbcache.js';
import { clearPos } from './nplayer.js';

/** Nama tampilan akun Telegram. */
export function meName(me) {
  const n = [me?.first, me?.last].filter(Boolean).join(' ').trim();
  return n || (me?.user ? '@' + me.user : 'Akun Telegram');
}
/** Baris kedua: @username · nomor HP. */
export function meSub(me) {
  const p = [];
  if (me?.user) p.push('@' + me.user);
  if (me?.phone) p.push('+' + String(me.phone).replace(/^\+/, ''));
  return p.join(' · ');
}
/** Huruf depan untuk avatar (maks. 2). */
export function initials(me) {
  const w = [me?.first, me?.last].filter(Boolean).join(' ').trim().split(/\s+/).filter(Boolean);
  const s = w.length ? w.slice(0, 2).map((x) => [...x][0]).join('') : (me?.user ? [...me.user][0] : '');
  return s.toUpperCase();
}
export function avatar(me, cls = '') {
  const t = initials(me);
  return `<span class="avt ${cls}" aria-hidden="true">${t ? esc(t) : ic('user')}</span>`;
}

const seg = (key, label, opts, cur) => `<div class="seg" role="radiogroup" aria-label="${esc(label)}">${opts.map(([v, t]) =>
  `<button role="radio" aria-checked="${String(v) === String(cur)}" data-a="${key}" data-v="${esc(v)}">${esc(t)}</button>`).join('')}</div>`;
const txt = (t, d) => `<span class="stx"><b>${esc(t)}</b>${d ? `<small>${esc(d)}</small>` : ''}</span>`;
const row = (i, t, d, ctl) => `<div class="srow">${ic(i)}${txt(t, d)}${ctl ? `<span class="sctl">${ctl}</span>` : ''}</div>`;
const rowWide = (i, t, d, ctl) => `<div class="srow wide">${ic(i)}${txt(t, d)}<span class="sctl">${ctl}</span></div>`;
const sw = (key, i, t, d, on) => `<button class="srow" role="switch" aria-checked="${!!on}" data-a="${key}">${ic(i)}${txt(t, d)}<span class="sw" aria-hidden="true"><i></i></span></button>`;
const link = (key, i, t, d, right = '', bad = false) => `<button class="srow${bad ? ' bad' : ''}" data-a="${key}">${ic(i)}${txt(t, d)}<span class="sval">${esc(right)}</span>${ic('fwd', 'go')}</button>`;
/** Keterangan baris Cache thumbnail dari { count, bytes } (null = belum terbaca). */
export function cacheText(th) {
  if (!th) return 'Gambar kecil file disimpan di perangkat ini supaya Drive cepat terbuka.';
  if (!th.count) return 'Belum ada thumbnail yang tersimpan di perangkat ini.';
  return `${th.count.toLocaleString('id-ID')} thumbnail tersimpan supaya Drive cepat terbuka. Ketuk untuk menghapus.`;
}
const group = (title, body) => (body ? `<h3 class="sh">${esc(title)}</h3><div class="sgrp">${body}</div>` : '');

/**
 * Siapkan halaman Pengaturan di `el` (sekali saja); show() mengisi ulang saat dibuka. h = penghubung ke aplikasi:
 * me, view, sort, usage {used, files}, setView, setSort, onPrefs, openStorage, logout, confirm, toast, close,
 * extras() = fitur tambahan [{key, i, t, d, right, open}] untuk grup "Cadangan dan keamanan"
 */
export function mountSettings(el, h) {
  const live = { bg: null, ver: null, th: null, busy: '' };
  const conn = typeof navigator !== 'undefined' ? navigator.connection : null;

  function html() {
    const P = readPrefs();
    const me = h.me();
    const u = h.usage();
    const bg = live.bg;
    let up = rowWide('layers', 'Upload bersamaan', 'File di atas 50 MB tetap diunggah satu per satu supaya koneksi stabil.',
      seg('upMax', 'Upload bersamaan', UP_CHOICES.map((n) => [n, `${n} file`]), P.upMax));
    if (knowsNetType(conn)) up += sw('wifiOnly', 'wifi', 'Upload hanya lewat Wi-Fi', P.wifiOnly ? 'Saat pakai data seluler, upload berikutnya menunggu sampai tersambung Wi-Fi.' : 'Upload juga jalan saat pakai data seluler.', P.wifiOnly);
    if (bgSupported) {
      up += bg?.battery
        ? row('battery', 'Jalan di latar', 'Baterai tidak dibatasi. Upload tetap jalan saat aplikasi ditutup.', `<span class="ok">${ic('check')}Aktif</span>`)
        : link('battery', 'battery', 'Jalan di latar', 'Izinkan Awanku Drive memakai baterai tanpa batasan, supaya Android tidak menghentikan upload di latar.', bg ? 'Izinkan' : '');
      up += bg && bg.notif
        ? row('bell', 'Notifikasi progres', 'Persen dan sisa waktu transfer tampil di notifikasi.', `<span class="ok">${ic('check')}Aktif</span>`)
        : link('notif', 'bell', 'Notifikasi progres', 'Tampilkan persen dan sisa waktu transfer di notifikasi.', bg ? 'Nyalakan' : '');
    }

    const ver = updateSupported
      ? link('upd', 'refresh', 'Periksa pembaruan', live.ver ? `Terpasang: v${live.ver}` : 'Cek versi terbaru Awanku Drive.', live.busy === 'upd' ? 'Memeriksa…' : '')
        + sw('autoUpd', 'shield', 'Periksa pembaruan otomatis', 'Cek versi baru saat aplikasi dibuka.', P.autoUpd)
      : row('refresh', 'Versi web', 'Selalu memakai versi terbaru setiap halaman dibuka.', '');

    return `<div class="seth"><button class="ib" data-a="close" aria-label="Kembali">${ic('back')}</button><h2 id="sett">Pengaturan</h2></div>
<div class="setb">
  <section class="sacc">${avatar(me, 'big')}<div><b>${esc(meName(me))}</b><small>${esc(meSub(me) || 'Masuk lewat Telegram')}</small></div></section>
  ${group('Tampilan',
    rowWide('sun', 'Tema', 'Ikuti tema HP, atau pilih terang atau gelap.', seg('theme', 'Tema', [['system', 'Sistem'], ['light', 'Terang'], ['dark', 'Gelap']], P.theme))
    + rowWide('grid', 'Tampilan file', '', seg('view', 'Tampilan file', [['grid', 'Kisi'], ['list', 'Daftar']], h.view()))
    + rowWide('list', 'Urutkan file', '', seg('sort', 'Urutkan file', [['name', 'Nama'], ['date', 'Terbaru'], ['size', 'Ukuran'], ['type', 'Jenis']], h.sort())))}
  ${group('Upload dan transfer', up)}
  ${group('Cadangan dan keamanan', (h.extras?.() || []).map((x) => link('x:' + x.key, x.i, x.t, x.d, x.right || '')).join(''))}
  ${group('Pemutar video',
    sw('resume', 'play', 'Lanjutkan dari terakhir ditonton', 'Video dibuka lagi dari posisi terakhir kamu berhenti.', P.resume)
    + sw('autoNext', 'video', 'Putar berikutnya otomatis', 'Selesai satu video, video berikutnya di folder yang sama diputar setelah hitung mundur 5 detik. Lagu juga lanjut ke lagu berikutnya.', P.autoNext)
    + sw('subTr', 'video', 'Terjemahkan subtitle otomatis', 'Subtitle bahasa asing (file .srt/.ass di sebelah video maupun subtitle bawaan MKV) dibuatkan versi bahasa Indonesia yang santai, disimpan di folder yang sama sebagai file .id.ass atau .id.srt, jadi tidak diterjemahkan ulang.', P.subTr)
    + link('clearpos', 'clock', 'Hapus riwayat tontonan', 'Semua video mulai lagi dari awal.'))}
  ${group('Penyimpanan',
    link('storage', 'cloud', 'Pemakaian Drive', `${fmt(u.used)} terpakai · ${u.files} file · kapasitas tanpa batas`)
    + link('cache', 'db', 'Cache thumbnail', cacheText(live.th), live.busy === 'cache' ? 'Menghapus…' : live.th?.count ? fmt(live.th.bytes) : ''))}
  ${group('Aplikasi', ver + row('info', 'Tentang Awanku Drive', 'File disimpan di channel privat "Awanku Drive" di akun Telegram kamu, tanpa batas kapasitas.', ''))}
  <button class="btn sout" data-a="logout">${ic('logout')}Keluar dari akun</button>
</div>`;
  }

  function paint() {
    const f = document.activeElement;
    const key = f && el.contains(f) && f.dataset ? `${f.dataset.a || ''}|${f.dataset.v || ''}` : '';
    const y = el.querySelector('.setb')?.scrollTop || 0;
    el.innerHTML = html();
    const b = el.querySelector('.setb');
    if (b) b.scrollTop = y;
    if (key) {
      const [a, v] = key.split('|');
      el.querySelector(`[data-a="${a}"]${v ? `[data-v="${CSS.escape(v)}"]` : ''}`)?.focus();
    }
  }

  async function refresh() {
    const [bg, ver, th] = await Promise.all([
      bgStatus(),
      updateSupported && !live.ver ? versionName() : live.ver,
      thumbStats(),
    ]);
    Object.assign(live, { bg, ver, th });
    if (!el.hidden) paint();
  }

  async function onClick(e) {
    const t = e.target.closest('[data-a]');
    if (!t || !el.contains(t)) return;
    const a = t.dataset.a;
    const v = t.dataset.v;
    if (a === 'close') return h.close();
    if (a.startsWith('x:')) return (h.extras?.() || []).find((x) => 'x:' + x.key === a)?.open();
    if (a === 'theme') { applyTheme(writePrefs({ theme: v }).theme); cfgChanged(); return paint(); }
    if (a === 'view') { h.setView(v); return paint(); }
    if (a === 'sort') { h.setSort(v); return paint(); }
    if (a === 'upMax') { writePrefs({ upMax: Number(v) }); cfgChanged(); h.onPrefs(); return paint(); }
    if (a === 'wifiOnly' || a === 'resume' || a === 'autoUpd' || a === 'autoNext' || a === 'subTr') {
      const P = writePrefs({ [a]: !readPrefs()[a] });
      cfgChanged();
      if (a === 'wifiOnly') { h.onPrefs(); h.toast(P.wifiOnly ? 'Upload hanya jalan lewat Wi-Fi' : 'Upload juga jalan lewat data seluler'); }
      return paint();
    }
    if (a === 'battery') return askBattery();
    if (a === 'notif') { await askNotif(); return refresh(); }
    if (a === 'clearpos') return h.confirm('Hapus riwayat tontonan?', 'Posisi terakhir semua video dilupakan, jadi video diputar dari awal.', 'Hapus', () => { clearPos(); h.toast('Riwayat tontonan dihapus'); });
    if (a === 'storage') return h.openStorage();
    if (a === 'cache') {
      if (live.th && !live.th.count) return h.toast('Belum ada thumbnail yang tersimpan');
      return h.confirm('Hapus cache thumbnail?', 'Gambar kecil file akan diunduh lagi dari Telegram saat dibutuhkan. File kamu di Drive dan file offline tidak terhapus.', 'Hapus cache', async () => {
        const before = live.th;
        live.busy = 'cache'; paint();
        await clearThumbs();
        live.busy = '';
        await refresh();
        h.toast(before?.bytes ? `Cache dihapus, ${fmt(before.bytes)} dibebaskan` : 'Cache dihapus');
      });
    }
    if (a === 'upd') {
      if (live.busy) return;
      live.busy = 'upd'; paint();
      try { await checkUpdate({ manual: true, notify: h.toast }); } finally { live.busy = ''; paint(); }
      return;
    }
    if (a === 'logout') return h.logout();
  }

  el.onclick = onClick;
  // Kembali dari pengaturan Android (baterai/notifikasi): perbarui statusnya
  const vis = () => { if (document.visibilityState === 'visible' && !el.hidden) refresh(); };
  document.addEventListener('visibilitychange', vis);
  return { show() { paint(); refresh(); }, paint };
}
