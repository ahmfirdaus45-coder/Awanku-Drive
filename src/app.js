import { quickPicks, quickWorth, quickWhen, noteOpened, quickHidden } from './quick.js';
import { initPull } from './pull.js';
import * as tg from './tg.js';
import { initStream, streamUrl } from './stream.js';
import { hasNativePlayer, playNative, addNativeSub } from './nplayer.js';
import { findSubs, toVtt } from './subs.js';
import { pickSource, targetName, keepFile } from './subtr.js';
import { translateSub, trErrText } from './autosub.js';
import { embeddedText, EMBED } from './mp4sub.js';
import { attachZoom } from './zoom.js';
import { openNote, canEditText } from './note.js';
import { videoMime, guessMime } from './mime.js';
import { readZipIndex, extractEntry, zipTree } from './zipview.js';
import './zipview.css';
import './transfer.css';
import { saveItem, saveZip, blobOf, openFile, sendFile, native } from './save.js';
import { FOLDER_COLORS, folderStyle, folderHex } from './fcolor.js';
import { addQuery, readQ, writeQ } from './qhist.js';
import { zipSafe, uniqueIn } from './zip.js';
import { onShared, clearShared, pickNative, pickTreeNative, reopenNative, releaseUris } from './share.js';
import { bgSet, bgKept, onBgWarn } from './bg.js';
import { initGallery, gallerySupported } from './gallery.js';
import { openLockSettings, skipLockOnce, lockSummary, isLocked } from './lock.js';
import { openShare, openShareSettings, shareSummary, stopSharesOf } from './sharelink.js';
import { openSite, siteOf, SITE_LIMIT } from './site.js';
import { offlineSupported, isOffline, makeOffline, removeOffline, forgetOffline, offlineSrc, openOfflineExternal, openOfflineList, onOffline, offlineList, offlineBytes } from './offline.js';
import { K, LEGACY, otherIds, keysOf, alive as pageAlive, snapshot, mergeRemote, matchReopened, srcPut, upRec, fromUpRec, parseCmd, cmdText } from './live.js';
import { esc, ic, kind, look, typeName, fmt, day, monthYear, cmpName, group, GROUPS, typesFor, typeFor, nextOf } from './ui.js';
import { makeTree } from './tree.js';
import { summarize, folderStats, findDupes } from './stats.js';
import { uniqueName, copyName } from './names.js';
import { tick, rateText, overall, overallText } from './rate.js';
import { backStep, exitGate } from './back.js';
import { initMusic } from './music.js';
import { openScan } from './scan.js';
import './scan.css';
import { coverScore } from './cover.js';
import { groupByWhen, DATE_FILTERS, inDateFilter } from './when.js';
import { updateSupported, checkUpdate, versionName } from './update.js';
import { openPindah, resumeOverdue } from './pindah.js';
import { jobView, etaText } from './jobs.js';
import { subView } from './substatus.js';
import { mountSettings, avatar, meName, meSub } from './settings.js';
import { readPrefs, wifiHold, applyTheme } from './prefs.js';
import { syncCfg, cfgChanged } from './cfgsync.js';
import { posMap, savePos } from './nplayer.js';
import { resumeAt } from './resume.js';
import { versionsOf, currentOf, sameNameFiles, replacePatches, restorePatches, purgeSet } from './versions.js';
import { trashPatch, untrashPatch, leftText, sortTrash } from './trash.js';
import { docType, renderPdf, renderDocx, docError } from './docview.js';
import { mountChunks } from './chunks.js';
import { loadIndex, contentHit, words, canIndex, indexed, indexBlob, dropIndex, clearIndex, fold, hasAll } from './docindex.js';
import { tdSupported, tdBoot, tdSummary, tdOpen } from './tdnative.js';

const LS = {
  get: (k) => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
  del: (k) => { try { localStorage.removeItem(k); } catch {} },
  keys: () => { try { return Object.keys(localStorage); } catch { return []; } },
};

/** "2026-12-23 07.45.12" untuk nama file tempelan (titik, karena titik dua tidak boleh di nama file Windows). */
export const pasteStamp = (d) => {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}.${p(d.getMinutes())}.${p(d.getSeconds())}`;
};

export function startDrive(root, { onLogout }) {
  const items = new Map();
  // Daftar terakhir disimpan di perangkat, supaya Drive langsung tampil saat dibuka lalu disinkronkan.
  const CKEY = 'awk_list';
  for (const it of LS.get(CKEY) || []) if (it?.id) items.set(it.id, it);
  let cacheT = 0;
  // Menyimpan daftar (bisa ribuan item) itu berat: tunggu jeda, lalu kerjakan saat HP sedang senggang supaya tidak tersendat
  const idle = (f) => (typeof requestIdleCallback === 'function' ? requestIdleCallback(f, { timeout: 4000 }) : setTimeout(f, 0));
  const saveCache = () => { clearTimeout(cacheT); cacheT = setTimeout(() => idle(() => LS.set(CKEY, [...items.values()])), 1500); };
  const sel = new Set(); // item yang sedang dipilih
  const scrollMem = new Map(); // posisi gulir folder induk, dipulihkan saat kembali
  // Daftar terakhir yang digambar: dipakai mode pilih supaya tiap ketukan/geser tidak menyaring & mengurutkan ulang semua item
  let lastL = null;
  let upRT = 0, upRAt = 0; // renderSoon()
  const pref = LS.get('awk_pref') || {};
  const st = { tab: 'home', folder: 'root', view: pref.view || 'grid', sort: pref.sort || 'name', rev: !!pref.rev, q: '', type: '', when: '', loading: true };
  const savePref = () => { LS.set('awk_pref', { view: st.view, sort: st.sort, rev: st.rev }); cfgChanged(); };

  root.innerHTML = `
<header><div class="wrap">
  <div class="top"><div class="brand"><div class="logo" aria-hidden="true"></div><h1>Awanku Drive</h1></div>
    <label class="srch">${ic('search')}<input id="q" type="search" placeholder="Cari di Drive" aria-label="Cari file">
      <button class="ib" id="qx" aria-label="Hapus pencarian" hidden>${ic('close')}</button>
      <button class="ib" id="rf" aria-label="Muat ulang" title="Muat ulang">${ic('refresh')}</button></label>
    <button class="ib acc" id="acc" aria-label="Akun dan pengaturan" aria-haspopup="dialog"></button></div>
  <div class="qh" id="qh" hidden></div>
  <button class="quota" id="qt" aria-label="Lihat pemakaian penyimpanan">Memuat…</button>
</div></header>
<main class="wrap" id="main">
  <div class="bar2"><nav class="crumbs" id="crumbs" aria-label="Lokasi folder"></nav>
    <div class="tools"><select id="sort" aria-label="Urutkan"><option value="name">Nama</option><option value="date">Terbaru</option><option value="size">Ukuran</option><option value="type">Jenis</option></select>
    <button class="ib" id="dir"></button><button class="ib" id="vw"></button></div></div>
  <div class="chips" id="chips" role="group" aria-label="Saring menurut jenis"></div>
  <div id="msg"></div><div id="srv"></div><div id="out"></div>
</main>
<nav class="nav" id="nav" aria-label="Menu utama">
  <button data-t="home">${ic('home')}Drive Saya</button>
  <button data-t="star">${ic('star')}Berbintang</button>
  <button data-t="recent">${ic('clock')}Terbaru</button>
  <button data-t="photos">${ic('image')}Foto</button>
  <button data-t="trash">${ic('trash')}Sampah</button>
</nav>
<button class="fab" id="fab" aria-label="Baru">${ic('plus')}<span>Baru</span></button>
<input type="file" id="fi" multiple hidden>
<input type="file" id="fd" webkitdirectory multiple hidden>
<div class="selbar" id="sb" hidden><div class="wrap" id="sbw"></div></div>
<div class="setp" id="set" role="dialog" aria-modal="true" aria-labelledby="sett" hidden></div>
<div class="ov" id="ov" hidden></div>
<div class="pv" id="pv" role="dialog" aria-modal="true" aria-labelledby="pvn" hidden><div class="pvh"><button id="pvx" aria-label="Tutup">${ic('back')}</button><b id="pvn"></b>
  <button id="pvs" aria-label="Beri bintang" aria-pressed="false">${ic('star')}</button><button id="pvd" aria-label="Unduh">${ic('dl')}</button><button id="pvm" aria-label="Opsi lain">${ic('more')}</button></div><div class="pvb" id="pvb"></div>
  <button class="pvnav prev" id="pvp" aria-label="Sebelumnya" hidden>${ic('back')}</button><button class="pvnav next" id="pvnx" aria-label="Berikutnya" hidden>${ic('fwd')}</button></div>
<div class="up" id="up" role="region" aria-label="Transfer" hidden><div class="uph"><i class="upr" id="upr" aria-hidden="true"></i><span id="uph"></span><button class="ib" id="upp" hidden></button><button class="ib" id="upc" aria-label="Batalkan semua" title="Batalkan semua" hidden>${ic('stopall')}</button><button class="ib" id="upt" aria-expanded="true">${ic('chevd')}</button><button class="ib" id="upx" aria-label="Tutup daftar">${ic('close')}</button></div><div class="upl" id="upl"></div></div>
<div class="toast" id="toast" role="status" aria-live="polite" hidden></div>`;
  const $ = (s) => root.querySelector(s);
  // Seret-lepas antar folder hanya di perangkat bermouse (di HP tekan lama dipakai untuk memilih)
  const canDrag = !native && !!window.matchMedia?.('(hover: hover) and (pointer: fine)')?.matches;
  $('#sort').value = st.sort;

  initStream();

  // ---------- helpers ----------
  // Alat bantu pohon folder (tahan siklus). Dibuat ulang setiap render, karena isi bisa berubah.
  let treeC = null;
  const T = () => (treeC ||= makeTree(items));
  const par = (it) => T().par(it);
  // Item yang foldernya sudah tidak ada ditampilkan di Drive Saya, supaya tidak hilang dari pandangan.
  const pid = (it) => T().pid(it);
  const alive = (it) => T().alive(it);
  const desc = (id) => T().desc(id);
  const path = (id) => T().path(id);
  /** Nama (huruf kecil) yang sudah dipakai di folder `dest`, termasuk upload yang masih antre ke sana. */
  function namesIn(dest, exceptId) {
    const s = new Set();
    for (const x of items.values()) if (x.id !== exceptId && !x.vh && pid(x) === dest && alive(x)) s.add(x.n.toLowerCase());
    for (const j of jobs) if (j.type === 'up' && j.dest === dest && j.st !== 'ok' && j.st !== 'cancel') s.add(j.name.toLowerCase());
    return s;
  }
  /** Versi lama file ikut pindah bersama filenya, supaya tidak tertinggal (dan terhapus) di folder lama. */
  async function moveVersions(it, dest) {
    if (it.k !== 'file') return;
    for (const v of versionsOf(items, it)) {
      if (pid(v) === dest) continue;
      try { await tg.editMeta(v, { p: dest }); } catch (e) { console.warn('pindah versi lama', v.n, e); }
    }
  }
  /** Perubahan untuk memindah item ke `dest`; nama diberi nomor kalau sudah ada yang sama di sana. */
  function movePatch(it, dest, used) {
    const n = uniqueName(used, it.n, it.k === 'folder');
    return n === it.n ? { p: dest } : { p: dest, n };
  }
  const msg = (t, bad) => { $('#msg').innerHTML = t ? `<div class="note${bad ? ' bad' : ''}"><span>${esc(t)}</span></div>` : ''; };
  function toast(t, act, fn) {
    const el = $('#toast');
    el.innerHTML = `<span>${esc(t)}</span>` + (act ? `<button>${esc(act)}</button>` : '');
    el.hidden = false;
    if (act) el.querySelector('button').onclick = () => { el.hidden = true; fn(); };
    clearTimeout(toast.t);
    toast.t = setTimeout(() => (el.hidden = true), act ? 6000 : 3500);
  }
  async function act(fn, fail = 'Gagal menyimpan perubahan') {
    try { await fn(); treeC = null; render(); } catch (e) { console.error(e); toast(`${fail}: ${tg.errText(e)}`); }
  }

  // ---------- data ----------
  let loadP = null;
  function reuse(o, v) {
    if (!o || o === v) return v;
    for (const key of Object.keys(o)) if (!(key in v)) delete o[key];
    return Object.assign(o, v);
  }
  function load() { return (loadP ||= loadInner().finally(() => { loadP = null; st.lastLoad = Date.now(); })); }
  // Pemuatan gagal (sinyal jelek saat app dibuka): dulu Drive baru sinkron kalau ditarik manual. Sekarang dicoba
  // lagi sendiri sesudah 5 dtk, 15 dtk, 1 mnt, 3 mnt, dan begitu internet kembali. Sesi login yang berakhir tidak diulang.
  let loadFails = 0, loadRT = 0;
  function retryLoad(e) {
    if (/AUTH_KEY|SESSION_REVOKED|USER_DEACTIVATED/.test(e?.errorMessage || e?.message || '')) return;
    loadFails++;
    clearTimeout(loadRT);
    if (loadFails > 4) return;
    loadRT = setTimeout(() => { if (navigator.onLine !== false) load(); }, [5, 15, 60, 180][loadFails - 1] * 1000);
  }
  window.addEventListener('online', () => { if (loadFails) { clearTimeout(loadRT); load(); } });
  async function loadInner() {
    let fresh = false;
    st.loading = true;
    render();
    if (items.size) msg('Menyinkronkan dengan Telegram…');
    try {
      const all = await tg.loadAll((n) => msg(`Memuat… ${n} item dibaca`));
      // Objek lama dipakai ulang (isinya diganti yang terbaru), bukan dibuang. Pratinjau, panel Detail dan
      // tombol Urungkan masih memegang objek lama: kalau dibuang, bintang/ganti nama dari sana tersimpan
      // di Telegram tapi tidak tampil di daftar sampai sinkron berikutnya.
      const old = new Map(items);
      items.clear();
      for (const [k, v] of all) items.set(k, reuse(old.get(k), v));
      msg('');
      fresh = true;
    } catch (e) {
      msg('Gagal memuat isi Drive: ' + tg.errText(e), true);
      retryLoad(e);
    }
    if (fresh) { loadFails = 0; clearTimeout(loadRT); }
    st.loading = false;
    treeC = null;
    // Folder yang sedang dibuka dihapus atau dibuang ke sampah dari perangkat lain: render() pindah ke folder induk
    // terdekat yang masih ada. Drive kosong sama sekali: kembali ke Drive Saya.
    if (st.folder !== 'root' && !items.size) st.folder = 'root';
    render();
    // Hanya sesudah daftar terbaru dari Telegram terbaca (bukan dari cache perangkat)
    if (fresh) {
      autoCleanTrash();
      srvWatch();
      // Pengaturan & kunci pemindahan ikut tersimpan di channel: setelah pasang ulang, kembali sendiri
      syncCfg({
        onRestore: (keys) => {
          if (keys.includes('set')) applyTheme(readPrefs().theme);
          if (keys.includes('pref')) { const p = LS.get('awk_pref') || {}; st.view = p.view || st.view; st.sort = p.sort || st.sort; st.rev = !!p.rev; if ($('#sort')) $('#sort').value = st.sort; }
          if (keys.includes('tkey')) srvWatch();
          render();
        },
      });
    }
  }
  /**
   * Sampah 30 hari: hapus permanen yang sudah lewat 30 hari. Item yang dibuang sebelum fitur ini
   * ada belum punya tanggal: diberi tanggal hari ini dulu, jadi baru dihapus 30 hari lagi.
   */
  let cleaning = false;
  async function autoCleanTrash() {
    if (cleaning) return;
    cleaning = true;
    try {
      treeC = null;
      const top = [...items.values()].filter((it) => it.t && !par(it)?.t);
      const { expired, undated } = sortTrash(top);
      for (const it of undated.slice(0, 100)) {
        try { await tg.editMeta(it, { td: Date.now() }); } catch (e) { console.error(e); break; }
      }
      if (expired.length) {
        const all = withDesc(expired);
        await tg.deleteItems(all);
        all.forEach((it) => items.delete(it.id));
        dropIndex(all.map((it) => it.id));
        forgetOffline(all.map((it) => it.id));
        stopSharesOf(all.map((it) => it.id));
        treeC = null;
        render();
        toast(`${expired.length} item yang sudah 30 hari di sampah dihapus otomatis`);
      } else if (undated.length && st.tab === 'trash') render();
    } catch (e) {
      console.error('bersihkan sampah', e);
    } finally {
      cleaning = false;
    }
  }

  // ---------- cari isi dokumen ----------
  let reading = null; // { done, total, stop }
  // Indeks isi dokumen (bisa besar) dibaca saat HP senggang sesudah Drive tampil, bukan di tengah pembukaan
  idle(() => loadIndex().then(() => { if (st.q) render(); }));
  const unread = () => [...items.values()].filter((it) => alive(it) && !it.vh && canIndex(it) && !indexed(it));
  function readNote() {
    if (reading) return `<div class="note"><span>Membaca isi dokumen ${reading.done}/${reading.total}… Hasil pencarian bertambah sambil jalan.</span><button class="btn" id="rdx">Berhenti</button></div>`;
    const n = unread().length;
    if (!n) return '';
    return `<div class="note"><span>Pencarian juga melihat isi PDF, Word (.docx), dan file teks. ${n} dokumen belum dibaca isinya, jadi baru dicari dari namanya.</span><button class="btn" id="rdx">Baca isi</button></div>`;
  }
  /** Unduh dan baca isi dokumen yang belum terbaca (satu per satu), lalu segarkan hasil pencarian. */
  async function readDocs() {
    const L = unread().sort((a, b) => (a.s || 0) - (b.s || 0));
    if (!L.length) return;
    reading = { done: 0, total: L.length, stop: false };
    if (st.q) render();
    let fail = 0;
    for (const it of L) {
      if (reading.stop) break;
      try {
        const blob = await blobOf(it);
        if (!(await indexBlob(it, blob))) fail++;
      } catch (e) {
        console.warn('baca isi', it.n, e);
        fail++;
      }
      reading.done++;
      if (st.q) render();
    }
    const done = reading.done, stopped = reading.stop;
    reading = null;
    if (st.q) render();
    toast(stopped ? `Berhenti. ${done} dokumen sudah dibaca isinya.` : fail ? `${done - fail} dokumen dibaca isinya, ${fail} tidak bisa dibaca (misalnya PDF hasil scan atau dikunci).` : `Isi ${done} dokumen sudah dibaca. Sekarang bisa dicari dari isinya.`);
  }
  /** Sesudah upload: baca isi dokumen dari file di perangkat (tanpa unduh ulang). */
  async function indexUpload(it, f) {
    if (!f || !canIndex(it)) return;
    try {
      const blob = f instanceof Blob ? f : new Blob([await f.arrayBuffer()], { type: it.m || '' });
      indexBlob(it, blob);
    } catch (e) {
      console.warn('baca isi upload', it.n, e);
    }
  }

  // ---------- render ----------
  // Angka dengan pemisah ribuan ("12.345 file"), seperti Google Drive
  const num = (n) => Number(n || 0).toLocaleString('id-ID');
  let qHits = new Map();
  // Nama yang sudah dilipat (huruf kecil tanpa aksen) diingat, supaya mengetik di kotak cari tidak menormalisasi ulang semua nama
  const foldMemo = new Map();
  const foldC = (t) => { let v = foldMemo.get(t); if (v === undefined) { if (foldMemo.size > 20000) foldMemo.clear(); v = fold(t); foldMemo.set(t, v); } return v; };
  function rows() {
    const q = st.q.trim().toLowerCase();
    // Versi lama file tidak tampil di daftar mana pun (dibuka lewat menu Versi lama)
    let L = [...items.values()].filter((it) => !it.vh);
    qHits = new Map();
    if (q) {
      // Cocok di nama, atau di isi dokumen yang sudah dibaca (PDF, Word, teks)
      const ws = words(q), fq = fold(q);
      // Chip "Di folder ini": hanya isi folder yang sedang dibuka (termasuk subfoldernya), seperti Google Drive
      if (inFolderScope()) { const inF = new Set(desc(st.folder).map((x) => x.id)); L = L.filter((it) => inF.has(it.id)); }
      // Di tab Sampah, cari di isi sampah (seperti Drive); di tab lain, cari file yang masih hidup
      const inTrash = st.tab === 'trash';
      L = L.filter((it) => {
        if (inTrash ? !(it.t && !par(it)?.t) : !alive(it)) return false;
        // Beberapa kata cocok walau tidak bersebelahan ("naruto 12" menemukan "Naruto Shippuden - 12.mkv"),
        // sama seperti pencarian isi dokumen dan Google Drive
        const nf = foldC(it.n);
        if (it.n.toLowerCase().includes(q) || nf.includes(fq) || (ws.length > 1 && hasAll(nf, ws))) return true;
        // Deskripsi juga dicari (seperti Google Drive)
        if (it.ds && (foldC(it.ds).includes(fq) || (ws.length > 1 && hasAll(foldC(it.ds), ws)))) { qHits.set(it.id, it.ds.length > 90 ? it.ds.slice(0, 89) + '…' : it.ds); return true; }
        const h = it.k === 'file' ? contentHit(it, ws) : null;
        if (h === null) return false;
        qHits.set(it.id, h);
        return true;
      });
    }
    // pid dulu: murah, sedangkan alive() menelusuri rantai induk untuk setiap item di Drive
    else if (st.tab === 'home') L = L.filter((it) => pid(it) === st.folder && alive(it));
    else if (st.tab === 'star') L = L.filter((it) => alive(it) && it.st);
    else if (st.tab === 'recent') return L.filter((it) => alive(it) && it.k === 'file' && (!st.type || group(it) === st.type) && inDateFilter(it.e, st.when)).sort((a, b) => b.e - a.e).slice(0, 1000);
    else if (st.tab === 'trash') L = L.filter((it) => it.t && !par(it)?.t);
    // Foto: semua gambar & video dari seluruh Drive, terbaru dulu (seperti tab Foto OneDrive/Google Drive)
    else if (st.tab === 'photos') return L.filter((it) => it.k === 'file' && !it.broken && alive(it) && isPhoto(it)).sort((a, b) => (b.e || 0) - (a.e || 0));
    if (st.type) L = L.filter((it) => group(it) === st.type);
    if (st.when && st.q) L = L.filter((it) => inDateFilter(it.e, st.when));
    const byName = (a, b) => cmpName(a.n, b.n);
    const by = { name: byName, date: (a, b) => b.e - a.e, size: (a, b) => (b.s || 0) - (a.s || 0), type: (a, b) => cmpName(extKey(a), extKey(b)) }[st.sort] || byName;
    const d = st.rev ? -1 : 1;
    return L.sort((a, b) => (a.k === 'folder' ? 0 : 1) - (b.k === 'folder' ? 0 : 1) || d * by(a, b) || byName(a, b));
  }
  const isPhoto = (it) => { const g = group(it); return g === 'image' || g === 'video'; };
  // Thumbnail yang sudah pernah dimuat langsung ditulis di kartu, jadi tidak berkedip (ikon lalu gambar) setiap
  // daftar digambar ulang; yang belum, ditandai data-th dan dimuat saat mendekati layar.
  const thA = (it) => (tg.thumbNow(it.id) ? '' : ` data-th="${esc(it.id)}"`);
  const thImg = (it) => { const u = tg.thumbNow(it.id); return u ? `<img src="${u}" alt="" decoding="async">` : ''; };
  /** Petak foto: gambar kecil persegi, video diberi tanda putar dan durasi tidak perlu. */
  function photoTile(it) {
    const on = sel.has(it.id);
    const k = kind(it);
    return `<div class="ptile${on ? ' sel' : ''}${it.hasThumb ? '' : ' noth'}" data-id="${esc(it.id)}" role="button" tabindex="0" aria-label="${esc(it.n)}"${sel.size ? ` aria-pressed="${on}"` : ''}>`
      + `<span class="chk">${ic('check')}</span><div class="thumb${it.hasThumb ? ' th' : ''}" data-k="${look(it)}"${it.hasThumb ? thA(it) : ''}>${it.hasThumb ? thImg(it) : ''}${ic(look(it))}</div>`
      + `${k === 'video' ? `<span class="pvid">${ic('play')}</span>` : ''}${it.st ? `<span class="pstar">${ic('star')}</span>` : ''}</div>`;
  }
  /** Kelompok bulan untuk tab Foto: [{ label: 'Desember 2026', items }] */
  function byMonth(L) {
    const out = [];
    const now = new Date();
    for (const it of L) {
      const d = new Date(it.e || 0);
      const key = d.getFullYear() * 12 + d.getMonth();
      // Nama bulan (Intl, lambat) hanya dibuat saat bulannya berganti, bukan untuk setiap foto
      if (!out.length || out[out.length - 1].key !== key) out.push({ key, label: key === now.getFullYear() * 12 + now.getMonth() ? 'Bulan ini' : monthYear(d), items: [] });
      out[out.length - 1].items.push(it);
    }
    return out;
  }
  /** Kunci urutan menurut jenis: kelompok (dokumen, gambar, ...) lalu ekstensi, seperti "Jenis" di OneDrive/Dropbox. */
  const extKey = (it) => `${group(it)}.${(/\.([a-z0-9]{1,6})$/i.exec(it.n || '') || [])[1]?.toLowerCase() || ''}`;
  function card(it) {
    const k = kind(it);
    let sub = it.t && st.tab === 'trash' ? (it.k === 'folder' ? leftText(it) : `${fmt(it.s)} · ${leftText(it)}`)
      : it.k === 'folder' ? `${kidText(it.id)} · ${day(it.e)}` : it.broken ? 'Upload belum selesai' : `${fmt(it.s)} · ${day(it.e)}`;
    // Berbintang & hasil pencarian: tunjukkan foldernya, karena isinya datang dari mana saja (seperti Google Drive)
    if ((st.tab === 'star' || st.q) && !(st.tab === 'trash' && it.t)) sub += ` · ${where(it)}`;
    // Sampah: tunjukkan asal item (seperti "Lokasi asal" di Google Drive/OneDrive)
    else if (st.tab === 'trash' && it.t) sub += ` · dari ${where(it)}`;
    const offB = it.k === 'file' && !it.t && offlineSupported && isOffline(it.id) ? `<span class="offi" title="Tersedia offline" aria-label="Tersedia offline">${ic('offline')}</span>` : '';
    const stI = it.st ? ic('star', 'stari') : '';
    const star = stI + offB;
    const snip = st.q && qHits.has(it.id) ? `<small class="snip">${ic('search')}${qHits.get(it.id) ? esc(qHits.get(it.id)) : 'Kata ini ada di isi dokumen'}</small>` : '';
    const more = `<button class="more" data-m="${esc(it.id)}" aria-label="Opsi ${esc(it.n)}">${ic('more')}</button>`;
    // Tampilan kisi menyembunyikan baris keterangan; di hasil pencarian & Berbintang foldernya tetap ditulis,
    // supaya dua file bernama sama dari folder berbeda bisa dibedakan
    const gloc = st.view === 'grid' && (st.tab === 'star' || st.q) && !(st.tab === 'trash' && it.t) ? `<small class="gloc">${ic('folder')}${esc(where(it))}</small>` : '';
    const on = sel.has(it.id);
    const chk = `<span class="chk">${ic('check')}</span>`;
    const attrs = `data-id="${esc(it.id)}" role="button" tabindex="0"${sel.size ? ` aria-pressed="${on}"` : ''}${canDrag && !it.t && !it.broken ? ' draggable="true"' : ''}`;
    // Kartu folder: jumlah isi di bawah nama (seperti Dropbox/OneDrive), supaya tahu folder mana yang kosong
    if (it.k === 'folder' && st.view === 'grid') return `<div class="card fold${on ? ' sel' : ''}"${folderStyle(it.fc)} ${attrs}>${chk}${ic('folder')}<span class="fmeta"><b>${esc(it.n)}</b><small>${esc(st.tab === 'trash' && it.t ? leftText(it) : kidText(it.id))}</small></span>${star}${more}</div>`;
    const hasThumb = it.k === 'file' && it.hasThumb;
    return `<div class="card${it.broken ? ' broken' : ''}${on ? ' sel' : ''}"${it.k === 'folder' ? folderStyle(it.fc) : ''} ${attrs}>${chk}<div class="thumb${hasThumb ? ' th' : ''}" data-k="${it.broken ? 'file' : look(it)}"${hasThumb ? thA(it) : ''}>${hasThumb ? thImg(it) : ''}${ic(it.broken ? 'warn' : look(it))}${!hasThumb && it.k === 'file' && !it.broken ? extTag(it) : ''}${k === 'video' && hasThumb ? `<span class="play">${ic('play')}</span>` : ''}${st.view === 'grid' ? offB : ''}</div>
      <div class="meta">${st.view === 'grid' ? stI : ''}<b>${esc(it.n)}</b><small>${esc(sub)}</small>${snip}${gloc}</div>${st.view === 'list' ? `<span class="flg">${star}</span>${cols(it)}` : ''}${more}</div>`;
  }
  // Tampilan daftar di layar lebar: kolom Diubah dan Ukuran dengan judul yang bisa diklik untuk mengurutkan
  // (seperti Google Drive, OneDrive, dan Dropbox di komputer). Di HP kolom disembunyikan lewat CSS.
  const colsOn = () => st.tab !== 'trash' && st.tab !== 'star';
  const cols = (it) => colsOn()
    ? `<span class="col cd">${esc(day(it.e))}</span><span class="col cs">${it.k === 'folder' ? '—' : it.broken ? '' : esc(fmt(it.s))}</span>`
    : '';
  function listHead() {
    if (!colsOn() || st.tab === 'recent') return '';
    const b = (k, label, cls = '') => {
      const on = st.sort === k;
      const dir = on ? (st.rev ? ' ↑' : ' ↓') : '';
      return `<button class="lhb${cls}${on ? ' on' : ''}" data-srt="${k}" aria-label="Urutkan menurut ${label}${on ? (st.rev ? ', terbalik' : '') : ''}">${label}${k === 'name' ? (on ? (st.rev ? ' ↓' : ' ↑') : '') : dir}</button>`;
    };
    return `<div class="lh" role="group" aria-label="Urutkan">${b('name', 'Nama', ' n')}${b('date', 'Diubah', ' col cd')}${b('size', 'Ukuran', ' col cs')}<span class="lhm"></span></div>`;
  }
  /** Kerangka kartu berkilau selama daftar Drive pertama kali dimuat (gaya Drive/Dropbox). */
  function skeleton(view) {
    const n = view === 'grid' ? 8 : 7;
    const one = '<div class="card sk" aria-hidden="true"><div class="thumb"></div><div class="meta"><b></b><small></small></div></div>';
    return `<div class="skwrap" role="status" aria-label="Memuat Drive"><div class="sec sk-t"></div><div class="${view === 'grid' ? 'grid' : 'list'}">${one.repeat(n)}</div></div>`;
  }
  /** Label ekstensi (MKV, PDF, ...) di bawah ikon file yang tidak punya thumbnail. */
  const extTag = (it) => { const m = /\.([a-z0-9]{1,5})$/i.exec(it.n || ''); return m ? `<span class="ext">${esc(m[1].toUpperCase())}</span>` : ''; };
  let quickL = [];
  // File yang dibuka di perangkat ini (untuk akses cepat), disimpan lokal saja
  let opened = LS.get('awk_opened') || {};
  const markOpened = (it) => { if (it?.k === 'file') { opened = noteOpened(opened, it.id); LS.set('awk_opened', opened); } };
  // Tombol geser kiri/kanan di baris Akses cepat (desktop/mouse), seperti saran file di Google Drive
  function quickNav(w) {
    if (!w) return;
    const q = w.querySelector('.quick'), L = w.querySelector('.qnav.l'), R = w.querySelector('.qnav.r');
    const upd = () => {
      const max = q.scrollWidth - q.clientWidth - 2;
      L.hidden = q.scrollLeft <= 2;
      R.hidden = q.scrollLeft >= max;
      w.classList.toggle('fl', !L.hidden);
      w.classList.toggle('fr', !R.hidden);
    };
    q.addEventListener('scroll', upd, { passive: true });
    w.addEventListener('click', (e) => {
      const b = e.target.closest('[data-qn]');
      if (!b) return;
      e.stopPropagation();
      q.scrollBy({ left: +b.dataset.qn * Math.max(200, q.clientWidth * 0.8), behavior: 'smooth' });
    });
    requestAnimationFrame(upd);
  }
  function qcard(it) {
    const k = kind(it);
    const when = quickWhen(it, opened, day);
    return `<button class="qk" data-q="${esc(it.id)}" aria-label="${esc(it.n)}, ${esc(when)}"><div class="thumb${it.hasThumb ? ' th' : ''}" data-k="${look(it)}"${it.hasThumb ? thA(it) : ''}>${it.hasThumb ? thImg(it) : ''}${ic(look(it))}${it.hasThumb ? '' : extTag(it)}${k === 'video' && it.hasThumb ? `<span class="play">${ic('play')}</span>` : ''}</div><b>${esc(it.n)}</b><small>${esc(when)}</small></button>`;
  }
  /** Nama folder tempat item berada, untuk tab Berbintang. */
  const where = (it) => { const p = par(it); return p ? p.n : 'Drive Saya'; };
  const EMPTY = {
    home: ['Folder ini masih kosong', 'Ketuk tombol Baru untuk mengunggah file atau membuat folder.'],
    star: ['Belum ada yang berbintang', 'Beri bintang pada file penting supaya gampang dicari.'],
    recent: ['Belum ada file', 'File yang baru diunggah atau diubah akan muncul di sini.'],
    photos: ['Belum ada foto atau video', 'Foto dan video dari semua folder tampil di sini, dikelompokkan per bulan. Nyalakan Cadangan galeri supaya foto HP tersimpan otomatis.'],
    trash: ['Sampah kosong', 'File yang dihapus disimpan di sini 30 hari, lalu dihapus permanen otomatis.'],
  };
  // Jumlah isi langsung tiap folder, dihitung sekali per render (bukan per kartu)
  let kidN = new Map();
  function countKids() {
    kidN = new Map();
    for (const x of items.values()) {
      if (x.t || x.vh) continue;
      const k = pid(x);
      let c = kidN.get(k);
      if (!c) kidN.set(k, (c = { f: 0, d: 0 }));
      if (x.k === 'folder') c.d++; else c.f++;
    }
  }
  const kidText = (id) => {
    const c = kidN.get(id);
    if (!c || (!c.f && !c.d)) return 'Kosong';
    return c.d && c.f ? `${num(c.d + c.f)} item` : c.d ? `${num(c.d)} folder` : `${num(c.f)} file`;
  };
  /** Pil pemakaian (terpakai · jumlah file) di kepala halaman. */
  function paintQuota() {
    let used = 0, count = 0;
    // Versi lama ikut memakai ruang, tapi bukan file tersendiri (sama dengan hitungan halaman Penyimpanan)
    for (const it of items.values()) if (it.k === 'file') { used += it.s || 0; if (!it.vh) count++; }
    const h = `<span class="qti">${ic('cloud')}</span><span class="qtx"><span class="qtr"><b>${esc(fmt(used))}</b><span class="qtb">Tanpa batas</span></span><small>terpakai · ${num(count)} file</small></span>`;
    const q = $('#qt');
    if (q._h !== h) { q._h = h; q.innerHTML = h; }
    q.setAttribute('aria-label', `${fmt(used)} terpakai, ${num(count)} file, kapasitas tanpa batas. Lihat pemakaian penyimpanan`);
    return { used, count };
  }
  // Upload beruntun (cadangan galeri, banyak file) yang terlihat di layar: paling sering sekali per 1,2 detik digambar
  // ulang, bukan tiap file. File pertama tetap langsung tampil.
  function renderSoon() {
    if (upRT) return;
    const wait = upRAt + 1200 - Date.now();
    if (wait <= 0) { upRAt = Date.now(); render(); return; }
    upRT = setTimeout(() => { upRT = 0; upRAt = Date.now(); render(); }, wait);
  }
  /** Item baru ini tidak akan terlihat di layar sekarang (folder lain di Drive Saya, tanpa pencarian, bukan di akar). */
  const offScreen = (it) => st.tab === 'home' && !st.q && !st.loading && st.folder !== 'root' && pid(it) !== st.folder && !sel.size;
  const srvHide = () => !!st.q || (st.tab !== 'home' && st.tab !== 'recent');
  let lastNav = '', navFlip = false;
  let win = null; // daftar bertahap yang sedang tampil
  const cardEl = (id) => $('#out').querySelector(`[data-id="${CSS.escape(id)}"]`);
  // Posisi gulir saat digambar ulang. lastNk = tab|folder, lastVk = itu + cari/saring/urutan/tampilan.
  let lastNk = '', lastVk = '', lastQ = '', qBack = null;
  /** Kartu daftar pertama yang terlihat di bawah header, dan jaraknya dari atas layar. */
  function firstVisible() {
    const hb = root.querySelector('header')?.getBoundingClientRect().bottom || 0;
    for (const c of $('#out').querySelectorAll('[data-sx] [data-id]')) {
      const r = c.getBoundingClientRect();
      if (r.bottom > hb + 1) return { id: c.dataset.id, top: r.top };
    }
    return null;
  }
  function render() {
    treeC = null;
    // Layar yang sama digambar ulang (upload selesai, mode pilih, bintang, ganti nama): kartu yang tadi terlihat tetap di
    // tempatnya. Kata kunci/saringan/urutan berubah: hasil mulai dari atas. Pencarian ditutup: kembali ke posisi semula.
    const nk = `${st.tab}|${st.folder}`;
    const vk = `${nk}|${st.q}|${st.type}|${st.when}|${st.sort}|${st.rev}|${st.view}`;
    let anchor = null, toTop = false, backY = null;
    if (nk === lastNk && lastVk) {
      if (vk === lastVk) anchor = scrollY > 0 ? firstVisible() : null;
      else if (lastQ && !st.q && qBack?.nk === nk) backY = qBack.y;
      else {
        if (!lastQ && st.q) qBack = { nk, y: scrollY };
        toTop = true;
      }
    } else if (nk !== lastNk) qBack = null;
    lastNk = nk; lastVk = vk; lastQ = st.q;
    const sv = $('#srv');
    if (sv) sv.hidden = srvHide();
    // Folder yang sedang dibuka ikut dibuang ke sampah (misalnya dari hasil pencarian): jangan tetap "di dalamnya",
    // karena file yang diunggah ke sana langsung masuk sampah. Pindah ke folder induk terdekat yang masih ada.
    if (st.folder !== 'root' && !st.loading && items.size) {
      const cur = items.get(st.folder);
      if (!cur || !alive(cur)) {
        const up = cur ? path(st.folder).filter((x) => x.id !== st.folder && alive(x)) : [];
        st.folder = up.length ? up[up.length - 1].id : 'root';
      }
    }
    root.querySelectorAll('#nav button').forEach((b) => (b.dataset.t === st.tab ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current')));
    const cr = $('#crumbs');
    if (st.q) cr.innerHTML = `<button>${st.tab === 'trash' ? 'Hasil pencarian di Sampah' : 'Hasil pencarian'}</button>`;
    else if (st.tab === 'home') {
      // Nama folder yang sedang dibuka bisa diketuk untuk membuka menunya (ganti nama, bagikan, warna, dll.), seperti Google Drive
      cr.innerHTML = ['<button data-f="root">Drive Saya</button>', ...path(st.folder).map((x) => `<span class="sep" aria-hidden="true">${ic('chevr')}</span><button data-f="${esc(x.id)}"${x.id === st.folder ? ` class="cur" aria-haspopup="menu" aria-label="${esc(x.n)}, buka menu folder"` : ''}>${esc(x.n)}${x.id === st.folder ? ic('chevd', 'crm') : ''}</button>`)].join('');
      cr.scrollLeft = cr.scrollWidth;
      crumbEdge();
    } else cr.innerHTML = `<button>${{ star: 'Berbintang', recent: 'Terbaru', trash: 'Sampah', photos: 'Foto' }[st.tab]}</button>`;
    if (st.q || st.tab !== 'home') crumbEdge();
    // Di dalam subfolder, header di HP diringkas (pil pemakaian disembunyikan)
    root.classList.toggle('deep', !!st.q || st.tab !== 'home' || st.folder !== 'root');
    // Arah urutan bawaan: nama A-Z, terbaru dulu, terbesar dulu. Tombol panah membaliknya.
    const asc = (st.sort === 'name' || st.sort === 'type') !== st.rev;
    $('#dir').innerHTML = ic(asc ? 'up' : 'down');
    const dirTxt = { name: asc ? 'A ke Z' : 'Z ke A', date: asc ? 'terlama dulu' : 'terbaru dulu', size: asc ? 'terkecil dulu' : 'terbesar dulu', type: asc ? 'jenis A ke Z' : 'jenis Z ke A' }[st.sort];
    $('#dir').setAttribute('aria-label', `Urutan: ${dirTxt}. Ketuk untuk membalik`);
    $('#dir').title = `Urutan: ${dirTxt}`;
    const timeOnly = (st.tab === 'recent' || st.tab === 'photos') && !st.q;
    $('#dir').hidden = timeOnly;
    // Tab Terbaru selalu urut menurut waktu: pilihan urutan tidak berlaku di sana
    $('#sort').hidden = timeOnly;
    $('#vw').hidden = st.tab === 'photos' && !st.q;
    $('#vw').innerHTML = ic(st.view === 'grid' ? 'list' : 'grid');
    $('#vw').setAttribute('aria-label', st.view === 'grid' ? 'Tampilan daftar' : 'Tampilan grid');
    $('#q').placeholder = st.tab === 'trash' ? 'Cari di Sampah' : 'Cari di Drive';
    $('#fab').hidden = (st.loading && !items.size) || st.tab === 'trash' || !!st.q || sel.size > 0;
    if (!st.loading) saveCache();
    const { count } = paintQuota();
    const out = $('#out');
    // Kartu lama dibuang setiap render: lepaskan dari pengamat thumbnail supaya tidak menumpuk di memori
    thObs.disconnect();
    win?.stop();
    // Tampilan kerangka/kosong tidak punya daftar bertahap: ensure()/reach() jangan memakai daftar lama
    if (st.loading && !items.size) { win = null; out.innerHTML = skeleton(st.view); return; }
    renderChips();
    const L = rows();
    lastL = L;
    countKids();
    // Pindah folder/tab: daftar baru muncul dengan transisi halus (hanya opacity/transform, ringan di HP)
    const navKey = `${st.tab}|${st.folder}|${st.q ? 'q' : ''}`;
    const keepN = !toTop && backY == null && navKey === lastNav && win && scrollY > innerHeight ? win.shown : 0;
    if (navKey !== lastNav) { lastNav = navKey; navFlip = !navFlip; out.classList.toggle('enter1', navFlip); out.classList.toggle('enter2', !navFlip); }
    if (sel.size) {
      const vis = new Set(L.map((x) => x.id));
      for (const id of [...sel]) if (!vis.has(id)) sel.delete(id);
      // Pilihan yang tidak terlihat lagi baru dibuang di sini: tombol Baru dihitung ulang supaya tidak tetap tersembunyi
      if (!sel.size) $('#fab').hidden = st.tab === 'trash' || !!st.q;
    }
    renderSel(L);
    let top = '';
    if (st.q) top = readNote();
    if (st.tab === 'trash' && L.length && !st.q) top = `<div class="note"><span>Isi sampah (${fmt(L.reduce((a, x) => a + (x.k === 'folder' ? folderStats(desc(x.id).map((d) => ({ ...d, t: false }))).bytes : x.s || 0), 0))}) bisa dipulihkan. Item yang sudah 30 hari di sampah dihapus permanen otomatis.</span><button class="btn" id="empt">Kosongkan</button></div>`;
    if (!L.length) {
      win = null;
      const tn = st.type && GROUPS.find((g) => g[0] === st.type)[1];
      out.innerHTML = top + (tn
        ? `<div class="empty">${ic('search')}<h3>Tidak ada ${esc(tn.toLowerCase())} di sini</h3><div><button class="btn" id="clrT">Tampilkan semua jenis</button></div></div>`
        : `<div class="empty"><span class="art">${ic(st.q ? 'search' : { trash: 'trash', star: 'star', recent: 'clock', photos: 'image' }[st.tab] || 'cloud')}</span><h3>${st.q ? `Tidak ada hasil untuk “${esc(st.q.trim().length > 40 ? st.q.trim().slice(0, 39) + '…' : st.q.trim())}”` : EMPTY[st.tab][0]}</h3><div>${st.q ? (inFolderScope() ? 'Tidak ada di folder ini.' : 'Coba kata kunci lain.') : EMPTY[st.tab][1]}</div>${inFolderScope() ? `<button class="btn" id="allF">${ic('search')}Cari di seluruh Drive</button>` : ''}${!st.q && st.tab === 'home' ? `<button class="btn p" id="emNew">${ic('upload')}Unggah atau buat</button>` : ''}</div>`);
      $('#emNew')?.addEventListener('click', () => $('#fab').click());
      $('#allF')?.addEventListener('click', () => { st.inF = false; render(); });
      $('#clrT')?.addEventListener('click', () => { st.type = ''; render(); });
      $('#rdx')?.addEventListener('click', () => (reading ? (reading.stop = true) : readDocs()));
      return;
    }
    const F = L.filter((x) => x.k === 'folder'), Fi = L.filter((x) => x.k !== 'folder');
    const lc = colsOn() ? ' cols' : '';
    // Hanya kartu di sekitar layar yang digambar; sisanya menyusul saat digulir (lihat chunks.js)
    const wrapOpen = st.view === 'grid' ? '<div class="grid">' : `<div class="list${lc}">`;
    let secs, tail = '';
    if (st.tab === 'photos' && !st.q) {
      top += `<p class="pcount">${L.length} foto & video</p>`;
      secs = byMonth(L).map((g) => ({ head: `<div class="sec psec">${esc(g.label)}<small>${num(g.items.length)}</small></div>`, open: '<div class="pgrid">', items: g.items, fn: photoTile }));
    } else if (st.tab === 'recent' && !st.q) secs = groupByWhen(L, (x) => x.e).map((g) => ({ head: `<div class="sec">${esc(g.label)}</div>`, open: wrapOpen, items: g.items, fn: card }));
    else if (st.view === 'grid') secs = [['Folder', F], ['File', Fi]].filter((x) => x[1].length).map(([h, xs]) => ({ head: `<div class="sec">${h}</div>`, open: wrapOpen, items: xs, fn: card }));
    else secs = [{ open: wrapOpen, lead: listHead(), items: L, fn: card }];
    if (st.tab === 'home' && !st.q) tail = footHTML(F.length, Fi.length);
    // Layar yang sama digambar ulang (mis. upload selesai) saat sedang digulir ke bawah: jumlah kartunya dipertahankan
    // supaya posisi gulir tidak meloncat. Di dekat atas cukup potongan pertama.
    win = mountChunks(out, { top, secs, tail, count: keepN, onAdd: (el) => el.querySelectorAll('[data-th]').forEach((x) => thObs.observe(x)) });
    // Akses cepat: file terbaru di atas Drive Saya (hanya di akar, tanpa filter, di luar mode pilih)
    quickL = [];
    if (st.tab === 'home' && !st.q && st.folder === 'root' && !st.type && !sel.size) {
      // Isi folder AniDrive (data riwayat/progres aplikasi AniDrive) tidak ditampilkan di Akses cepat (permintaan Iyos)
      const qmemo = new Map();
      const up = (x) => { const p = pid(x); return p && p !== 'root' ? items.get(p) || null : null; };
      const picks = quickPicks(items.values(), alive, 8, opened, (it) => quickHidden(it, up, qmemo));
      if (quickWorth(count, picks)) {
        quickL = picks;
        out.insertAdjacentHTML('afterbegin', `<section class="quickw" aria-label="Akses cepat"><div class="sec">Akses cepat</div><div class="qwrap"><div class="quick">${picks.map(qcard).join('')}</div><button class="qnav l" data-qn="-1" aria-label="Geser akses cepat ke kiri" tabindex="-1" hidden>${ic('back')}</button><button class="qnav r" data-qn="1" aria-label="Geser akses cepat ke kanan" tabindex="-1" hidden>${ic('fwd')}</button></div></section>`);
        quickNav(out.querySelector('.qwrap'));
      }
    }
    $('#empt')?.addEventListener('click', emptyTrash);
    $('#rdx')?.addEventListener('click', () => (reading ? (reading.stop = true) : readDocs()));
    out.querySelectorAll('.quickw [data-th]').forEach((el) => thObs.observe(el));
    if (toTop) scrollTo(0, 0);
    else if (backY != null) { win.reach(backY); scrollTo(0, backY); }
    else if (anchor) {
      // Tinggi kartu di luar layar baru perkiraan sampai digambar, jadi posisinya dibetulkan lagi di dua bingkai berikutnya
      // (kecuali layarnya sudah digulir sendiri atau daftarnya sudah diganti lagi)
      const mine = win, c0 = cardEl(anchor.id);
      let y = -1;
      const hold = () => {
        if (win !== mine || !c0?.isConnected || (y >= 0 && Math.abs(scrollY - y) > 400)) return;
        const d = c0.getBoundingClientRect().top - anchor.top;
        if (Math.abs(d) > 1) scrollBy(0, d);
        y = scrollY;
      };
      hold();
      requestAnimationFrame(() => { hold(); requestAnimationFrame(hold); });
    }
  }
  const thObs = new IntersectionObserver((ents) => {
    for (const e of ents) {
      if (!e.isIntersecting) continue;
      thObs.unobserve(e.target);
      const it = items.get(e.target.dataset.th);
      if (!it) continue;
      tg.thumbUrl(it).then((u) => {
        if (u && e.target.isConnected) {
          const img = new Image(); img.alt = ''; img.decoding = 'async'; img.src = u;
          e.target.prepend(img);
        }
      });
    }
  }, { rootMargin: '200px' });

  /**
   * Saringan yang hanya terlihat selama mencari dibuang saat pencarian dikosongkan: saringan waktu (kecuali di Terbaru,
   * yang chip waktunya tetap tampil tanpa mencari) dan saringan jenis di tab Foto (chipnya tersembunyi di sana, dulu
   * tetap aktif tanpa terlihat dan tombol kembali pertama seolah tidak berbuat apa-apa).
   */
  function dropQFilters() {
    if (st.tab !== 'recent') st.when = '';
    if (st.tab === 'photos') st.type = '';
  }
  function renderChips() {
    const c = $('#chips');
    const any = items.size > 0;
    c.hidden = !any || (st.tab === 'photos' && !st.q);
    if (c.hidden) return;
    const types = typesFor(st.tab);
    const fName = scopeChip() ? items.get(st.folder).n : '';
    c.innerHTML = (fName ? `<button data-inf="1" aria-pressed="${!!st.inF}" title="Cari hanya di folder ${esc(fName)}">${st.inF ? ic('check') : ic('folder')}Di folder ini</button><span class="chsep" aria-hidden="true"></span>` : '')
      + types.map(([k, t]) => `<button data-ty="${k}" aria-pressed="${st.type === k}">${st.type === k ? ic('check') : ''}${t}</button>`).join('')
      + (st.type ? `<button class="clr" data-ty="" aria-label="Hapus saringan">${ic('close')}</button>` : '')
      // Saringan waktu diubah (pencarian dan Terbaru)
      + (dateChips() ? `<span class="chsep" aria-hidden="true"></span>${DATE_FILTERS.map(([k, t]) => `<button data-wh="${k}" aria-pressed="${st.when === k}">${st.when === k ? ic('check') : ''}${t}</button>`).join('')}` : '');
    chipEdges();
  }
  const dateChips = () => !!st.q || st.tab === 'recent';
  const scopeChip = () => !!st.q && st.tab === 'home' && st.folder !== 'root' && items.has(st.folder);
  const inFolderScope = () => scopeChip() && !!st.inF;
  /** Ringkasan isi folder di bawah daftar. Menambah file cukup lewat tombol Baru (di desktop juga bisa seret file ke sini). */
  function footHTML(nF, nFi) {
    const parts = [];
    if (nF) parts.push(`${nF} folder`);
    if (nFi) parts.push(`${nFi} file`);
    const sum = parts.length && !st.type ? `<p class="sum">${parts.join(' · ')}</p>` : '';
    return sum;
  }
  // Pudarkan tepi kiri jalur lokasi kalau ada bagian yang tergeser keluar layar.
  function crumbEdge() {
    const c = $('#crumbs');
    c.classList.toggle('fl', c.scrollLeft > 4);
    c.classList.toggle('fr', c.scrollLeft + c.clientWidth < c.scrollWidth - 4);
  }
  // Pudarkan tepi deretan chip yang masih bisa digeser, supaya kelihatan ada pilihan lain.
  function chipEdges() {
    const c = $('#chips');
    c.classList.toggle('fl', c.scrollLeft > 4);
    c.classList.toggle('fr', c.scrollLeft + c.clientWidth < c.scrollWidth - 4);
  }

  // ---------- pilih banyak ----------
  function renderSel(L = lastL || rows()) {
    $('#out').classList.toggle('selmode', sel.size > 0);
    const bar = $('#sb');
    bar.hidden = !sel.size;
    if (!sel.size) { $('#sbw').innerHTML = ''; return; }
    const list = selItems();
    const B = (id, icon, label, bad) => `<button class="ib${bad ? ' bad' : ''}" id="${id}" aria-label="${label}" title="${label}">${ic(icon)}</button>`;
    let acts;
    if (st.tab === 'trash') acts = B('sR', 'restore', 'Pulihkan') + B('sP', 'trash', 'Hapus permanen', 1);
    else {
      const allStar = list.every((x) => x.st);
      acts = B('sS', 'star', allStar ? 'Hapus bintang' : 'Beri bintang') + B('sM', 'move', 'Pindahkan')
        + (list.some((x) => x.k === 'file' && !x.broken) ? B('sC', 'copy', 'Buat salinan') : '')
        + (list.some((x) => x.k === 'folder' || !x.broken) ? B('sD', 'dl', 'Unduh ke perangkat') : '')
        + B('sT', 'trash', 'Pindahkan ke sampah', 1)
        + (list.length === 1 ? B('sO', 'more', 'Opsi lainnya') : '');
    }
    const all = L.length > 0 && L.every((x) => sel.has(x.id));
    $('#sbw').innerHTML = `<button class="ib" id="sX" aria-label="Batal pilih">${ic('close')}</button><b aria-label="${sel.size} dipilih">${sel.size}<span class="sbl"> dipilih</span></b>`
      + (all ? '' : B('sA', 'all', 'Pilih semua')) + acts;
    const on = (id, f) => { const b = $('#' + id); if (b) b.onclick = f; };
    on('sX', clearSel);
    on('sA', () => { rows().forEach((x) => sel.add(x.id)); render(); });
    on('sS', bulkStar);
    on('sM', bulkMove);
    on('sC', () => { const L2 = selItems(); clearSel(); copyItems(L2); });
    on('sO', () => { const it = selItems()[0]; clearSel(); if (it) menu(it); });
    on('sD', bulkDownload);
    on('sT', bulkTrash);
    on('sR', bulkRestore);
    on('sP', () => { const L2 = selItems(); confirmD(`Hapus permanen ${L2.length} item?`, 'Item yang dipilih (beserta isi foldernya) akan dihapus selamanya dari Telegram.', 'Hapus', () => { clearSel(); purge(L2); }); });
  }
  /** Shift+klik: pilih semua item di antara item terakhir yang dipilih dan item ini. */
  function rangeSel(it) {
    const L = rows();
    const a = L.findIndex((x) => x.id === anchor);
    const b = L.findIndex((x) => x.id === it.id);
    if (a < 0 || b < 0) return toggleSel(it);
    const was = sel.size;
    for (let i = Math.min(a, b); i <= Math.max(a, b); i++) sel.add(L[i].id);
    selChanged(was);
  }
  const selItems = () => [...sel].map((id) => items.get(id)).filter(Boolean);
  function clearSel() { if (!sel.size) return; sel.clear(); render(); }
  /** Daftar digambar ulang (mis. mode pilih berubah): kartu yang sedang difokus keyboard diganti elemen baru, jadi fokus dikembalikan ke kartu yang sama. */
  function keepCardFocus(fn) {
    const id = document.activeElement?.closest?.('#out [data-id]')?.dataset.id;
    fn();
    if (!id) return;
    const el = cardEl(id);
    if (el && document.activeElement !== el) el.focus({ preventScroll: true });
  }
  let anchor = null; // item terakhir yang dipilih, untuk Shift+klik
  function toggleSel(it) {
    anchor = it.id;
    if (sel.has(it.id)) sel.delete(it.id); else sel.add(it.id);
    if (sel.size === 1 && navigator.vibrate) try { navigator.vibrate(15); } catch {}
    selChanged(sel.has(it.id) ? sel.size - 1 : sel.size + 1);
  }
  // Masuk/keluar mode pilih mengubah banyak hal (tombol Baru, Akses cepat, kotak centang): gambar ulang penuh.
  // Selama sudah dalam mode pilih, cukup tandai kartu yang berubah, tanpa menyusun ulang seluruh daftar & thumbnail.
  function selChanged(was) {
    if (!was !== !sel.size) render(); else paintSel();
  }
  /** Jalankan fn untuk tiap item berurutan, tampilkan progres, kembalikan item yang berhasil. */
  // keep: dipakai tombol Urungkan, yang bisa ditekan beberapa detik kemudian; pilihan yang sudah dibuat sesudahnya jangan dihapus
  async function bulk(list, fn, { keep = false } = {}) {
    const okL = [];
    let fail = 0;
    if (!keep) clearSel();
    for (const it of list) {
      try { await fn(it); okL.push(it); } catch (e) { console.error(e); fail++; }
      if (list.length > 2) msg(`Memproses ${okL.length + fail} dari ${list.length}…`);
    }
    msg('');
    render();
    return { okL, fail };
  }
  const failNote = (fail, e = '') => (fail ? ` (${fail} gagal${e})` : '');
  async function bulkStar() {
    const list = selItems();
    const v = !list.every((x) => x.st);
    const { okL, fail } = await bulk(list.filter((x) => x.st !== v), (it) => tg.editMeta(it, { st: v }));
    toast(`${okL.length} item ${v ? 'diberi bintang' : 'dihapus bintangnya'}${failNote(fail)}`);
  }
  function bulkMove() {
    const list = selItems();
    const exclude = new Set();
    for (const it of list) { exclude.add(it.id); if (it.k === 'folder') desc(it.id).forEach((x) => exclude.add(x.id)); }
    folderPicker({
      title: `Pindahkan ${list.length} item`, exclude, initial: st.tab === 'home' ? st.folder : 'root', ok: 'Pindahkan',
      onOk: (dest) => moveItems(list, dest),
    });
  }
  async function bulkTrash() {
    const now = Date.now();
    const { okL, fail } = await bulk(selItems(), (it) => tg.editMeta(it, trashPatch(now)));
    toast(`${okL.length} item dipindahkan ke sampah${failNote(fail)}`, 'Urungkan', async () => {
      const r = await bulk(okL, (it) => tg.editMeta(it, untrashPatch()), { keep: true });
      toast(`${r.okL.length} item dikembalikan${failNote(r.fail)}`);
    });
  }
  async function bulkRestore() {
    const { okL, fail } = await bulk(selItems(), (it) => tg.editMeta(it, restorePatch(it)));
    toast(`${okL.length} item dipulihkan${failNote(fail)}`);
  }
  async function bulkDownload() {
    const list = selItems().filter((x) => !x.t);
    const seen = new Map();
    for (const it of list) for (const x of it.k === 'folder' ? desc(it.id) : [it]) if (x.k === 'file' && !x.broken && !x.t && !x.vh) seen.set(x.id, x);
    const files = [...seen.values()];
    clearSel();
    // Folder, atau banyak file di web/desktop: satu file ZIP (browser hanya mengizinkan satu dialog simpan per klik)
    if (list.some((x) => x.k === 'folder') || (!native && files.length > 1)) {
      const name = list.length === 1 ? `${zipSafe(list[0].n)}.zip` : `Awanku Drive ${new Date().toISOString().slice(0, 10)}.zip`;
      return downloadZip(list, name);
    }
    for (const it of files) {
      await download(it);
      // "Batalkan" / "Batalkan semua" di panel transfer: sisa file pilihan ini juga tidak diunduh
      const j = [...jobs].reverse().find((y) => y.type === 'dl' && y.itemId === it.id);
      if (j?.msg === 'Dibatalkan') break;
    }
  }

  // ---------- overlays ----------
  const ov = $('#ov');
  let shareReady = false; // Drive sudah dimuat, file dari menu Bagikan bisa langsung diproses
  const pendingShare = [];
  // Fokus kembali ke tombol yang membuka dialog, dan Tab tidak keluar dari dialog (seperti aplikasi desktop)
  let ovRet = null;
  const FOC = 'button:not([disabled]),input:not([disabled]),select,textarea,[href],[tabindex]:not([tabindex="-1"])';
  // Interaksi terakhir dari keyboard (Tab/panah/Enter) atau dari sentuhan/mouse
  let kbdNav = false;
  document.addEventListener('keydown', (e) => { if (!e.ctrlKey && !e.metaKey && !e.altKey) kbdNav = true; }, true);
  document.addEventListener('pointerdown', () => { kbdNav = false; }, true);
  // Yang difokus sebelum dialog/pratinjau dibuka. Kalau kartunya sempat digambar ulang (ganti nama, bintang, pindah),
  // elemen lama sudah lepas dari halaman: fokus ke tombol ⋮ atau kartu item yang sama di daftar baru.
  const retOf = (el) => (el ? { el, id: el.closest?.('#out [data-id]')?.dataset.id || null, m: el.dataset?.m || null } : null);
  function refocus(r) {
    if (!r) return false;
    let t = r.el?.isConnected && r.el.offsetParent !== null ? r.el : null;
    if (!t && r.m) t = $('#out').querySelector(`[data-m="${CSS.escape(r.m)}"]`);
    if (!t && r.id) t = cardEl(r.id);
    if (!t) return false;
    t.focus?.({ preventScroll: !kbdNav });
    return true;
  }
  const showOv = () => {
    if (ov.hidden) ovRet = retOf(document.activeElement);
    // Dialog sebelumnya diganti tanpa ditutup: langkah batal dan penjaga tutupnya (catatan) tidak berlaku lagi.
    // Dulu penjaga catatan tertinggal, jadi dialog baru tidak bisa ditutup dengan Esc/ketuk di luar/kembali.
    else { ov._onClose = null; ov._guard = null; }
    ov.hidden = false;
    const d = ov.firstElementChild;
    if (d) {
      if (!d.getAttribute('role')) d.setAttribute('role', 'dialog');
      d.setAttribute('aria-modal', 'true');
      const h = d.querySelector('h3');
      if (h && !d.hasAttribute('aria-label')) { h.id = 'ovt'; d.setAttribute('aria-labelledby', 'ovt'); }
      if (!d.contains(document.activeElement)) {
        // Kolom isian di urutan pertama langsung difokus (ganti nama, folder baru). Selain itu, saat dibuka dengan sentuhan
        // atau mouse, fokus ke dialognya saja supaya tombol pertama tidak bercincin fokus; dengan keyboard,
        // fokus tetap ke tombol pertama seperti biasa.
        const first = [...d.querySelectorAll(FOC)].find((x) => x.offsetParent !== null);
        const field = first && (first.tagName === 'TEXTAREA' || (first.tagName === 'INPUT' && !/^(checkbox|radio|button|submit)$/.test(first.type)));
        if (first && (field || kbdNav)) first.focus();
        else { if (!d.hasAttribute('tabindex')) d.tabIndex = -1; d.focus?.({ preventScroll: true }); }
      }
    }
  };
  let afterClose = null; // halaman Pengaturan yang terbuka di belakang dialog ikut diperbarui (diisi di bawah)
  const close = () => {
    const guarded = !!ov._guard;
    ov._guard = null;
    // Dialog yang punya langkah batal (pemilih folder file dari menu Bagikan): ikut jalan saat ditutup lewat Esc, ketuk di luar, atau tombol kembali
    const onClose = ov._onClose;
    ov._onClose = null;
    ov.hidden = true; ov.innerHTML = ''; ov.className = 'ov'; delete ov.dataset.dlg;
    if (!refocus(ovRet) && !$('#pv').hidden) $('#pvx').focus();
    ovRet = null;
    // File dari menu Bagikan yang masuk saat catatan terbuka
    if (guarded && shareReady && pendingShare.length) setTimeout(() => shareDlg(pendingShare.splice(0)), 0);
    onClose?.();
    afterClose?.();
  };
  const trap = (box, e) => {
    const f = [...box.querySelectorAll(FOC)].filter((x) => x.offsetParent !== null);
    if (!f.length) return;
    const a = f[0], z = f[f.length - 1];
    if (e.shiftKey && (document.activeElement === a || !box.contains(document.activeElement))) { e.preventDefault(); z.focus(); }
    else if (!e.shiftKey && (document.activeElement === z || !box.contains(document.activeElement))) { e.preventDefault(); a.focus(); }
  };
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Tab') return;
    if (isLocked() && document.getElementById('lk')) trap(document.querySelector('.lk-ask') || document.getElementById('lk'), e);
    else if (!ov.hidden) trap(ov, e);
    else if (!$('#pv').hidden) trap($('#pv'), e);
    else if (!$('#set').hidden) trap($('#set'), e);
    else if (music?.isOpen()) trap(document.getElementById('mus'), e);
  });
  // ov._guard: dialog yang punya isi belum tersimpan (catatan teks) menangani penutupan sendiri
  ov.addEventListener('click', (e) => { if (e.target === ov && !ov._guard?.()) close(); });
  document.addEventListener('keydown', (e) => {
    // Layar kunci tampil: pintasan (Delete, Ctrl+A, /, Esc, panah) tidak boleh mengubah apa pun di baliknya
    if (isLocked()) return;
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || e.target.isContentEditable;
    // Pemutar musik layar penuh menutupi daftar: pintasan tidak boleh mengubah daftar yang tersembunyi di baliknya
    const free = ov.hidden && $('#pv').hidden && $('#set').hidden && !music?.isOpen() && !typing;
    // Pintasan desktop: Ctrl+A pilih semua, F2 ganti nama, / cari
    if (free && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
      const L = rows();
      if (L.length) { e.preventDefault(); keepCardFocus(() => { L.forEach((x) => sel.add(x.id)); render(); }); }
      return;
    }
    if (free && e.key === 'F2' && sel.size === 1 && st.tab !== 'trash') {
      e.preventDefault();
      const it = selItems()[0];
      if (it && !it.t) { clearSel(); renameDlg(it); }
      return;
    }
    if (free && e.key === '/' && !e.ctrlKey && !e.metaKey) { e.preventDefault(); $('#q').focus(); return; }
    if (free && e.key === '?' && !e.ctrlKey && !e.metaKey) { e.preventDefault(); keysHelp(); return; }
    if (e.key === 'Escape') { if (!ov.hidden) { if (!ov._guard?.()) close(); } else if (music?.isOpen()) music.back(); else if (!$('#pv').hidden) closePv(); else if (!$('#set').hidden) closeSet(); else if (!$('#up').hidden && !upMin && !typing) closeUp(); else keepCardFocus(clearSel); }
    // Tombol Delete saat memilih: pindahkan ke sampah (di tab Sampah: tidak melakukan apa-apa)
    // Panah kiri/kanan di pratinjau: file sebelumnya/berikutnya
    // + / - / 0 di pratinjau foto: perbesar, perkecil, ukuran asli
    else if (zoomer && ov.hidden && !$('#pv').hidden && ['+', '=', '-', '0'].includes(e.key) && !e.ctrlKey && !e.metaKey && !/^(INPUT|TEXTAREA)$/.test(e.target.tagName)) { e.preventDefault(); if (e.key === '0') zoomer.reset(); else zoomer.zoomBy(e.key === '-' ? 1 / 1.5 : 1.5); }
    else if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && ov.hidden && !$('#pv').hidden && !zoomer?.zoomed() && !/^(VIDEO|AUDIO|INPUT|TEXTAREA)$/.test(e.target.tagName)) pvStep(e.key === 'ArrowRight' ? 1 : -1);
    else if (e.key === 'Delete' && sel.size && free && st.tab !== 'trash') { e.preventDefault(); bulkTrash(); }
  });
  /** Daftar pintasan keyboard (tekan ? seperti di Google Drive). */
  function keysHelp() {
    const mod = /Mac|iPhone|iPad/.test(navigator.platform || '') ? '⌘' : 'Ctrl';
    const K = [
      [['/'], 'Cari di Drive'],
      [['Enter'], 'Buka file atau folder yang dipilih'],
      [['Spasi'], 'Pilih atau batal pilih'],
      [[mod, 'A'], 'Pilih semua'],
      [[mod, 'V'], 'Tempel gambar atau file untuk diunggah'],
      [['Shift', 'klik'], 'Pilih beberapa sekaligus'],
      [['F2'], 'Ganti nama'],
      [['Delete'], 'Pindahkan ke sampah'],
      [['Esc'], 'Tutup atau batal pilih'],
      [['←', '→'], 'File sebelumnya / berikutnya di pratinjau'],
      [['+', '−', '0'], 'Perbesar, perkecil, ukuran asli foto'],
      [['?'], 'Tampilkan daftar ini'],
    ];
    const row = ([keys, t]) => `<div class="kh"><span>${esc(t)}</span><span class="kk">${keys.map((k) => `<kbd>${esc(k)}</kbd>`).join('')}</span></div>`;
    sheet('Pintasan keyboard', [], `<div class="khs">${K.map(row).join('')}</div>`, { head: '<h3>Pintasan keyboard</h3>' });
  }
  function sheet(title, acts, extra = '', o = {}) {
    ov.className = o.cls ? `ov ${o.cls}` : 'ov';
    const head = o.head || `<h3>${esc(title)}</h3>`;
    const body = o.tiles
      ? `<div class="tiles">${acts.map((a, i) => `<button class="act tile" data-i="${i}"><span class="tic" data-c="${esc(a.c || '')}">${ic(a.i)}</span><span>${esc(a.t)}</span></button>`).join('')}</div>`
      : acts.map((a, i) => `<button class="act${a.bad ? ' bad' : ''}${a.sep ? ' sep' : ''}" data-i="${i}">${ic(a.i)}${esc(a.t)}</button>`).join('');
    ov.innerHTML = `<div class="sheet${o.tiles ? ' tl' : ''}" role="dialog" aria-label="${esc(title)}"><div class="grab"></div>${head}${extra}${body}</div>`;
    showOv();
    // Memilih salah satu aksi bukan "batal": langkah batal lembar ini (kalau ada) tidak dijalankan
    ov.querySelectorAll('.act').forEach((b) => (b.onclick = () => { ov._onClose = null; close(); acts[+b.dataset.i].f(); }));
  }
  /**
   * Dialog isian satu baris. o.dir: nama folder, jadi seluruh nama terpilih (bukan sampai titik terakhir, "Season 1.5").
   * o.check(v): kembalikan teks galat supaya dialog tetap terbuka dan nama yang diketik tidak hilang (seperti Google Drive).
   */
  function ask(title, val, ok, cb, o = {}) {
    ov.className = 'ov c';
    ov.innerHTML = `<form class="dlg"><h3>${esc(title)}</h3><input id="dv" value="${esc(val)}" maxlength="200" required aria-label="${esc(title)}" aria-describedby="dve"><p class="err" id="dve" role="alert" hidden></p><div class="row"><button type="button" class="btn" id="dc">Batal</button><button class="btn p">${esc(ok)}</button></div></form>`;
    showOv();
    const i = $('#dv'), er = $('#dve');
    i.focus();
    const dot = o.dir ? -1 : val.lastIndexOf('.');
    i.setSelectionRange(0, dot > 0 ? dot : val.length);
    i.oninput = () => { er.hidden = true; i.removeAttribute('aria-invalid'); };
    $('#dc').onclick = close;
    ov.querySelector('form').onsubmit = (e) => {
      e.preventDefault();
      const v = i.value.trim();
      if (!v) return;
      const bad = o.check?.(v);
      if (bad) { er.textContent = bad; er.hidden = false; i.setAttribute('aria-invalid', 'true'); i.focus(); return; }
      close(); cb(v);
    };
  }
  function confirmD(title, text, ok, cb) {
    ov.className = 'ov c';
    ov.innerHTML = `<div class="dlg"><h3>${esc(title)}</h3><p>${esc(text)}</p><div class="row"><button class="btn" id="dc">Batal</button><button class="btn d" id="dk">${esc(ok)}</button></div></div>`;
    showOv();
    $('#dc').onclick = close;
    $('#dk').onclick = () => { close(); cb(); };
  }

  // ---------- actions ----------
  function openItem(it) {
    if (st.q) rememberQ(st.q);
    if (it.k === 'folder') {
      if (it.t) return menu(it);
      sel.clear();
      if (st.tab === 'home' && !st.q) { const c = cardEl(it.id); scrollMem.set(st.folder, { y: scrollY, id: it.id, top: c ? c.getBoundingClientRect().top : 0 }); }
      Object.assign(st, { tab: 'home', folder: it.id, q: '' });
      $('#q').value = ''; $('#qx').hidden = true;
      render(); scrollTo(0, 0);
      return;
    }
    if (it.broken) return menu(it);
    // urutan sama seperti di layar (folder dulu di tampilan grid), untuk tombol sebelumnya/berikutnya
    pvList = rows().filter((x) => x.k !== 'folder' && !x.broken);
    preview(it);
  }
  function menu(it) {
    if (it.t || it.broken) {
      const A = [];
      if (it.t) A.push({ i: 'restore', t: 'Pulihkan', f: () => restore(it) });
      const upNow = it.broken && !it.t && jobs.some((x) => x.type === 'up' && active(x) && x.resume?.itemId === it.id);
      if (upNow) A.push({ i: 'upload', t: 'Sedang diunggah (lihat transfer)', f: () => { upMin = false; showJobs(); } });
      else if (it.broken && !it.t) A.push({ i: 'upload', t: 'Lanjutkan upload', f: () => resumeBroken(it) });
      if (it.t) A.push({ i: 'check', t: 'Pilih', f: () => toggleSel(it) });
      if (!upNow) A.push({ i: 'trash', t: 'Hapus permanen', bad: 1, f: () => confirmD('Hapus permanen?', `"${it.n}"${it.k === 'folder' ? ' beserta isinya' : ''} akan dihapus selamanya dari Telegram.`, 'Hapus', () => purge([it])) });
      return sheet(it.n, A, '', { head: sheetHead(it) });
    }
    const A = [{ i: 'open', t: 'Buka', f: () => openItem(it) }];
    if (it.k !== 'folder') A.push({ i: 'dl', t: 'Unduh ke perangkat', f: () => download(it) });
    else A.push({ i: 'dl', t: 'Unduh sebagai ZIP', f: () => downloadZip([it], `${zipSafe(it.n)}.zip`) });
    if (it.k !== 'folder' && native) A.push({ i: 'ext', t: 'Buka di aplikasi lain', f: () => download(it, { open: true }) });
    if (it.k === 'file' && !it.broken && canSend(it)) A.push({ i: 'send', t: 'Kirim salinan', f: () => sendCopy(it) });
    if (it.k === 'file' && offlineSupported) A.push(isOffline(it.id)
      ? { i: 'offline', t: 'Hapus dari offline', f: () => removeOffline(it.id).then(() => toast(`"${it.n}" tidak lagi tersedia offline`)) }
      : { i: 'offline', t: 'Tersedia offline', f: () => toOffline(it) });
    if (it.k === 'folder' && offlineSupported) {
      const fs = folderFiles(it.id);
      if (fs.length) A.push(fs.every((x) => isOffline(x.id))
        ? { i: 'offline', t: 'Hapus isi folder dari offline', f: () => folderOfflineOff(it, fs) }
        : { i: 'offline', t: 'Simpan isi folder offline', f: () => folderOffline(it) });
    }
    if (it.k === 'file' && !it.broken) A.push({ i: 'link', t: 'Bagikan link', f: () => linkDlg(it) });
    if (it.k === 'folder') A.push({ i: 'globe', t: siteOf(it.id) ? 'Situs & link folder (aktif)' : 'Publikasikan sebagai situs/link', f: () => siteDlg(it) });
    A.push({ i: 'check', t: 'Pilih', f: () => toggleSel(it) });
    A.push(
      { i: 'edit', t: 'Ganti nama', f: () => renameDlg(it) },
      { i: 'star', t: it.st ? 'Hapus bintang' : 'Beri bintang', f: () => act(() => tg.editMeta(it, { st: !it.st })) },
      { i: 'move', t: 'Pindahkan', f: () => moveDlg(it) },
      ...(it.k === 'folder' ? [{ i: 'folder', t: 'Warna folder', f: () => colorDlg(it) }] : []),
      ...(it.k === 'file' && !it.broken ? [{ i: 'copy', t: 'Buat salinan', f: () => copyItems([it]) }] : []),
      { i: 'copy', t: 'Salin ke…', f: () => copyToDlg([it]) },
      ...(it.k === 'file' && versionsOf(items, it).length ? [{ i: 'clock', t: `Versi lama (${versionsOf(items, it).length})`, f: () => versionsDlg(it) }] : []),
      { i: 'info', t: 'Detail', f: () => details(it) },
      { i: 'trash', t: 'Pindahkan ke sampah', bad: 1, sep: 1, f: () => trash(it) },
    );
    sheet(it.n, A, '', { head: sheetHead(it) });
  }
  /** Kepala lembar menu: ikon/jenis file, nama, dan keterangan singkat (seperti Google Drive). */
  function sheetHead(it) {
    const k = look(it);
    const sub = it.k === 'folder' ? `Folder · ${where(it)}` : `${fmt(it.s)} · ${day(it.e)}`;
    return `<div class="shd"><span class="thumb mini" data-k="${k}"${it.k === 'folder' ? folderStyle(it.fc) : ''}>${ic(k)}</span><div><h3>${esc(it.n)}</h3><small>${esc(sub)}</small></div></div>`;
  }
  /** Pilih warna folder (seperti Google Drive): membantu membedakan folder penting sekilas. */
  function colorDlg(it) {
    ov.className = 'ov';
    const cur = it.fc && folderHex(it.fc) ? it.fc : '';
    const dots = FOLDER_COLORS.map(([k, name, hex]) => `<button class="fcd${k === cur ? ' on' : ''}" data-c="${k}" aria-label="${esc(name)}" aria-pressed="${k === cur}" title="${esc(name)}"><i style="background:${hex || 'var(--mut)'}">${k ? '' : ic('close')}</i><small>${esc(name)}</small></button>`).join('');
    ov.innerHTML = `<div class="sheet" role="dialog" aria-label="Warna folder"><div class="grab"></div><h3>Warna "${esc(it.n)}"</h3><div class="fcgrid">${dots}</div></div>`;
    showOv();
    ov.querySelectorAll('.fcd').forEach((b) => (b.onclick = () => {
      close();
      const fc = b.dataset.c;
      if (fc === cur) return;
      act(() => tg.editMeta(it, { fc }));
    }));
  }
  function renameDlg(it) {
    const taken = (v) => v.toLowerCase() !== it.n.toLowerCase() && namesIn(pid(it), it.id).has(v.toLowerCase());
    ask('Ganti nama', it.n, 'Simpan', (v) => {
      if (v === it.n) return;
      if (taken(v)) return toast(`Sudah ada "${v}" di folder ini. Pakai nama lain.`);
      act(() => tg.editMeta(it, { n: v }));
    }, { dir: it.k === 'folder', check: (v) => (taken(v) ? `Sudah ada "${v}" di folder ini. Pakai nama lain.` : '') });
  }
  function storage() {
    const all = [...items.values()];
    const old = all.filter((x) => x.vh && x.k === 'file');
    const r = summarize(all.filter((x) => !x.vh), alive);
    const oldB = old.reduce((a, x) => a + (x.s || 0), 0);
    r.used += oldB;
    const names = Object.fromEntries(GROUPS);
    // Satu batang berwarna per jenis (seperti Google One), lalu keterangan per jenis dengan titik warnanya
    const tot = r.groups.reduce((a, x) => a + x[1], 0) || 1;
    const bars = (r.groups.length ? `<div class="sbar" role="img" aria-label="Pemakaian per jenis file">${r.groups.map(([g, b]) => `<u data-g="${esc(g)}" style="flex:${Math.max(0.012, b / tot).toFixed(4)}"></u>`).join('')}</div>` : '')
      + r.groups.map(([g, b, n]) => `<div class="sg" data-g="${esc(g)}"><i></i><span>${esc(names[g] || g)}</span><small>${num(n)} file</small><b>${fmt(b)}</b></div>`).join('');
    // Kartu "Bersihkan duplikat" (seperti saran hemat ruang di Google One), di atas daftar File terbesar
    const dup = findDupes(all, alive);
    const dupN = dup.reduce((a, g) => a + g.extra.length, 0), waste = dup.reduce((a, g) => a + g.size * g.extra.length, 0);
    const dupC = dupN ? `<button class="dupc" type="button"><span class="dci">${ic('copy')}</span><span class="dct"><b>Bersihkan file duplikat</b><small>${dupN} salinan · ${esc(fmt(waste))} bisa dihemat</small></span>${ic('chevr')}</button>` : '';
    const extra = `<div class="stor"><p><b>${fmt(r.used)}</b> terpakai dari kapasitas tanpa batas · ${num(r.files)} file${r.trash ? `<br>Sampah memakai ${fmt(r.trash)} (${num(r.trashFiles)} file)` : ''}${old.length ? `<br>Versi lama memakai ${fmt(oldB)} (${num(old.length)} versi)` : ''}</p>${bars}${dupC}${r.biggest.length ? '<div class="sec">File terbesar</div>' : ''}</div>`;
    const acts = r.biggest.map((it) => ({ i: look(it), t: `${it.n} · ${fmt(it.s)}`, f: () => openItem(it) }));
    if (r.trash) acts.push({ i: 'trash', t: 'Buka Sampah', f: () => { sel.clear(); st.tab = 'trash'; st.q = ''; $('#q').value = ''; $('#qx').hidden = true; render(); scrollTo(0, 0); } });
    acts.push({ i: 'link', t: 'Pindah dari link', f: pindah });
    if (offlineSupported) acts.push({ i: 'offline', t: `File offline${offlineList().length ? ` (${offlineList().length})` : ''}`, f: () => offlineDlg() });
    if (gallerySupported) acts.push({ i: 'image', t: 'Cadangan galeri', f: () => gal?.open() });
    acts.push({ i: 'lock', t: 'Kunci aplikasi', f: () => openLockSettings({ ov, showOv, close: closeDlg, toast }) });
    if (updateSupported) acts.push({ i: 'refresh', t: 'Periksa pembaruan aplikasi', f: () => { toast('Memeriksa pembaruan…'); checkUpdate({ manual: true, notify: toast }); } });
    // Garis pemisah antara daftar File terbesar dan menu lainnya
    if (r.biggest.length && acts[r.biggest.length]) acts[r.biggest.length].sep = 1;
    sheet('Penyimpanan', acts, extra);
    ov.querySelector('.dupc')?.addEventListener('click', () => dupesDlg());
    if (updateSupported) versionName().then((v) => { const p = ov.querySelector('.stor'); if (v && p && !p.querySelector('.ver')) p.insertAdjacentHTML('beforeend', `<p class="ver">Awanku Drive v${esc(v)}</p>`); });
  }
  /**
   * File duplikat (nama dasar & ukuran sama), seperti "Bersihkan ruang" di Google One. Yang disarankan
   * disimpan ditandai; salinan lain bisa dibuang ke sampah satu per satu atau sekaligus (bisa diurungkan).
   */
  function dupesDlg() {
    const G = findDupes([...items.values()], alive);
    if (!G.length) { close(); return toast('Tidak ada file duplikat'); }
    const extra = G.flatMap((g) => g.extra);
    const waste = extra.reduce((a, x) => a + (x.s || 0), 0);
    const when = (x) => new Date(x.c || x.e || 0).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' });
    const row = (x, keep) => `<div class="dpr${keep ? ' keep' : ''}"><button class="dpo" type="button" data-o="${esc(x.id)}">${ic(look(x))}<span><b>${esc(x.n)}</b><small>${esc(where(x))} · ${esc(when(x))}</small></span></button>${keep ? '<em>Disimpan</em>' : `<button class="ib" type="button" data-t="${esc(x.id)}" aria-label="Buang ${esc(x.n)} ke sampah">${ic('trash')}</button>`}</div>`;
    const MAX = 60;
    const body = G.slice(0, MAX).map((g) => `<div class="dpg"><div class="dph"><span>${g.items.length} file sama · ${esc(fmt(g.size))}</span></div>${row(g.keep, true)}${g.extra.map((x) => row(x, false)).join('')}</div>`).join('')
      + (G.length > MAX ? `<p class="dpm">Dan ${G.length - MAX} grup lainnya. Bersihkan yang di atas dulu, lalu buka lagi.</p>` : '');
    ov.className = 'ov';
    ov.innerHTML = `<div class="sheet dupes" role="dialog" aria-label="File duplikat"><div class="grab"></div><h3>File duplikat</h3>
      <p class="dpn">${extra.length} salinan memakai ${esc(fmt(waste))}. Dicocokkan dari nama dan ukuran yang sama. File yang ditandai "Disimpan" tidak disentuh.</p>
      <button class="btn p dpall" type="button">${ic('trash')}Buang semua salinan ke sampah</button>
      <div class="dpl">${body}</div></div>`;
    showOv();
    ov.querySelectorAll('[data-o]').forEach((b) => (b.onclick = () => { const it = items.get(b.dataset.o); if (it) { close(); openItem(it); } }));
    ov.querySelectorAll('[data-t]').forEach((b) => (b.onclick = async () => {
      const it = items.get(b.dataset.t);
      if (!it) return;
      b.disabled = true;
      try {
        await tg.editMeta(it, trashPatch());
        render();
        toast(`"${it.n}" dipindahkan ke sampah`, 'Urungkan', () => act(() => tg.editMeta(it, untrashPatch())));
        if (b.isConnected) dupesDlg(); // dialog sudah ditutup: jangan muncul lagi menutupi layar lain
      } catch (e) { b.disabled = false; toast('Gagal: ' + tg.errText(e)); }
    }));
    ov.querySelector('.dpall').onclick = () => confirmD('Buang semua salinan?', `${extra.length} file (${fmt(waste)}) dipindahkan ke sampah. Satu file dari tiap grup tetap disimpan. Masih bisa dipulihkan dari Sampah selama 30 hari.`, 'Buang', async () => {
      const now = Date.now();
      const { okL, fail } = await bulk(extra, (it) => tg.editMeta(it, trashPatch(now)));
      toast(`${okL.length} salinan dipindahkan ke sampah${failNote(fail)}`, 'Urungkan', async () => {
        const r2 = await bulk(okL, (it) => tg.editMeta(it, untrashPatch()), { keep: true });
        toast(`${r2.okL.length} item dikembalikan${failNote(r2.fail)}`);
      });
    });
  }
  /** Pilih folder tujuan lalu salin ke sana (seperti "Salin ke" di OneDrive/Dropbox). Folder ikut disalin beserta isinya. */
  function copyToDlg(list) {
    list = list.filter((x) => !x.t && (x.k === 'folder' || !x.broken));
    if (!list.length) return;
    // Folder tidak boleh disalin ke dalam dirinya sendiri atau subfoldernya
    const exclude = new Set();
    for (const x of list) if (x.k === 'folder') { exclude.add(x.id); desc(x.id).forEach((d) => d.k === 'folder' && exclude.add(d.id)); }
    folderPicker({
      title: list.length > 1 ? `Salin ${list.length} item ke` : `Salin "${list[0].n}" ke`,
      exclude, initial: pid(list[0]), ok: 'Salin',
      onOk: (dest) => copyItems(list, dest),
    });
  }
  /** Salin isi folder secara berurutan: folder dibuat ulang, file disalin tanpa unggah ulang. Mengembalikan jumlah file. */
  async function copyTree(folder, dest, used) {
    const nf = await tg.createFolder(uniqueName(used, folder.n, true), dest);
    items.set(nf.id, nf);
    treeC = null;
    let n = 0;
    const kids = [...items.values()].filter((x) => pid(x) === folder.id && !x.t && !x.vh);
    const inner = new Set();
    for (const ch of kids) {
      if (ch.k === 'folder') n += await copyTree(ch, nf.id, inner);
      else if (!ch.broken) {
        const r = await tg.copyFile(ch.id, uniqueName(inner, ch.n), nf.id);
        items.set(r.id, r);
        n++;
      }
    }
    treeC = null;
    return n;
  }
  /**
   * Salin file (tanpa unggah ulang: Telegram memakai dokumen yang sama). Tanpa tujuan: di folder yang sama dengan
   * nama "Salinan ...". Dengan tujuan lain: nama tetap kalau belum dipakai di sana, folder ikut disalin isinya.
   */
  async function copyItems(list, to = null) {
    if (to != null) {
      list = list.filter((x) => !x.t && (x.k === 'folder' || !x.broken));
      const used = namesIn(to);
      let ok = 0, files = 0, fail = null;
      toast(list.length > 1 ? `Menyalin ${list.length} item…` : `Menyalin "${list[0]?.n}"…`);
      for (const it of list) {
        try {
          if (it.k === 'folder') files += await copyTree(it, to, used);
          else {
            const same = pid(it) === to;
            const r = await tg.copyFile(it.id, same ? copyName(used, it.n) : uniqueName(used, it.n), to);
            if (same) used.add(r.n.toLowerCase());
            items.set(r.id, r);
            treeC = null;
            files++;
          }
          ok++;
        } catch (e) { console.error(e); fail = e; }
      }
      treeC = null;
      render();
      const where = to === 'root' ? 'Drive Saya' : items.get(to)?.n || 'folder';
      if (fail) toast(`${ok} disalin, ${list.length - ok} gagal: ${tg.errText(fail)}`);
      else toast(`${list.length > 1 || files > 1 ? `${ok} item` : `"${list[0].n}"`} disalin ke ${where}`, 'Buka', () => {
        const f = items.get(to);
        if (f) return openItem(f);
        Object.assign(st, { tab: 'home', folder: 'root', q: '' });
        $('#q').value = ''; $('#qx').hidden = true;
        render(); scrollTo(0, 0);
      });
      return;
    }
    list = list.filter((x) => x.k === 'file' && !x.broken && !x.t);
    if (!list.length) return toast('Hanya file yang bisa disalin');
    toast(list.length > 1 ? `Menyalin ${list.length} file…` : `Menyalin "${list[0].n}"…`);
    let ok = 0, fail = null;
    for (const it of list) {
      try {
        const dest = pid(it);
        const r = await tg.copyFile(it.id, copyName(namesIn(dest), it.n), dest);
        items.set(r.id, r);
        treeC = null; // salinan berikutnya harus melihat nama yang baru dipakai
        ok++;
      } catch (e) { console.error(e); fail = e; }
    }
    treeC = null;
    render();
    if (fail) toast(`${ok} disalin, ${list.length - ok} gagal: ${tg.errText(fail)}`);
    else toast(ok > 1 ? `${ok} salinan dibuat` : 'Salinan dibuat');
  }
  function details(it) {
    const loc = it.p && it.p !== 'root' ? path(it.p).map((x) => x.n).join(' / ') : '';
    const when = (t) => (t ? new Date(t).toLocaleString('id-ID', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '-');
    const rowsD = [
      ['Jenis', typeName(it)],
      ...(it.k === 'folder'
        // Isi subfolder yang sudah dibuang ke sampah tidak ikut dihitung (kecuali folder ini sendiri sedang di sampah)
        ? (() => { const f = folderStats(desc(it.id).filter((x) => !x.vh && (it.t || !alive(it) || alive(x)))); return [['Isi', [f.folders && `${f.folders} folder`, `${f.files} file`].filter(Boolean).join(', ')], ['Ukuran', fmt(f.bytes)]]; })()
        : [['Ukuran', fmt(it.s)]]),
      ...(it.k === 'file' && it.count > 1 ? [['Disimpan', `${it.count} bagian di Telegram`]] : []),
      ...(it.k === 'file' && versionsOf(items, it).length ? [['Versi lama', `${versionsOf(items, it).length} versi`]] : []),
      ['Lokasi', 'Drive Saya' + (loc ? ' / ' + loc : '')],
      ...(it.k === 'file' && !it.t && offlineSupported && isOffline(it.id) ? [['Offline', 'Tersimpan di perangkat ini']] : []),
      ['Dibuat', when(it.c)],
      ['Diubah', when(it.e)],
    ];
    // Pratinjau besar di atas (foto/video yang punya thumbnail), seperti panel Detail Google Drive
    const big = it.k === 'file' && it.hasThumb && !it.broken ? `<div class="dprev" data-k="${kind(it)}"><span class="dsp"></span></div>` : '';
    const goLoc = !it.t && st.tab !== 'trash';
    const dd = (a, b) => (a === 'Lokasi' && goLoc ? `<dd><button class="dloc" type="button">${esc(b)}${ic('chevr')}</button></dd>` : `<dd>${esc(b)}</dd>`);
    // Desktop lebar: panel di sisi kanan seperti panel Detail Google Drive; HP tetap lembar dari bawah
    // Deskripsi bisa ditulis langsung di panel Detail (seperti Google Drive / OneDrive)
    const canDesc = !it.t && !it.vh;
    const dbox = canDesc || it.ds ? `<div class="ddesc"><div class="ddh">Deskripsi</div><div class="ddv"></div></div>` : '';
    sheet(it.n, [], `<button class="detx" type="button" aria-label="Tutup detail">${ic('close')}</button>${big}<dl class="info">${rowsD.map(([a, b]) => `<dt>${esc(a)}</dt>${dd(a, b)}`).join('')}</dl>${dbox}`, { head: sheetHead(it), cls: 'det' });
    ov.querySelector('.detx').onclick = close;
    if (dbox) descBox(it, ov.querySelector('.ddv'), canDesc);
    if (big) {
      const box = ov.querySelector('.dprev'); // diambil sekarang: Detail file lain bisa sudah terbuka saat thumbnail selesai
      tg.thumbUrl(it).then((u) => {
        if (!box.isConnected) return;
        if (!u) { box.remove(); return; }
        const img = new Image(); img.alt = ''; img.src = u;
        box.replaceChildren(img);
        if (kind(it) === 'video') box.insertAdjacentHTML('beforeend', `<span class="play">${ic('play')}</span>`);
      }).catch(() => box.remove());
      box.onclick = () => { close(); openItem(it); };
    }
    const lb = ov.querySelector('.dloc');
    // Lokasi bisa diketuk: buka folder tempat item ini (seperti "Tampilkan lokasi file" di Drive)
    if (lb) lb.onclick = () => {
      close();
      const p = pid(it);
      sel.clear();
      scrollMem.clear();
      // Saringan jenis/tanggal dilepas: kalau tidak, file yang dicari bisa tersaring dan tidak tampil
      Object.assign(st, { tab: 'home', folder: p, q: '', type: '', when: '' });
      $('#q').value = ''; $('#qx').hidden = true;
      render(); scrollTo(0, 0);
      win?.ensure(it.id);
      requestAnimationFrame(() => { const el = $('#out').querySelector(`[data-id="${CSS.escape(it.id)}"]`); if (el) { el.scrollIntoView({ block: 'center' }); el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 1600); } });
    };
  }
  /** Kotak deskripsi di panel Detail: teks biasa, atau formulir kecil saat diubah. */
  function descBox(it, box, can) {
    const show = () => {
      box.innerHTML = it.ds
        ? `<p class="ddt"></p>${can ? `<button class="dde" type="button">${ic('edit')}Ubah deskripsi</button>` : ''}`
        : `<button class="dde add" type="button">${ic('edit')}Tambahkan deskripsi</button>`;
      if (it.ds) box.querySelector('.ddt').textContent = it.ds;
      const b = box.querySelector('.dde');
      if (b) b.onclick = edit;
    };
    const edit = () => {
      box.innerHTML = `<textarea class="ddi" maxlength="300" rows="3" placeholder="Tulis catatan singkat tentang ${esc(it.k === 'folder' ? 'folder' : 'file')} ini" aria-label="Deskripsi"></textarea>
        <div class="ddf"><small class="ddn"></small><span><button class="btn" type="button" data-x>Batal</button><button class="btn p" type="button" data-s>Simpan</button></span></div>`;
      const ta = box.querySelector('textarea'), n = box.querySelector('.ddn'), sv = box.querySelector('[data-s]');
      ta.value = it.ds || '';
      const cnt = () => { n.textContent = `${ta.value.length}/300`; };
      ta.oninput = cnt; cnt();
      ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length);
      box.querySelector('[data-x]').onclick = show;
      ta.onkeydown = (e) => {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); show(); }
        else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); sv.click(); }
      };
      sv.onclick = async () => {
        const v = ta.value.trim();
        if (v === (it.ds || '')) return show();
        sv.disabled = true; sv.textContent = 'Menyimpan…';
        try {
          await tg.editMeta(it, { ds: v });
          if (!box.isConnected) return;
          toast(v ? 'Deskripsi disimpan' : 'Deskripsi dihapus');
          show();
        } catch (e) {
          toast('Gagal menyimpan deskripsi: ' + tg.errText(e));
          if (box.isConnected) { sv.disabled = false; sv.textContent = 'Simpan'; }
        }
      };
    };
    show();
  }
  // ---------- versi file ----------
  function versionsDlg(it) {
    const L = versionsOf(items, it);
    if (!L.length) return toast('Tidak ada versi lama');
    const when = (x) => new Date(x.c || x.e || 0).toLocaleString('id-ID', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
    sheet(`Versi "${it.n}"`, L.map((v, i) => ({ i: 'clock', t: `${i === 0 ? 'Versi sebelumnya' : `Versi ${L.length - i}`} · ${when(v)} · ${fmt(v.s)}`, f: () => versionMenu(it, v) })),
      `<p class="vnote">Sekarang: diunggah ${esc(when(it))} · ${esc(fmt(it.s))}. Versi lama tidak tampil di daftar, tapi tetap tersimpan sampai kamu menghapusnya.</p>`);
  }
  function versionMenu(it, v) {
    sheet(`Versi ${new Date(v.c || 0).toLocaleString('id-ID')}`, [
      ...(v.broken ? [] : [{ i: 'open', t: 'Buka', f: () => { pvList = [v]; preview(v); } }]),
      ...(v.broken ? [] : [{ i: 'restore', t: 'Pulihkan versi ini', f: () => restoreVersion(it, v) }]),
      ...(v.broken ? [] : [{ i: 'dl', t: 'Unduh ke perangkat', f: () => download(v) }]),
      { i: 'trash', t: 'Hapus versi ini', bad: 1, f: () => confirmD('Hapus versi ini?', `Versi lama "${v.n}" (${fmt(v.s)}) akan dihapus selamanya dari Telegram. File yang sekarang tidak berubah.`, 'Hapus', () => purge([v])) },
    ]);
  }
  /** Versi lama menjadi file yang tampil; file yang sekarang disimpan sebagai versi lama. */
  function restoreVersion(it, v) {
    act(async () => {
      const r = restorePatches(it, v);
      await tg.editMeta(v, r.ver);
      try { await tg.editMeta(it, r.cur); } catch (e) { await tg.editMeta(v, { vh: 1 }).catch(() => {}); throw e; }
      toast('Versi lama dipulihkan. Versi yang tadi disimpan sebagai versi lama.');
    });
  }
  /** Sesudah upload: file baru menggantikan file bernama sama, file lama jadi versi lama. */
  async function makeVersion(oldId, nu) {
    const cur = currentOf(items, items.get(oldId));
    if (!cur || cur.id === nu.id || cur.t || cur.k !== 'file') return false;
    const r = replacePatches(cur, nu);
    await tg.editMeta(nu, r.nu);
    await tg.editMeta(cur, r.cur);
    treeC = null;
    return true;
  }
  /** Ada file bernama sama di folder tujuan: tanya simpan sebagai versi baru atau simpan keduanya. */
  function askReplace(n, cb) {
    ov.className = 'ov c';
    ov.innerHTML = `<div class="dlg"><h3>${n > 1 ? `${n} file sudah ada` : 'File sudah ada'}</h3><p>${n > 1 ? 'Beberapa file' : 'File'} dengan nama yang sama sudah ada di folder ini. Simpan sebagai versi baru? File lama tetap disimpan sebagai versi lama dan bisa dipulihkan kapan saja.</p><div class="row col"><button class="btn p" id="dv1">Simpan sebagai versi baru</button><button class="btn" id="dv2">Simpan keduanya</button><button class="btn" id="dc">Batal</button></div></div>`;
    showOv();
    // Ditutup lewat Esc, tombol kembali, atau ketuk di luar = Batal (file dari menu Bagikan tetap dibersihkan)
    ov._onClose = () => cb(null);
    const pick = (v) => () => { ov._onClose = null; close(); cb(v); };
    $('#dv1').onclick = pick('ver');
    $('#dv2').onclick = pick('both');
    $('#dc').onclick = pick(null);
  }
  function trash(it) {
    act(async () => {
      await tg.editMeta(it, trashPatch());
      toast(`"${it.n}" dipindahkan ke sampah`, 'Urungkan', () => act(() => tg.editMeta(it, untrashPatch())));
    });
  }
  function restorePatch(it) {
    const p = par(it);
    const patch = untrashPatch();
    if (it.p && it.p !== 'root' && (!p || !alive(p))) patch.p = 'root';
    return patch;
  }
  function restore(it) {
    act(async () => { await tg.editMeta(it, restorePatch(it)); toast(`"${it.n}" dipulihkan`); });
  }
  /** Item beserta seluruh isi foldernya (tanpa dobel). */
  function withDesc(list) { return purgeSet(items, list, desc); }
  let purging = false;
  async function purge(list) {
    // Hapus ribuan item bisa lama: ketukan kedua selama berjalan dulu mengirim hapus ulang lalu "Gagal menghapus"
    if (purging) return toast('Masih menghapus, tunggu sebentar');
    const all = withDesc(list);
    purging = true;
    if (all.length > 20) toast(`Menghapus ${all.length} item…`);
    try {
      await act(async () => {
        await tg.deleteItems(all);
        all.forEach((it) => items.delete(it.id));
        dropIndex(all.map((it) => it.id));
        forgetOffline(all.map((it) => it.id));
        // Link yang pernah dibagikan untuk file ini ikut mati. Kalau gagal, hapusnya tetap berhasil (bukan "Gagal menghapus")
        let links = 0;
        try { links = await stopSharesOf(all.map((it) => it.id)); } catch (e) { console.error(e); }
        toast(`${all.length} item dihapus permanen${links ? `, ${links} link bagikan ikut dihentikan` : ''}`);
      }, 'Gagal menghapus');
    } finally { purging = false; }
  }
  function emptyTrash() {
    const L = [...items.values()].filter((it) => it.t && !par(it)?.t);
    confirmD('Kosongkan sampah?', `${L.length} item akan dihapus selamanya dari Telegram.`, 'Kosongkan', () => purge(L));
  }
  /**
   * Pilih folder tujuan (Pindahkan, Salin ke, Simpan ke, folder cadangan). Dijelajah satu tingkat per layar seperti
   * Google Drive: ketuk folder untuk masuk, jalur & tombol naik di atas, tombol "… ke sini" untuk folder yang dibuka.
   * Dulu seluruh pohon folder terbuka sekaligus, jadi daftarnya kepanjangan dan susah dipilih.
   * Ada juga cari folder, folder yang terakhir dipakai, dan buat folder baru langsung di sini.
   */
  const RECENT_DEST = 'awk_dest_recent';
  function folderPicker({ title, exclude = new Set(), initial = 'root', ok, extra = '', onOk, onCancel }) {
    const okText = ok === 'Pilih' ? 'Pilih folder ini' : /sini$/.test(ok) ? ok : `${ok} ke sini`;
    const usable = (x) => x && x.k === 'folder' && alive(x) && !exclude.has(x.id);
    const kids = (id) => [...items.values()].filter((x) => usable(x) && pid(x) === id).sort((a, b) => cmpName(a.n, b.n));
    const name = (id) => (id === 'root' ? 'Drive Saya' : items.get(id)?.n || 'Folder');
    const chain = (id) => { const out = []; const seen = new Set(); for (let c = id; c && c !== 'root' && !seen.has(c); c = pid(items.get(c))) { seen.add(c); if (!items.get(c)) break; out.unshift(c); } return out; };
    // Mulai di folder awal (atau folder terdekat di atasnya yang boleh dipilih)
    let cur = 'root';
    for (const id of chain(initial)) { if (!usable(items.get(id))) break; cur = id; }
    let q = '';
    let making = false;
    const recent = () => (LS.get(RECENT_DEST) || []).filter((id) => usable(items.get(id))).slice(0, 5);
    let parents = new Set(); // folder yang punya subfolder (dihitung sekali per tampilan, bukan per baris)
    const row = (x, sub = '') => {
      const hasKids = parents.has(x.id);
      return `<button class="fprow" data-f="${esc(x.id)}" style="${folderHex(x.fc) ? `--fc:${folderHex(x.fc)}` : ''}">${ic('folder')}<span class="fpn"><b>${esc(x.n)}</b>${sub ? `<small>${esc(sub)}</small>` : ''}</span>${hasKids || sub ? ic('chevr', 'fpgo') : ''}</button>`;
    };
    // Isi yang berubah saat mengetik di kotak cari (jalur & daftar), dipisah supaya kotak cari tidak ikut digambar ulang
    function parts() {
      parents = new Set();
      for (const x of items.values()) if (usable(x)) parents.add(pid(x));
      const path = chain(cur);
      const crumb = [['root', 'Drive Saya'], ...path.map((id) => [id, name(id)])]
        .map(([id, n], i, a) => (i === a.length - 1 ? `<b aria-current="location">${esc(n)}</b>` : `<button data-c="${esc(id)}">${esc(n)}</button><span aria-hidden="true">${ic('chevr')}</span>`)).join('');
      let body;
      if (q) {
        const fq = fold(q), ws = words(q);
        const hits = [...items.values()].filter((x) => usable(x) && (fold(x.n).includes(fq) || (ws.length > 1 && hasAll(fold(x.n), ws)))).sort((a, b) => cmpName(a.n, b.n)).slice(0, 60);
        body = hits.length ? hits.map((x) => row(x, ['Drive Saya', ...chain(pid(x)).map(name)].join(' › '))).join('') : '<p class="fpe">Tidak ada folder dengan nama itu.</p>';
      } else {
        const list = kids(cur);
        const rc = cur === 'root' ? recent() : [];
        body = (rc.length ? `<div class="fpsec">Terakhir dipakai</div>${rc.map((id) => row(items.get(id), ['Drive Saya', ...chain(pid(items.get(id))).map(name)].join(' › '))).join('')}<div class="fpsec">Semua folder</div>` : '')
          + (list.length ? list.map((x) => row(x)).join('') : `<p class="fpe">${cur === 'root' ? 'Belum ada folder.' : 'Folder ini tidak punya subfolder.'}</p>`);
      }
      return { path, crumb, body };
    }
    const go = (id) => { cur = id; q = ''; making = false; paint(); ov.querySelector('#fpl')?.scrollTo(0, 0); };
    const wire = () => {
      ov.querySelectorAll('.fprow').forEach((b) => (b.onclick = () => go(b.dataset.f)));
      ov.querySelectorAll('[data-c]').forEach((b) => (b.onclick = () => go(b.dataset.c)));
    };
    function paint() {
      const { path, crumb, body } = parts();
      ov.className = 'ov c';
      ov.innerHTML = `<div class="dlg fpk" role="dialog" aria-modal="true" aria-label="${esc(title)}"><h3>${esc(title)}</h3>${extra}
        <div class="fph"><button class="ib" id="fpup" aria-label="Ke folder di atasnya" ${cur === 'root' || q ? 'aria-disabled="true"' : ''}>${ic('back')}</button><nav class="fpc" aria-label="Lokasi">${q ? '<b>Hasil cari</b>' : crumb}</nav></div>
        <input class="fps" id="fps" type="search" placeholder="Cari folder" aria-label="Cari folder" value="${esc(q)}" autocomplete="off">
        <div class="tree fpl" id="fpl">${body}</div>
        ${making ? `<form class="fpnew" id="fpnf"><input id="fpni" value="${esc(uniqueName(namesIn(cur), 'Folder tanpa judul', true))}" aria-label="Nama folder baru" maxlength="200" required><button class="btn" type="button" id="fpnc">Batal</button><button class="btn p">Buat</button></form>` : ''}
        <div class="row fpb"><button class="btn" id="fpn" ${making || q ? 'hidden' : ''}>${ic('plus')}Folder baru</button><span class="fsp"></span><button class="btn" id="dc">Batal</button><button class="btn p" id="dk" ${q ? 'disabled' : ''}>${esc(okText)}</button></div></div>`;
      showOv();
      ov._onClose = onCancel || null;
      wire();
      // aria-disabled, bukan disabled: kalau tombol ini tidak bisa difokus, kolom cari jadi yang pertama difokus
      // dan papan ketik HP muncul tiap pindah folder
      $('#fpup').onclick = () => { if (cur !== 'root' && !q) go(path.length > 1 ? path[path.length - 2] : 'root'); };
      const si = $('#fps');
      // Hanya jalur, daftar, dan tombol yang diperbarui: dulu seluruh dialog (termasuk kotak ini) digambar ulang tiap
      // huruf, papan ketik HP berkedip, saran kata GBoard putus, dan spasi di depan terhapus
      si.oninput = () => {
        q = si.value.trim() ? si.value : '';
        const { crumb, body } = parts();
        ov.querySelector('#fpl').innerHTML = body;
        ov.querySelector('.fpc').innerHTML = q ? '<b>Hasil cari</b>' : crumb;
        if (cur === 'root' || q) $('#fpup').setAttribute('aria-disabled', 'true'); else $('#fpup').removeAttribute('aria-disabled');
        const nb2 = $('#fpn');
        if (nb2) nb2.hidden = making || !!q;
        $('#dk').disabled = !!q;
        wire();
      };
      $('#dc').onclick = () => close();
      $('#dk').onclick = () => {
        if (q) return;
        if (cur !== 'root') LS.set(RECENT_DEST, [cur, ...(LS.get(RECENT_DEST) || []).filter((x) => x !== cur)].slice(0, 8));
        ov._onClose = null;
        close();
        onOk(cur);
      };
      const nb = $('#fpn');
      if (nb) nb.onclick = () => { making = true; paint(); const i = $('#fpni'); i?.focus(); i?.select(); };
      const nf = $('#fpnf');
      if (nf) {
        $('#fpnc').onclick = () => { making = false; paint(); };
        nf.onsubmit = async (e) => {
          e.preventDefault();
          const v = $('#fpni').value.trim();
          if (!v) return;
          const n = uniqueName(namesIn(cur), v, true);
          nf.querySelectorAll('button,input').forEach((x) => (x.disabled = true));
          try {
            const f = await tg.createFolder(n, cur);
            items.set(f.id, f);
            treeC = null;
            if (n !== v) toast(`Sudah ada "${v}", folder dibuat sebagai "${n}"`);
            renderSoon();
            // Dialog sudah ditutup selagi folder dibuat: jangan dibuka lagi (file dari menu Bagikan sudah dilepas)
            if (ov.hidden || !ov.querySelector('.fpk')) return;
            go(f.id);
          } catch (err) {
            toast(`Gagal membuat folder: ${tg.errText(err)}`);
            nf.querySelectorAll('button,input').forEach((x) => (x.disabled = false));
          }
        };
      }
    }
    paint();
  }
  function moveDlg(it) {
    const exclude = new Set([it.id, ...(it.k === 'folder' ? desc(it.id).map((x) => x.id) : [])]);
    folderPicker({
      title: `Pindahkan "${it.n}"`, exclude, initial: it.p || 'root', ok: 'Pindahkan',
      onOk: (sel) => moveItems([it], sel),
    });
  }
  /**
   * Pindahkan item ke `dest` lalu tawarkan Urungkan (seperti Google Drive): item kembali ke folder asal
   * dengan nama lamanya, kecuali folder asal sudah dihapus atau namanya sudah dipakai.
   */
  async function moveItems(list, dest) {
    // Folder tidak boleh dipindah ke dirinya sendiri atau ke salah satu subfoldernya (pohon jadi melingkar)
    const inside = (it) => dest === it.id || (it.k === 'folder' && desc(it.id).some((d) => d.id === dest));
    const loop = list.filter((it) => items.has(it.id) && inside(it));
    const todo = list.filter((it) => items.has(it.id) && pid(it) !== dest && !inside(it));
    if (loop.length) toast(loop.length === 1 ? `"${loop[0].n}" tidak bisa dipindah ke dalam foldernya sendiri` : `${loop.length} folder tidak bisa dipindah ke dalam dirinya sendiri`);
    if (!todo.length) return;
    const used = namesIn(dest);
    const back = new Map(todo.map((it) => [it.id, { p: pid(it), n: it.n }]));
    let ren = 0;
    const { okL, fail } = await bulk(todo, (it) => {
      const patch = movePatch(it, dest, used);
      if (patch.n) ren++;
      return tg.editMeta(it, patch).then(() => moveVersions(it, dest));
    });
    if (!okL.length) return toast(`Gagal memindahkan${failNote(fail)}`);
    const where = dest === 'root' ? 'Drive Saya' : items.get(dest)?.n || 'folder';
    const one = okL.length === 1 && todo.length === 1;
    const text = one
      ? `${ren ? `Dipindahkan ke "${where}" sebagai "${okL[0].n}"` : `"${okL[0].n}" dipindahkan ke "${where}"`}`
      : `${okL.length} item dipindahkan ke "${where}"${failNote(fail)}${ren ? `, ${ren} diberi nama baru karena namanya sudah ada` : ''}`;
    toast(text, 'Urungkan', async () => {
      const r = await bulk(okL.filter((it) => items.has(it.id)), (it) => {
        const b = back.get(it.id);
        // Folder asal (atau folder di atasnya) sudah dibuang ke sampah: kembalikan ke Drive Saya, bukan ke folder tak terlihat
        const to = b.p === 'root' || (items.has(b.p) && alive(items.get(b.p))) ? b.p : 'root';
        const n = uniqueName(namesIn(to, it.id), b.n, it.k === 'folder');
        return tg.editMeta(it, n === it.n ? { p: to } : { p: to, n }).then(() => moveVersions(it, to));
      }, { keep: true });
      toast(`${r.okL.length} item dikembalikan${failNote(r.fail)}`);
    });
  }
  function shareDlg(files) {
    const total = files.reduce((a, f) => a + (f.size > 0 ? f.size : 0), 0);
    const names = files.slice(0, 4).map((f) => `<li>${esc(f.name)} <small style="color:var(--mut)">${esc(f.size > 0 ? fmt(f.size) : '?')}</small></li>`).join('') + (files.length > 4 ? `<li>dan ${files.length - 4} file lainnya</li>` : '');
    folderPicker({
      title: files.length > 1 ? `Simpan ${files.length} file (${fmt(total)})` : 'Simpan ke Awanku Drive',
      extra: `<ul style="margin:0 0 12px;padding-left:18px;font-size:14px;overflow-wrap:anywhere">${names}</ul><p style="margin:0 0 6px">Pilih folder tujuan:</p>`,
      initial: st.tab === 'home' ? st.folder : 'root', ok: 'Simpan',
      onOk: (sel) => uploadFiles(files, sel),
      onCancel: () => clearShared(files),
    });
  }
  /** Pindai kertas dengan kamera menjadi PDF di folder yang sedang dibuka. */
  function scanDoc() {
    const dest = st.tab === 'home' && !st.q ? st.folder : 'root';
    openScan({ ov, showOv, close, toast, skipLock: skipLockOnce, onSave: (file) => { uploadFiles([file], dest); toast(`Menyimpan "${file.name}"…`); } });
  }
  /** Catatan teks baru di folder yang sedang dibuka (disimpan sebagai .txt). */
  function newNote() {
    const dest = st.tab === 'home' && !st.q ? st.folder : 'root';
    openNote({ ov, showOv, close, title: 'Catatan baru', name: '', onSave: (n, text) => {
      enqueueUp([new File([text], n, { type: 'text/plain' })], dest, null);
    } });
  }
  /** Ubah file teks; disimpan sebagai versi baru (isi lama tetap ada di Versi lama). */
  function editText(it, text) {
    openNote({ ov, showOv, close, title: `Ubah "${it.n}"`, text, onSave: (_, v) => {
      if (v === text) return toast('Tidak ada perubahan');
      const now = items.get(it.id);
      if (!now || now.t) return toast('File ini sudah dipindah ke sampah');
      enqueueUp([new File([v], now.n, { type: now.m || 'text/plain' })], pid(now), new Map([[now.n.toLowerCase(), now]]));
    } });
  }

  function newFolder() {
    const parent = st.tab === 'home' ? st.folder : 'root';
    ask('Folder baru', uniqueName(namesIn(parent), 'Folder tanpa judul', true), 'Buat', (v) => {
      const n = uniqueName(namesIn(parent), v, true);
      act(async () => {
        const f = await tg.createFolder(n, parent);
        items.set(f.id, f);
        if (n !== v) toast(`Sudah ada "${v}", folder dibuat sebagai "${n}"`);
      }, 'Gagal membuat folder');
    }, { dir: true });
  }

  // ---------- transfers (upload & unduh) ----------
  const jobs = [];
  let netWait = false;
  const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  // Tiap halaman punya catatan sendiri, supaya halaman yang masih bekerja di latar (aplikasi
  // ditutup saat upload jalan) dan halaman baru tidak saling menimpa. Lihat live.js.
  const me = newId();
  const JKEY = K.jobs + me;
  const active = (j) => j.st === 'go' || j.st === 'wait';
  const paused = (j) => j.st === 'pause';
  // Di HP panel transfer mulai sebagai bar kecil di bawah layar; daftarnya baru terbuka kalau diketuk
  const phone = () => window.innerWidth < 900;
  let upMin = phone();
  let upHide = 0;
  /** Transfer baru dimulai: di komputer daftarnya dibuka, di HP tetap bar kecil (kecuali daftarnya memang sedang dibuka). */
  const newTransfer = () => { if ($('#up').hidden || upMin) upMin = phone(); };
  let gal = null; // cadangan galeri (gallery.js), diisi setelah semua fungsi siap
  // Fitur tambahan yang tampil di Pengaturan > Cadangan dan keamanan
  const extras = [];
  /** Tutup dialog; kalau Pengaturan terbuka di belakangnya, perbarui isinya. */
  const closeDlg = close; // Pengaturan diperbarui oleh close() sendiri (juga lewat Esc, tombol kembali, ketuk di luar)
  tg.on('netWait', (v) => { netWait = v; showSoon(); });
  onBgWarn(() => toast('Android tidak mengizinkan upload jalan di latar. Biarkan aplikasi terbuka sampai selesai, atau izinkan Awanku Drive berjalan di latar di pengaturan baterai HP.'));

  // Catatan upload yang belum selesai disimpan, supaya bisa dilanjutkan setelah app ditutup.
  function saveRecs() {
    const recs = jobs.filter((j) => j.type === 'up' && j.st !== 'ok' && j.st !== 'cancel')
      .filter((j) => !j.remote)
      .map(upRec);
    if (recs.length) LS.set(JKEY, recs);
    else LS.del(JKEY);
  }

  // File sumber upload yang belum selesai, per item di Drive. Dipakai "Lanjutkan" supaya file
  // yang sama dibuka lagi otomatis (izin baca permanen dari pemilih file Android).
  const SRC = 'awk_src';
  const srcOf = (itemId) => (itemId && (LS.get(SRC) || {})[itemId]) || null;
  function srcSet(itemId, v) {
    if (!itemId) return;
    const { map, dropped } = srcPut(LS.get(SRC), itemId, v);
    if (Object.keys(map).length) LS.set(SRC, map);
    else LS.del(SRC);
    const live = new Set(jobs.map((j) => j.uri).filter(Boolean));
    releaseUris(dropped.filter((u) => !live.has(u)));
  }
  /** Buka lagi file sumber upload ini tanpa memilih ulang. Berhasil: true. */
  async function reopenFor(j) {
    const uri = j.uri || srcOf(j.resume?.itemId)?.uri;
    if (!native || !uri) return false;
    const [f] = await reopenNative([uri]);
    if (!f) return false;
    if (f.size !== j.size || j.f || (j.st !== 'lost' && j.st !== 'bad')) { clearShared([f]); return false; }
    j.f = f;
    j.uri = uri;
    return true;
  }
  /** Lanjutkan upload: buka file yang sama kalau bisa, kalau tidak baru minta pilih file. */
  async function continueUp(j) {
    if (j.opening) return;
    // Masih berjalan/antre (file >1,95 GB yang bagian pertamanya sudah tampil sebagai "Upload belum selesai"):
    // jangan dijalankan kedua kalinya, nanti dua upload mengirim bagian yang sama dan yang pertama tidak bisa dijeda
    if (active(j) && !j.remote) { upMin = false; showJobs(); return toast(`"${j.name}" masih diunggah`); }
    j.opening = true;
    try {
      if (!j.f && await reopenFor(j)) toast(`Melanjutkan "${j.name}" dari bagian terakhir`);
    } finally {
      j.opening = false;
    }
    if (j.f) {
      j.st = 'wait';
      j.cancelled = false;
      saveRecs();
      showJobs();
      pumpUp();
      return;
    }
    if (native && (j.uri || srcOf(j.resume?.itemId))) toast(`File "${j.name}" sudah tidak bisa dibuka. Pilih file yang sama (${fmt(j.size)}), bagian yang sudah terkirim tidak diulang.`);
    askFile(j);
  }

  // ---- halaman lain (mis. halaman lama yang tetap mengunggah setelah aplikasi ditutup) ----
  const remotes = new Set();
  const gone = new Set(); // transfer halaman lain yang sudah disingkirkan dari daftar
  /** Ambil alih catatan upload halaman yang sudah berhenti: tampil sebagai "Terputus". */
  function adopt(id) {
    for (const r of LS.get(id ? K.jobs + id : LEGACY) || []) {
      if (!r?.jobId || jobs.some((j) => j.jobId === r.jobId && !j.remote)) continue;
      jobs.push(fromUpRec(r));
    }
    keysOf(id).forEach(LS.del);
    autoResume();
  }
  /**
   * Upload yang terhenti karena aplikasi dimatikan sistem: file pilihan dari tombol Upload
   * (Android) bisa dibuka lagi, jadi langsung dilanjutkan tanpa memilih ulang.
   */
  let resuming = false;
  async function autoResume() {
    if (resuming) return;
    resuming = true;
    const names = [];
    try {
      for (;;) {
        // Tiap upload dicoba sekali saja; yang filenya hilang tetap "Terputus" (pilih ulang manual)
        const todo = jobs.filter((j) => j.type === 'up' && j.st === 'lost' && !j.f && !j.remote && j.uri && !j.tried);
        if (!todo.length) break;
        todo.forEach((j) => { j.tried = true; });
        const { ok, drop } = matchReopened(todo, await reopenNative(todo.map((j) => j.uri)));
        if (drop.length) clearShared(drop);
        for (const [j, f] of ok) {
          j.f = f;
          j.st = 'wait';
          j.cancelled = false;
          names.push(j.name);
        }
      }
    } finally {
      resuming = false;
    }
    if (!names.length) return;
    toast(names.length === 1 ? `Melanjutkan upload "${names[0]}" yang tadi terhenti` : `Melanjutkan ${names.length} upload yang tadi terhenti`);
    saveRecs();
    showJobs();
    pumpUp();
  }
  async function scanOthers() {
    const ids = otherIds(LS.keys(), me);
    if (!ids.length) return;
    const kept = await bgKept(); // jumlah halaman latar di Android, -1 di browser
    for (const id of ids) {
      if (id && kept !== 0 && pageAlive(LS.get(K.hb + id), LS.get(K.live + id))) remotes.add(id);
      else adopt(id);
    }
    saveRecs();
    syncRemotes();
    showJobs();
  }
  let remoteT = 0;
  function syncRemotes() {
    let fin = 0;
    for (const id of [...remotes]) {
      const live = LS.get(K.live + id);
      fin += mergeRemote(jobs, id, live?.jobs, gone);
      if (!pageAlive(LS.get(K.hb + id), live)) {
        // Halaman itu sudah selesai (atau mati): yang berhasil tetap tampil, sisanya diambil alih
        remotes.delete(id);
        for (let i = jobs.length - 1; i >= 0; i--) {
          const j = jobs[i];
          if (j.remote !== id) continue;
          if (j.st === 'ok') delete j.remote;
          else jobs.splice(i, 1);
        }
        adopt(id);
        saveRecs();
        fin++;
      }
    }
    showSoon();
    if (fin) load();
    clearTimeout(remoteT);
    if (remotes.size) remoteT = setTimeout(syncRemotes, 1000);
  }
  // Detak + keadaan halaman ini, dibaca halaman lain; sekaligus terima permintaan batal.
  let beatAt = 0, beating = false;
  function beat() {
    beatAt = Date.now();
    if (jobs.some((j) => !j.remote && active(j))) {
      beating = true;
      LS.set(K.hb + me, beatAt);
      LS.set(K.live + me, { t: beatAt, jobs: snapshot(jobs) });
    } else if (beating) {
      beating = false;
      LS.set(K.live + me, { t: beatAt, done: true, jobs: snapshot(jobs) });
      LS.del(K.hb + me);
    }
    checkCmd();
  }
  function checkCmd() {
    const ids = LS.get(K.cmd + me);
    if (!Array.isArray(ids) || !ids.length) return;
    LS.del(K.cmd + me);
    for (const c of ids) {
      const cmd = parseCmd(c);
      const j = cmd && jobs.find((x) => !x.remote && x.jobId === cmd.id && (active(x) || paused(x)));
      if (!j) continue;
      if (cmd.a === 'pause') pauseJob(j);
      else if (cmd.a === 'resume') resumeJob(j);
      else cancelJob(j);
    }
  }
  window.addEventListener('storage', (e) => {
    if (e.key === K.cmd + me) checkCmd();
    else if (remotes.size && e.key?.startsWith(K.live)) syncRemotes();
  });
  setInterval(() => { if (beating || LS.get(K.cmd + me)) beat(); }, 15000);
  /** Kirim perintah (batal/jeda/lanjutkan) ke halaman lain yang memegang transfer ini. */
  function sendCmd(j, a) {
    const k = K.cmd + j.remote;
    const ids = LS.get(k);
    LS.set(k, [...(Array.isArray(ids) ? ids : []), cmdText(a, j.jobId)]);
  }
  function cancelJob(j) {
    if (j.remote) {
      sendCmd(j, 'cancel');
      j.msg = 'Membatalkan…';
      return;
    }
    if (j.type === 'dl') return j.ac?.abort();
    j.cancelled = true;
    // Sudah 100% ("Menyelesaikan di Telegram…"): pesan terakhir mungkin sudah sampai di Telegram walau dibatalkan
    if (j.st === 'go' && j.p >= 0.999) j.lateCancel = true;
    if (j.st === 'go') return tg.cancelUpload(j.jobId);
    // Belum/tidak sedang dikirim (antre, dijeda, terputus, gagal): langsung selesai dibatalkan
    endCancel(j);
    saveRecs();
    showJobs();
    pumpUp();
  }
  /** Tutup upload yang dibatalkan (dipakai juga saat pengiriman yang sedang jalan berhenti karena batal). */
  function endCancel(j) {
    j.st = 'cancel';
    j.msg = j.lateCancel ? 'Dibatalkan, tapi file mungkin sudah tersimpan. Cek foldernya' : 'Dibatalkan';
    j.pausing = false;
    if (j.resume?.piecesDone) load();
    // Dibatalkan di detik terakhir: muat ulang sebentar lagi supaya file yang ternyata sudah tersimpan langsung terlihat
    // (dulu baru muncul di sinkron berikutnya dan terkesan pembatalan tidak berhasil)
    else if (j.lateCancel) setTimeout(() => load(), 5000);
    if (j.srcFor && !j.resume?.piecesDone) srcSet(j.srcFor, null);
    j.resume = null;
    if (j.f?.shared) clearShared([j.f]);
    j.f = null;
    if (j.bk) gal?.ended(j);
  }
  /**
   * Jeda upload: yang antre langsung ditahan; yang sedang dikirim dihentikan tapi posisinya disimpan,
   * jadi saat dilanjutkan bagian yang sudah terkirim tidak diulang.
   */
  function pauseJob(j) {
    if (j.type !== 'up') return;
    if (j.remote) {
      if (!active(j)) return;
      sendCmd(j, 'pause');
      j.msg = 'Menjeda…';
      return showSoon();
    }
    if (j.st === 'wait') {
      j.st = 'pause';
      j.msg = '';
      saveRecs();
      showJobs();
      if (j.bk) gal?.ended(j);
    } else if (j.st === 'go' && !j.pausing) {
      j.pausing = true;
      tg.cancelUpload(j.jobId);
      showJobs();
    }
  }
  function resumeJob(j) {
    if (j.type !== 'up') return;
    if (j.remote) {
      if (!paused(j)) return;
      sendCmd(j, 'resume');
      j.msg = 'Melanjutkan…';
      return showSoon();
    }
    if (!paused(j)) return;
    j.pausing = false;
    j.cancelled = false;
    // Id baru: permintaan jeda lama yang telat sampai ke pengunggah tidak ikut menghentikan kiriman berikutnya
    j.jobId = newId();
    if (j.f) {
      j.st = 'wait';
      j.msg = '';
      saveRecs();
      showJobs();
      pumpUp();
      return;
    }
    // Dijeda sebelum aplikasi ditutup: file sumbernya harus dibuka lagi dulu
    j.st = 'lost';
    j.tried = false;
    continueUp(j);
  }
  function pauseAll() {
    const list = jobs.filter((j) => j.type === 'up' && active(j));
    // Yang antre dulu, supaya tidak ada yang langsung mulai saat yang berjalan berhenti
    list.filter((j) => j.st === 'wait').forEach(pauseJob);
    list.filter((j) => j.st === 'go').forEach(pauseJob);
    if (list.length) toast(list.length === 1 ? 'Upload dijeda' : `${list.length} upload dijeda`);
  }
  function resumeAll() {
    const list = jobs.filter((j) => j.type === 'up' && paused(j));
    let reopen = false;
    for (const j of list) {
      if (j.remote) { resumeJob(j); continue; }
      j.pausing = false;
      j.cancelled = false;
      j.jobId = newId();
      if (j.f) { j.st = 'wait'; j.msg = ''; }
      else { j.st = 'lost'; j.tried = false; reopen = true; }
    }
    saveRecs();
    showJobs();
    pumpUp();
    // Yang filenya perlu dibuka lagi: semua sekaligus, sama seperti setelah aplikasi dibuka kembali
    if (reopen) autoResume();
  }
  /** Semua transfer yang belum selesai, termasuk yang dijeda/terputus, bisa dibatalkan sekaligus. */
  const cancellable = () => jobs.filter((j) => active(j) || (j.type === 'up' && (paused(j) || (!j.remote && (j.st === 'bad' || j.st === 'lost')))));
  function cancelAll() {
    const list = cancellable();
    if (!list.length) return;
    const n = list.length;
    const part = list.some((j) => j.resume?.piecesDone);
    confirmD(n === 1 ? 'Batalkan transfer ini?' : `Batalkan ${n} transfer?`,
      `Semua upload dan unduhan yang belum selesai akan dihentikan.${part ? ' Bagian file besar yang sudah terkirim tetap ada di Drive sebagai "Upload belum selesai" dan bisa dihapus dari menunya.' : ''}`,
      'Batalkan semua', () => {
        // Yang antre dulu, supaya tidak ada yang sempat mulai saat yang berjalan dihentikan
        const order = [...list.filter((j) => j.st !== 'go'), ...list.filter((j) => j.st === 'go')];
        for (const j of order) if (jobs.includes(j)) cancelJob(j);
      });
  }

  function showJobs() {
    const run = jobs.filter(active);
    const left = jobs.filter((j) => j.st === 'bad' || j.st === 'lost' || !!j.retry).length;
    const sum = overall(run);
    // Judul satu baris; ringkasan angka di baris kedua hanya kalau daftar dikecilkan atau ada lebih dari satu
    // transfer, supaya tidak dobel dengan baris file di bawahnya.
    const pz = jobs.filter(paused).length;
    const fin = jobs.filter((j) => j.st === 'ok').length;
    const title = run.length ? (netWait ? 'Menunggu koneksi internet…' : wifiOnlyWait(run) ? 'Menunggu Wi-Fi…' : runLabel(run)) : pz ? `${pz} upload dijeda` : left ? `${left} belum selesai` : fin > 1 ? `Selesai · ${fin} file` : fin ? 'Selesai' : 'Dibatalkan';
    const state = run.length ? 'go' : pz ? 'pz' : left ? 'bad' : 'ok';
    const detail = run.length && (upMin || run.length > 1 || netWait) ? overallText(sum, fmt) : '';
    $('#uph').innerHTML = `<b>${esc(title)}</b>${detail ? `<small>${esc(detail)}</small>` : ''}`;
    $('#up').classList.toggle('min', upMin);
    $('#up').dataset.st = state;
    const ricon = state === 'ok' ? 'check' : state === 'pz' ? 'pause' : state === 'bad' ? 'warn' : run.every((j) => j.type === 'dl') ? 'dl' : 'upload';
    if ($('#upr').dataset.i !== ricon) { $('#upr').dataset.i = ricon; $('#upr').innerHTML = ic(ricon); }
    // Semua upload beres dan panelnya kecil: hilang sendiri. Unduhan tetap ada karena punya tombol Buka.
    clearTimeout(upHide);
    if (jobs.length && state === 'ok' && upMin && !jobs.some((j) => j.type === 'dl' && j.st === 'ok' && j.uri)) upHide = setTimeout(closeUp, 4000);
    $('#up').classList.toggle('run', run.length > 0);
    $('#up').style.setProperty('--pct', `${run.length ? sum.pct : 0}%`);
    // Daftar dikecilkan: baris tidak terlihat, jadi tidak perlu disusun (dulu ratusan baris diurai tiap 300 ms selama cadangan galeri)
    if (!upMin) patchRows($('#upl'), jobs.map((j, i) => {
      const head = `${ic(j.st === 'ok' ? 'check' : j.type === 'up' ? 'upload' : 'dl')}<b>${esc(j.name)}</b>`;
      const xBtn = `<button class="ib" data-c="${i}" aria-label="Batalkan" title="Batalkan">${ic('close')}</button>`;
      if (active(j)) {
        const busy = j.pausing || (j.remote && /^Menjeda|^Membatalkan/.test(j.msg || ''));
        // Semua bagian sudah terkirim, Telegram masih menyatukan file (bisa beberapa detik untuk file besar):
        // dulu tampil "100%" diam, jadi dikira macet dan dibatalkan padahal filenya tetap masuk
        const line = j.pausing ? 'Menjeda…' : j.type === 'up' && j.st === 'go' && j.p >= 0.999 ? 'Menyelesaikan di Telegram…' : j.st === 'wait' ? (j.type === 'up' && (holdWifi() || gal?.hold(j)) ? 'Menunggu Wi-Fi' : 'Menunggu giliran') : !started(j) ? (j.type === 'up' && st.loading ? 'Menunggu daftar Drive selesai dimuat…' : 'Menyiapkan…') : `${Math.floor(j.p * 100)}% · ${fmt(j.p * j.size)} / ${fmt(j.size)}${!netWait && rateText(j.m, j.size, fmt) ? ` · ${rateText(j.m, j.size, fmt)}` : ''}`;
        const pzBtn = j.type === 'up' && !busy ? `<button class="ib" data-pz="${i}" aria-label="Jeda" title="Jeda">${ic('pause')}</button>` : '';
        return `<div>${head}<div class="pb"><i style="width:${(j.p * 100).toFixed(1)}%"></i></div><em>${esc(line)}</em><span class="acts run">${pzBtn}${xBtn}</span></div>`;
      }
      if (paused(j)) {
        const at = j.size ? ` · ${Math.floor((j.p || 0) * 100)}% · ${fmt((j.p || 0) * j.size)} / ${fmt(j.size)}` : '';
        const line = j.remote && j.msg === 'Melanjutkan…' ? j.msg : `Dijeda${at}`;
        return `<div class="pz">${head}<div class="pb"><i style="width:${((j.p || 0) * 100).toFixed(1)}%"></i></div><em>${esc(line)}</em><span class="acts run"><button class="ib" data-rs="${i}" aria-label="Lanjutkan" title="Lanjutkan">${ic('play')}</button>${xBtn}</span></div>`;
      }
      if (j.remote && (j.st === 'bad' || j.st === 'lost')) return `<div>${head}<em class="bad">${esc(j.msg || 'Belum selesai')}</em></div>`;
      if (j.st === 'bad' || j.st === 'lost') {
        const why = j.st === 'lost' ? (native && (j.uri || srcOf(j.resume?.itemId)) ? 'Terputus. Ketuk Lanjutkan untuk meneruskan dari bagian terakhir.' : 'Terputus. Pilih file yang sama untuk melanjutkan.') : j.msg;
        return `<div>${head}<em class="bad">${esc(why)}</em><span class="acts"><button class="btn" data-r="${i}">${j.f ? 'Coba lagi' : 'Lanjutkan'}</button><button class="ib" data-x="${i}" aria-label="Hapus dari daftar">${ic('close')}</button></span></div>`;
      }
      // Unduhan gagal (koneksi putus, Telegram sibuk): bisa dicoba lagi tanpa mencari filenya lagi
      if (j.retry) return `<div>${head}<em class="bad">${esc(j.msg || 'Gagal')}</em><span class="acts"><button class="btn" data-dr="${i}">Coba lagi</button><button class="ib" data-x="${i}" aria-label="Hapus dari daftar">${ic('close')}</button></span></div>`;
      const openBtn = j.type === 'dl' && j.st === 'ok' && j.uri ? `<span class="acts"><button class="btn" data-o="${i}">Buka</button></span>` : '';
      return `<div class="dn">${head}<em>${esc(j.msg || '')}</em>${openBtn}</div>`;
    }));
    $('#up').hidden = !jobs.length;
    $('#upl').hidden = upMin;
    $('#upt').innerHTML = ic(upMin ? 'chevu' : 'chevd');
    $('#upt').setAttribute('aria-expanded', String(!upMin));
    $('#upt').setAttribute('aria-label', upMin ? 'Tampilkan daftar' : 'Kecilkan daftar');
    // X membuang yang sudah selesai. Kalau semuanya masih berjalan dan daftar sudah kecil, X tidak ada gunanya.
    $('#upx').hidden = upMin && !jobs.some((j) => j.st === 'ok' || j.st === 'cancel');
    $('#upx').onclick = closeUp;
    // Jeda/lanjutkan semua dan batalkan semua (seperti Google Drive). Tetap ada saat daftar dikecilkan.
    const canPause = jobs.some((j) => j.type === 'up' && active(j) && !j.pausing);
    const canResume = !canPause && pz > 0;
    $('#upp').hidden = !canPause && !canResume;
    $('#upp').innerHTML = ic(canPause ? 'pause' : 'play');
    $('#upp').setAttribute('aria-label', canPause ? 'Jeda semua' : 'Lanjutkan semua');
    $('#upp').title = canPause ? 'Jeda semua' : 'Lanjutkan semua';
    $('#upp').onclick = canPause ? pauseAll : resumeAll;
    $('#upc').hidden = !cancellable().length;
    $('#upc').onclick = cancelAll;
    notify();
  }
  // Baris transfer diperbarui di tempat: dulu seluruh daftar dibangun ulang tiap ~300 ms selama progres
  // berjalan, jadi ketukan Jeda/Batalkan sering hilang (tombolnya diganti di tengah ketukan) dan fokus lepas.
  function patchRows(box, rowsH) {
    const tmp = document.createElement('div');
    const keyOf = (h) => h.replace(/style="width:[^"]*"/g, '').replace(/<em([^>]*)>[\s\S]*?<\/em>/, '<em$1></em>');
    rowsH.forEach((h, i) => {
      const el = box.children[i];
      if (el && el._h === h) return; // baris yang tidak berubah (mis. yang sudah selesai) tidak diurai ulang
      const k = keyOf(h);
      tmp.innerHTML = h;
      const n = tmp.firstElementChild;
      if (el && el._k === k) {
        const bi = el.querySelector('.pb i'), nb = n.querySelector('.pb i');
        if (bi && nb && bi.style.width !== nb.style.width) bi.style.width = nb.style.width;
        const em = el.querySelector('em'), ne = n.querySelector('em');
        if (em && ne && em.textContent !== ne.textContent) em.textContent = ne.textContent;
        el._h = h;
        return;
      }
      n._k = k; n._h = h;
      if (el) el.replaceWith(n); else box.append(n);
    });
    while (box.children.length > rowsH.length) box.lastElementChild.remove();
  }
  let showT = 0;
  const showSoon = () => { if (!showT) showT = setTimeout(() => { showT = 0; showJobs(); }, 300); };
  // Notifikasi Android: diperbarui langsung dari setiap kabar progres (bukan dari pewaktu),
  // karena pewaktu diperlambat sistem saat aplikasi di latar.
  let bgAt = 0;
  function notify() {
    bgAt = Date.now();
    if (Date.now() - beatAt > 800 || beating !== jobs.some((j) => !j.remote && active(j))) beat();
    const run = jobs.filter((j) => !j.remote && active(j));
    if (!run.length) return bgSet(false);
    const sum = overall(run);
    const cur = run.find((j) => j.st === 'go') || run[0];
    bgSet(true, {
      title: netWait ? 'Menunggu koneksi internet…' : wifiOnlyWait(run) ? 'Menunggu Wi-Fi…' : runLabel(run),
      text: `${overallText(sum, fmt)} · ${cur.name}`,
      progress: sum.pct,
    });
  }
  function started(j) { return j.p > 0 || j.m?.t != null; }
  /** Semua yang berjalan hanya upload yang ditahan sampai tersambung Wi-Fi. */
  function wifiOnlyWait(run) { return run.every((j) => j.type === 'up' && j.st === 'wait') && (holdWifi() || run.every((j) => gal?.hold(j))); }
  /** Penerima progres untuk satu transfer: perbarui angka, panel, dan notifikasi. */
  function prog(j) {
    return (p) => {
      j.p = p;
      tick(j.m ||= {}, p * (j.size || 0));
      showSoon();
      if (Date.now() - bgAt > 1000) notify();
    };
  }
  function runLabel(run) {
    const ups = run.filter((j) => j.type === 'up').length;
    const dls = run.length - ups;
    if (ups && dls) return `${run.length} transfer berjalan`;
    return ups ? `Mengunggah ${ups} file` : `Mengunduh ${dls} file`;
  }

  let pickFor = null; // job yang menunggu dipilihkan file untuk dilanjutkan
  function askFile(j) {
    pickFor = j;
    pickFiles('', true);
  }
  /** Pilih file untuk diunggah. Di Android lewat pemilih file sistem (bisa dibuka lagi nanti). */
  async function pickFiles(accept, resume = false) {
    // Pemilih untuk "lanjutkan upload" yang ditutup tanpa memilih (web tidak memberi kabar) tidak boleh
    // membuat upload biasa berikutnya dianggap sebagai pilihan file lanjutan
    if (!resume) pickFor = null;
    skipLockOnce();
    if (!native) {
      $('#fi').accept = accept;
      $('#fi').click();
      return;
    }
    try {
      const files = await pickNative(accept, !pickFor);
      gotFiles(files);
    } catch (e) {
      console.error(e);
      pickFor = null;
      // Cadangan: pemilih file bawaan halaman
      $('#fi').accept = accept;
      $('#fi').click();
    }
  }
  $('#upl').addEventListener('click', (e) => {
    const c = e.target.closest('[data-c]');
    const r = e.target.closest('[data-r]');
    const x = e.target.closest('[data-x]');
    const o = e.target.closest('[data-o]');
    if (o) { const j = jobs[+o.dataset.o]; if (j) openLocal(j); return; }
    const dr = e.target.closest('[data-dr]');
    if (dr) {
      const i = +dr.dataset.dr, j = jobs[i];
      if (j?.retry) { jobs.splice(i, 1); j.retry(); }
      return;
    }
    const pzB = e.target.closest('[data-pz]');
    const rsB = e.target.closest('[data-rs]');
    if (pzB) { const j = jobs[+pzB.dataset.pz]; if (j) pauseJob(j); return; }
    if (rsB) { const j = jobs[+rsB.dataset.rs]; if (j) resumeJob(j); return; }
    if (c) {
      const j = jobs[+c.dataset.c];
      if (j) cancelJob(j);
    } else if (r) {
      const j = jobs[+r.dataset.r];
      if (!j) return;
      continueUp(j);
    } else if (x) {
      const j = jobs[+x.dataset.x];
      if (!j) return;
      jobs.splice(+x.dataset.x, 1);
      // Upload yang sudah sebagian terkirim tetap bisa dilanjutkan dari menu filenya, jadi izin
      // baca file sumbernya disimpan; selain itu dilepas.
      const keep = j.resume?.piecesDone || j.resume?.cur;
      if (keep && j.uri) srcSet(j.resume.itemId, { uri: j.uri, name: j.name, size: j.size });
      if (j.f?.shared && !keep) clearShared([j.f]);
      else if (j.uri && !keep) releaseUris([j.uri]);
      saveRecs();
      showJobs();
      if (j.resume?.piecesDone) toast('Bagian yang sudah terkirim ada di Drive sebagai "Upload belum selesai". Hapus dari menunya kalau tidak dipakai.');
    }
  });
  // Tombol X: buang yang sudah selesai; kalau masih ada yang belum selesai, kecilkan panel.
  function closeUp() {
    for (let i = jobs.length - 1; i >= 0; i--) {
      const j = jobs[i];
      if (j.st !== 'ok' && j.st !== 'cancel') continue;
      if (j.remote) gone.add(j.jobId);
      jobs.splice(i, 1);
    }
    upMin = jobs.length > 0;
    showJobs();
  }
  $('#upr').onclick = $('#uph').onclick = $('#upt').onclick = () => { upMin = !upMin; showJobs(); };
  // Tinggi kepala halaman: judul bulan di tab Foto menempel tepat di bawahnya saat digulir
  if (typeof ResizeObserver === 'function' && root.querySelector('header')) {
    const hd = root.querySelector('header');
    new ResizeObserver(() => root.style.setProperty('--hdrH', `${hd.offsetHeight}px`)).observe(hd);
  }
  // Tinggi panel transfer dipakai CSS supaya tombol Baru, toast, dan akhir daftar tidak tertutup panel.
  if (typeof ResizeObserver === 'function') {
    new ResizeObserver(() => {
      const h = $('#up').hidden ? 0 : $('#up').offsetHeight;
      root.style.setProperty('--upH', `${h}px`);
      root.classList.toggle('has-up', h > 0);
    }).observe($('#up'));
  }

  // mark(f): tambahan data job (mis. tanda cadangan galeri); quiet: panel upload tidak dibuka paksa
  function uploadFiles(files, dest = st.tab === 'home' && !st.q ? st.folder : 'root', mark = null) {
    // Cadangan galeri punya aturannya sendiri: tidak ditanya soal versi
    if (mark) return enqueueUp(files, dest, null, mark);
    const same = sameNameFiles(items.values(), (x) => pid(x) === dest && alive(x));
    const n = files.filter((f) => same.has((f.name || '').toLowerCase())).length;
    if (!n) return enqueueUp(files, dest, null);
    askReplace(n, (how) => {
      if (!how) return clearShared(files.filter((f) => f.shared));
      enqueueUp(files, dest, how === 'ver' ? same : null);
    });
  }
  function enqueueUp(files, dest, same, mark = null) {
    // File 0 byte (atau ukurannya tidak terbaca) selalu ditolak Telegram. Dulu tetap masuk antrean lalu gagal
    // "Bisa dilanjutkan" dan dicoba ulang tiap internet kembali tanpa pernah berhasil. Lewati dari awal.
    const empty = files.filter((f) => !(f.size > 0));
    if (empty.length) {
      files = files.filter((f) => f.size > 0);
      clearShared(empty.filter((f) => f.shared));
      toast(empty.length > 1 ? `${empty.length} file kosong dilewati` : `"${empty[0].name || 'File'}" kosong, dilewati`);
      if (!files.length) return;
    }
    const used = namesIn(dest);
    let ren = 0, vers = 0, loud = false;
    const verUsed = new Set();
    for (const f of files) {
      // File bernama sama: jadi versi baru (nama tetap), atau diberi nomor kalau memilih simpan keduanya.
      // Dua file bernama sama dalam satu pilihan: hanya yang pertama jadi versi baru, sisanya diberi nomor
      // (sebelumnya keduanya menimpa file lama yang sama dan salah satunya jadi versi yatim).
      let old = same?.get((f.name || '').toLowerCase());
      if (old && verUsed.has(old.id)) old = null;
      if (old) verUsed.add(old.id);
      const name = old ? old.n : uniqueName(used, f.name || 'Tanpa nama');
      const extra = mark ? mark(f) || {} : {};
      if (!extra.quiet) loud = true;
      if (old) vers++;
      else if (name !== f.name && !extra.quiet) ren++;
      jobs.push({ type: 'up', jobId: newId(), f, name, size: f.size, dest, st: 'wait', p: 0, resume: null, uri: f.uri || null, ver: old?.id || null, ...extra });
    }
    if (loud) newTransfer();
    if (vers) toast(`${vers} file akan disimpan sebagai versi baru`);
    if (ren) toast(`${ren} file diberi nama baru karena namanya sudah ada di folder tujuan`);
    saveRecs();
    showJobs();
    pumpUp();
  }
  function resumeBroken(it) {
    let j = jobs.find((x) => x.type === 'up' && x.resume?.itemId === it.id);
    if (!j) {
      j = { type: 'up', jobId: newId(), name: it.n, size: it.s, dest: it.p, st: 'lost', p: 0, f: null, resume: { itemId: it.id, cr: it.c, piecesDone: 0, cur: null } };
      jobs.push(j);
      saveRecs();
      showJobs();
    }
    continueUp(j);
  }
  // Beberapa upload berjalan bersamaan: sampai 3 file, tapi file besar (>50 MB) satu per satu,
  // supaya banyak file kecil cepat selesai tanpa membuat koneksi kewalahan.
  // Jumlahnya bisa diubah di Pengaturan > Upload bersamaan; "hanya lewat Wi-Fi" menahan upload baru saat pakai data seluler.
  const BIG = 50 * 1024 * 1024;
  function holdWifi() { return wifiHold(readPrefs(), navigator.connection); }
  function pumpUp() {
    if (holdWifi()) return showSoon();
    const max = readPrefs().upMax;
    for (;;) {
      const run = jobs.filter((x) => x.type === 'up' && x.st === 'go' && !x.remote);
      if (run.length >= max) break;
      const bigRun = run.some((x) => x.size > BIG);
      const j = jobs.find((x) => x.type === 'up' && x.st === 'wait' && !x.remote && !(bigRun && x.size > BIG) && !gal?.hold(x));
      if (!j) break;
      runUp(j);
    }
  }
  async function runUp(j) {
    j.st = 'go';
    j.m = {};
    j.msg = '';
    showJobs();
    try {
      const it = await tg.uploadFile(j.f, j.dest, {
        jobId: j.jobId,
        name: j.name,
        resume: j.resume,
        onProg: prog(j),
        onState: (s) => {
          j.resume = s;
          if (j.uri && s?.itemId && j.srcFor !== s.itemId) {
            j.srcFor = s.itemId;
            srcSet(s.itemId, { uri: j.uri, name: j.name, size: j.size });
          }
          saveRecs();
        },
      });
      items.set(it.id, it);
      treeC = null; // pohon lama belum kenal file baru: tanpa ini pid() = 'root' dan file tidak tampil di subfolder yang dibuka
      if (j.ver) {
        try { if (await makeVersion(j.ver, it)) j.vmsg = ' · versi baru'; }
        catch (e) { console.error(e); toast(`"${j.name}" terunggah, tapi gagal menyimpan file lama sebagai versi: ${tg.errText(e)}`); }
      }
      j.st = 'ok';
      j.msg = `${fmt(j.size)}${it.count > 1 ? ` · ${it.count} bagian` : ''}${j.vmsg || ''}`;
      await indexUpload(it, j.f);
      if (j.srcFor) srcSet(j.srcFor, null);
      j.resume = null;
      // Folder tujuan tidak sedang dibuka (mis. cadangan galeri ratusan foto): cukup perbarui angka pemakaian,
      // jangan bangun ulang seluruh daftar & thumbnail untuk setiap file yang selesai
      if (offScreen(it)) { paintQuota(); saveCache(); } else renderSoon();
    } catch (e) {
      console.error(e);
      if (j.cancelled) endCancel(j);
      else if (j.pausing && j.wifiPz) {
        // Dijeda otomatis karena pindah ke data seluler ("hanya lewat Wi-Fi"): kembali antre, lanjut sendiri
        // dari bagian terakhir begitu tersambung Wi-Fi lagi. Id baru supaya jeda yang telat tidak ikut menghentikannya.
        j.st = 'wait';
        j.pausing = false;
        j.wifiPz = false;
        j.jobId = newId();
        j.msg = '';
      } else if (j.pausing) {
        // Dijeda: posisi kiriman (j.resume) dan file sumber tetap disimpan untuk dilanjutkan
        j.st = 'pause';
        j.pausing = false;
        j.msg = '';
      } else if (e.message === 'CANCELLED') endCancel(j);
      else if (/file kosong|ukuran file tidak diketahui/i.test(e?.message || '')) {
        // Tidak akan pernah berhasil: jangan ditawarkan "Coba lagi" atau diulang otomatis saat online
        j.st = 'bad';
        j.msg = tg.errText(e);
        if (j.f?.shared) clearShared([j.f]);
        j.f = null;
      } else {
        j.st = 'bad';
        j.msg = `${tg.errText(e)}. Bisa dilanjutkan.`;
      }
    }
    j.pausing = false;
    j.wifiPz = false;
    if (j.st !== 'bad' && j.st !== 'pause' && j.st !== 'wait') {
      if (j.f?.shared) clearShared([j.f]);
      j.f = null;
    }
    saveRecs();
    showJobs();
    pumpUp();
    if (j.bk && j.st !== 'cancel') gal?.ended(j); // yang dibatalkan sudah dilaporkan endCancel
  }
  /**
   * "Hanya lewat Wi-Fi": upload yang sedang dikirim saat HP pindah ke data seluler dijeda otomatis (posisinya
   * disimpan) lalu kembali antre. Dulu hanya upload berikutnya yang ditahan; yang sudah jalan terus memakai kuota.
   */
  function wifiGuard() {
    const all = holdWifi();
    let n = 0;
    for (const j of jobs) {
      if (j.type !== 'up' || j.remote || j.st !== 'go' || j.pausing) continue;
      if (!all && !gal?.hold(j)) continue;
      j.wifiPz = true;
      j.pausing = true;
      tg.cancelUpload(j.jobId);
      n++;
    }
    if (n) toast(n === 1 ? 'Pindah ke data seluler, upload dijeda sampai tersambung Wi-Fi' : `Pindah ke data seluler, ${n} upload dijeda sampai tersambung Wi-Fi`);
    return n;
  }
  // Pindah antara Wi-Fi dan data seluler: jeda yang jalan kalau perlu, mulai upload yang menunggu Wi-Fi
  const netChanged = () => { wifiGuard(); pumpUp(); showSoon(); };
  navigator.connection?.addEventListener?.('change', netChanged);
  // Sinyal kembali: lanjutkan otomatis upload yang gagal karena koneksi
  // Unduhan yang gagal karena sinyal hilang ditandai, supaya otomatis dicoba lagi begitu internet kembali
  // (seperti upload). Gagal karena hal lain (file terhapus, ruang penuh) tetap menunggu "Coba lagi".
  function markNet(j, e) {
    if (!navigator.onLine || /network|internet|koneksi|timeout|timed out|macet|failed to fetch|disconnect/i.test(`${e?.message || ''} ${j.msg || ''}`)) j.netAt = Date.now();
  }
  window.addEventListener('online', () => {
    let any = false;
    for (const j of jobs) if (j.type === 'up' && j.st === 'bad' && j.f) { j.st = 'wait'; any = true; }
    if (any) { showJobs(); pumpUp(); }
    // Unduhan/simpan offline yang putus dalam 30 menit terakhir: lanjutkan sendiri (sekali per kegagalan)
    const again = jobs.filter((j) => j.type === 'dl' && j.retry && j.netAt && Date.now() - j.netAt < 30 * 60 * 1000);
    for (const j of again) { const i = jobs.indexOf(j); if (i >= 0) jobs.splice(i, 1); j.retry(); }
    if (again.length) toast(again.length > 1 ? `Internet kembali, ${again.length} unduhan dilanjutkan` : `Internet kembali, "${again[0].name}" diunduh lagi`);
  });
  // Kirim salinan (seperti Google Drive/OneDrive): APK lewat lembar Bagikan Android; web lewat menu bagikan
  // browser untuk file sampai 50 MB (file dibaca utuh ke memori).
  const SEND_WEB_MAX = 50 * 1024 * 1024;
  const canSend = (it) => native || (!!navigator.canShare && (it.s || 0) <= SEND_WEB_MAX && (() => {
    try { return navigator.canShare({ files: [new File([''], it.n, { type: it.m || 'application/octet-stream' })] }); } catch { return false; }
  })());
  async function sendCopy(it) {
    if (native) return download(it, { send: true });
    toast(`Menyiapkan "${it.n}"…`);
    try {
      const b = await blobOf(it);
      skipLockOnce();
      await navigator.share({ files: [new File([b], it.n, { type: it.m || b.type || 'application/octet-stream' })], title: it.n });
    } catch (e) {
      if (e?.name !== 'AbortError') toast(`Gagal mengirim: ${tg.errText(e)}`);
    }
  }
  async function download(it, { open = false, send = false } = {}) {
    // File yang sudah diunduh di sesi ini: langsung buka/kirim tanpa unduh ulang
    if (open || send) {
      const prev = jobs.find((x) => x.type === 'dl' && x.st === 'ok' && x.uri && x.itemId === it.id);
      if (prev) return send ? sendLocal(prev) : openLocal(prev);
    }
    // Masih diunduh: jangan mulai unduhan kedua (dulu dua unduhan menulis ke file yang sama).
    // Buka/kirim dijalankan begitu unduhan yang sedang jalan selesai.
    const running = jobs.find((x) => x.type === 'dl' && x.st === 'go' && x.itemId === it.id);
    if (running) {
      if (open) running.open = true;
      if (send) running.send = true;
      toast(open || send ? `"${it.n}" sedang diunduh, nanti langsung ${open ? 'dibuka' : 'dikirim'} begitu selesai` : `"${it.n}" sedang diunduh`);
      showJobs();
      return;
    }
    newTransfer();
    const j = { type: 'dl', itemId: it.id, name: it.n, size: it.s, mime: it.m, st: 'go', p: 0, ac: new AbortController(), open, send };
    jobs.push(j);
    showJobs();
    try {
      const r = await saveItem(it, prog(j), j.ac.signal);
      j.st = 'ok';
      j.msg = `Tersimpan di ${r.where}`;
      j.uri = r.uri || '';
    } catch (e) {
      j.st = 'cancel';
      j.msg = e.message === 'CANCELLED' ? 'Dibatalkan' : tg.errText(e);
      if (e.message !== 'CANCELLED') { j.retry = () => download(items.get(it.id) || it, { open, send }); markNet(j, e); }
    }
    showJobs();
    if (j.open && j.uri) openLocal(j);
    if (j.send && j.uri) sendLocal(j);
  }
  /** Susun isi ZIP dari item terpilih: folder beserta seluruh isinya (kecuali yang di sampah). */
  function zipEntries(list) {
    const kids = new Map();
    for (const x of items.values()) {
      if (x.t || x.vh) continue;
      const p = pid(x);
      if (!kids.has(p)) kids.set(p, []);
      kids.get(p).push(x);
    }
    const used = new Map();
    const usedIn = (pre) => { if (!used.has(pre)) used.set(pre, new Set()); return used.get(pre); };
    const entries = [];
    let skipped = 0;
    const seen = new Set();
    const add = (x, pre) => {
      if (seen.has(x.id) || x.t) return;
      seen.add(x.id);
      if (x.k === 'folder') {
        const p = `${pre}${uniqueIn(usedIn(pre), zipSafe(x.n), true)}/`;
        entries.push({ path: p, dir: true, item: x });
        for (const c of (kids.get(x.id) || []).sort((a, b) => cmpName(a.n, b.n))) add(c, p);
      } else if (x.broken) skipped++;
      else entries.push({ path: pre + uniqueIn(usedIn(pre), zipSafe(x.n)), item: x });
    };
    for (const x of list) add(x, '');
    return { entries, skipped };
  }
  async function downloadZip(list, name) {
    const { entries, skipped } = zipEntries(list);
    const files = entries.filter((e) => !e.dir);
    if (!entries.length) return toast('Tidak ada file yang bisa diunduh');
    newTransfer();
    const j = { type: 'dl', name, size: files.reduce((a, e) => a + (e.item.s || 0), 0), mime: 'application/zip', st: 'go', p: 0, ac: new AbortController() };
    jobs.push(j);
    showJobs();
    try {
      const r = await saveZip(name, entries, prog(j), j.ac.signal);
      j.st = 'ok';
      j.msg = `${files.length} file · tersimpan di ${r.where}`;
      j.uri = r.uri || '';
    } catch (e) {
      console.error(e);
      j.st = 'cancel';
      j.msg = e.message === 'CANCELLED' ? 'Dibatalkan' : tg.errText(e);
      if (e.message !== 'CANCELLED') j.retry = () => downloadZip(list, name);
    }
    showJobs();
    if (skipped) toast(`${skipped} file yang upload-nya belum selesai tidak ikut dimasukkan`);
  }
  /** Simpan salinan offline (progres tampil di panel transfer). */
  async function toOffline(it) {
    if (isOffline(it.id)) return toast(`"${it.n}" sudah tersedia offline`);
    if (jobs.some((x) => x.off && x.itemId === it.id && active(x))) return;
    newTransfer();
    const j = { type: 'dl', off: true, itemId: it.id, name: it.n, size: it.s, mime: it.m, st: 'go', p: 0, ac: new AbortController() };
    jobs.push(j);
    showJobs();
    try {
      await makeOffline(it, prog(j), j.ac.signal);
      j.st = 'ok';
      j.msg = 'Tersedia offline';
      render();
    } catch (e) {
      console.error(e);
      j.st = 'cancel';
      j.msg = e.message === 'CANCELLED' ? 'Dibatalkan' : `Gagal menyimpan offline: ${tg.errText(e)}`;
      if (e.message !== 'CANCELLED') { j.retry = () => toOffline(items.get(it.id) || it); markNet(j, e); }
    }
    showJobs();
  }
  /** File (bukan versi lama/rusak/di sampah) di dalam folder dan subfoldernya. */
  const folderFiles = (id) => desc(id).filter((x) => x.k === 'file' && !x.vh && !x.broken && !x.t && alive(x));
  /** Seperti "Selalu simpan di perangkat ini" di OneDrive: semua file di folder disimpan offline satu per satu. */
  function folderOffline(it) {
    const todo = folderFiles(it.id).filter((x) => !isOffline(x.id));
    if (!todo.length) return toast(`Semua file di "${it.n}" sudah tersedia offline`);
    const bytes = todo.reduce((a, x) => a + (x.s || 0), 0);
    ov.className = 'ov c';
    ov.innerHTML = `<div class="dlg"><h3>Simpan isi folder offline?</h3><p>${todo.length} file (${esc(fmt(bytes))}) dari "${esc(it.n)}" disimpan di perangkat ini supaya bisa dibuka tanpa internet. Pastikan ruang penyimpanan HP cukup.</p><div class="row"><button class="btn" id="dc">Batal</button><button class="btn p" id="dk">Simpan</button></div></div>`;
    showOv();
    $('#dc').onclick = close;
    $('#dk').onclick = async () => {
      close();
      toast(`Menyimpan ${todo.length} file dari "${it.n}" untuk offline`);
      let n = 0;
      for (const x of todo) {
        const f = items.get(x.id);
        if (!f || isOffline(f.id) || !alive(f)) continue;
        await toOffline(f);
        if (isOffline(f.id)) { n++; continue; }
        // Dibatalkan dari panel transfer: sisa file folder ini juga tidak dilanjutkan
        const j = [...jobs].reverse().find((y) => y.off && y.itemId === f.id);
        if (j?.msg === 'Dibatalkan') break;
      }
      toast(`${n} dari ${todo.length} file "${it.n}" tersedia offline`);
    };
  }
  function folderOfflineOff(it, fs) {
    Promise.all(fs.map((x) => removeOffline(x.id).catch(() => {})))
      .then(() => toast(`Isi "${it.n}" tidak lagi tersedia offline`));
  }
  onOffline(() => render());
  /** Buka file offline dari daftar: pratinjau kalau file masih ada di Drive, kalau tidak buka langsung. */
  async function openOffline(id) {
    const it = items.get(id);
    if (it && it.k === 'file' && !it.broken) { pvList = [it]; return preview(it); }
    skipLockOnce();
    return openOfflineExternal(id);
  }
  const shareSet = (back) => openShareSettings({ ov, showOv, close: closeDlg, toast, confirm: confirmD, back });
  /** Semua file di dalam folder (termasuk subfolder) dengan jalur relatif, untuk Publikasikan folder. */
  function siteFiles(f) {
    const rel = (x) => {
      const o = [x.n];
      let p = par(x), n = 0;
      while (p && p.id !== f.id && n++ < 64) { o.unshift(p.n); p = par(p); }
      return o.join('/');
    };
    return desc(f.id).filter((x) => x.k === 'file' && !x.vh && alive(x)).map((x) => {
      const why = x.broken ? 'broken' : (x.pieces || 1) > 1 || (x.s || 0) > SITE_LIMIT ? 'big' : '';
      return { id: x.id, path: rel(x), s: x.s || 0, e: x.e || 0, ok: !why, why };
    });
  }
  const siteDlg = (f) => openSite(f, siteFiles(f), { ov, showOv, close: closeDlg, toast, confirm: confirmD, settings: () => shareSet(() => siteDlg(f)) });
  const linkDlg = (it) => openShare(it, { ov, showOv, close: closeDlg, toast, confirm: confirmD, settings: () => shareSet(() => linkDlg(it)) });
  const offlineDlg = () => openOfflineList({ ov, showOv, close: closeDlg, toast, confirm: confirmD, open: openOffline });
  function openLocal(j) {
    skipLockOnce();
    openFile(j.uri, j.mime).catch((e) => toast(e?.message || 'Gagal membuka file'));
  }
  function sendLocal(j) {
    skipLockOnce();
    sendFile(j.uri, j.mime).catch((e) => toast(e?.message || 'Gagal membuka menu kirim'));
  }
  // ---------- upload folder (web & desktop) ----------
  const canFolder = native || 'webkitdirectory' in document.createElement('input');
  $('#fd').onchange = (e) => {
    const list = [...e.target.files].map((f) => ({ file: f, rel: f.webkitRelativePath || f.name }));
    e.target.value = '';
    if (list.length) uploadTree(list);
  };
  /** Upload satu folder beserta subfoldernya (APK: pemilih folder Android; web: input folder). */
  async function pickFolder() {
    if (!native) return $('#fd').click();
    let r;
    skipLockOnce();
    try {
      msg('Membaca isi folder…');
      r = await pickTreeNative();
    } catch (e) {
      console.error(e);
      return toast('Gagal membaca folder: ' + (e?.message || e));
    } finally {
      msg('');
    }
    if (!r || (!r.files.length && r.dirs.length <= 1)) {
      if (r?.dirs.length) toast('Folder itu kosong');
      return;
    }
    if (r.more) toast('Folder berisi lebih dari 5.000 file. Yang diunggah 5.000 file pertama dulu.');
    uploadTree(r.files, r.dirs);
  }
  async function walkEntries(entries) {
    const out = [];
    const dirs = [];
    const readAll = (dir) => new Promise((res) => {
      const r = dir.createReader();
      const acc = [];
      const next = () => r.readEntries((b) => { if (!b.length) res(acc); else { acc.push(...b); next(); } }, () => res(acc));
      next();
    });
    const walk = async (en) => {
      const rel = en.fullPath.replace(/^\/+/, '');
      if (en.isFile) {
        const file = await new Promise((res) => en.file(res, () => res(null)));
        if (file) out.push({ file, rel });
      } else if (en.isDirectory) {
        dirs.push(rel);
        for (const c of await readAll(en)) await walk(c);
      }
    };
    for (const en of entries) await walk(en);
    return { files: out, dirs };
  }
  /** Upload berikut susunan foldernya. entries: [{ file, rel: 'A/B/file.txt' }]. */
  async function uploadTree(entries, extraDirs = [], to = null) {
    const dest = to || (st.tab === 'home' && !st.q ? st.folder : 'root');
    const files = entries.filter((x) => x.file.size > 0);
    const skipped = entries.length - files.length;
    const paths = new Set(extraDirs);
    for (const x of files) {
      const seg = x.rel.split('/');
      seg.pop();
      for (let i = 1; i <= seg.length; i++) paths.add(seg.slice(0, i).join('/'));
    }
    const sorted = [...paths].filter(Boolean).sort((a, b) => a.split('/').length - b.split('/').length);
    const ids = new Map([['', dest]]);
    try {
      let n = 0;
      for (const pth of sorted) {
        msg(`Membuat folder ${++n} dari ${sorted.length}…`);
        const i = pth.lastIndexOf('/');
        const name = pth.slice(i + 1);
        const parent = ids.get(i < 0 ? '' : pth.slice(0, i)) || dest;
        // Folder dengan nama sama sudah ada: isinya digabung ke sana, seperti Dropbox
        const ex = [...items.values()].find((x) => x.k === 'folder' && pid(x) === parent && alive(x) && x.n.toLowerCase() === name.toLowerCase());
        if (ex) { ids.set(pth, ex.id); continue; }
        const f = await tg.createFolder(name, parent);
        items.set(f.id, f);
        treeC = null;
        ids.set(pth, f.id);
      }
    } catch (e) {
      msg('');
      render();
      return toast('Gagal membuat folder: ' + tg.errText(e));
    }
    msg('');
    render();
    const groups = new Map();
    for (const x of files) {
      const i = x.rel.lastIndexOf('/');
      const d = ids.get(i < 0 ? '' : x.rel.slice(0, i)) || dest;
      if (!groups.has(d)) groups.set(d, []);
      groups.get(d).push(x.file);
    }
    if (skipped) toast(`${skipped} file kosong dilewati`);
    // Satu pertanyaan untuk semua folder kalau ada file bernama sama
    const sameBy = new Map();
    let n = 0;
    for (const [d, fl] of groups) {
      const same = sameNameFiles(items.values(), (x) => pid(x) === d && alive(x));
      sameBy.set(d, same);
      n += fl.filter((f) => same.has((f.name || '').toLowerCase())).length;
    }
    const go = (how) => { for (const [d, fl] of groups) enqueueUp(fl, d, how === 'ver' ? sameBy.get(d) : null); };
    if (!n) return go(null);
    askReplace(n, (how) => (how ? go(how) : clearShared(files.map((x) => x.file).filter((f) => f.shared))));
  }

  $('#fi').addEventListener('cancel', () => { pickFor = null; });
  $('#fi').onchange = (e) => {
    const files = [...e.target.files];
    e.target.value = '';
    gotFiles(files);
  };
  function gotFiles(files) {
    if (pickFor) {
      const j = pickFor;
      pickFor = null;
      const f = files[0];
      if (!f) return;
      // Upload dibatalkan atau sudah jalan lagi selama pemilih file terbuka: jangan dimulai ulang dari awal
      if (!jobs.includes(j) || !['lost', 'bad'].includes(j.st) || j.f) {
        if (f.shared) clearShared([f]);
        return;
      }
      if (f.size !== j.size) {
        if (f.shared) clearShared([f]);
        toast(`File berbeda: ukurannya harus ${fmt(j.size)} seperti "${j.name}"`);
        return;
      }
      const go = () => {
        if (!jobs.includes(j) || !['lost', 'bad'].includes(j.st) || j.f) return;
        if (j.uri && j.uri !== f.uri) releaseUris([j.uri]);
        j.f = f;
        j.uri = f.uri || null;
        j.st = 'wait';
        j.cancelled = false;
        saveRecs();
        showJobs();
        pumpUp();
      };
      // Ukuran sama tapi nama lain: bisa file berbeda, dan menyambungnya ke bagian yang sudah terkirim merusak hasilnya
      if (f.name && j.name && f.name.toLowerCase() !== j.name.toLowerCase()) {
        confirmD('Nama file berbeda', `File yang dipilih bernama "${f.name}", sedangkan upload ini "${j.name}". Lanjutkan hanya kalau isinya benar-benar sama, supaya hasilnya tidak rusak.`, 'Tetap lanjutkan', go);
        return;
      }
      go();
      return;
    }
    if (files.length) uploadFiles(files);
  }
  const main = $('#main');
  const fromOutside = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
  main.addEventListener('dragover', (e) => { if (!fromOutside(e)) return; e.preventDefault(); main.classList.add('drop'); });
  // dragleave juga terpicu tiap kali kursor masuk ke kartu di dalam daftar: hapus garis hanya saat benar-benar keluar
  main.addEventListener('dragleave', (e) => { if (!main.contains(e.relatedTarget)) main.classList.remove('drop'); });
  main.addEventListener('drop', async (e) => {
    if (!fromOutside(e)) return;
    e.preventDefault();
    main.classList.remove('drop');
    // ambil entri secara sinkron (DataTransfer kosong setelah await)
    const ents = [...(e.dataTransfer?.items || [])].map((x) => x.webkitGetAsEntry?.()).filter(Boolean);
    const plain = [...(e.dataTransfer?.files || [])];
    if (ents.some((x) => x.isDirectory)) {
      const { files, dirs } = await walkEntries(ents);
      return uploadTree(files, dirs);
    }
    if (plain.length) uploadFiles(plain);
  });
  // ---------- tempel (Ctrl+V) untuk mengunggah, seperti Google Drive dan Dropbox di komputer ----------
  // Tangkapan layar atau file yang disalin di penjelajah file langsung diunggah ke folder yang sedang dibuka.
  document.addEventListener('paste', (e) => {
    if (isLocked() || !ov.hidden || !$('#pv').hidden || !$('#set').hidden || music?.isOpen() || st.tab === 'trash') return;
    const t = e.target;
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(t?.tagName) || t?.isContentEditable) return;
    const got = [...(e.clipboardData?.files || [])];
    if (!got.length) return;
    e.preventDefault();
    const stamp = pasteStamp(new Date());
    const files = got.map((f, i) => {
      // Gambar dari papan klip selalu bernama "image.png": beri nama bertanggal supaya tidak jadi versi baru satu sama lain
      if (!/^image\.(png|jpe?g|gif|webp|bmp)$/i.test(f.name || '') && f.name) return f;
      const ext = (f.type.split('/')[1] || 'png').replace('jpeg', 'jpg');
      return new File([f], `Tempelan ${stamp}${got.length > 1 ? ` (${i + 1})` : ''}.${ext}`, { type: f.type, lastModified: Date.now() });
    });
    uploadFiles(files);
  });
  // ---------- seret ke folder (desktop, seperti Google Drive/Dropbox/OneDrive) ----------
  // Seret file/folder (atau semua yang dipilih) ke kartu folder atau ke lokasi di atas daftar untuk memindahkannya.
  // File dari komputer yang dilepas di atas kartu folder langsung diunggah ke folder itu.
  let dragIds = null;
  const dropTarget = (e) => {
    const f = e.target.closest?.('#out [data-id], #crumbs [data-f]');
    if (!f) return null;
    const id = f.dataset.f || f.dataset.id;
    if (f.dataset.id) { const x = items.get(id); if (!x || x.k !== 'folder' || x.t) return null; }
    if (id !== 'root' && !items.get(id)) return null;
    return { el: f, id };
  };
  const canDropIn = (id) => {
    if (!dragIds) return true; // file dari luar
    if (dragIds.includes(id)) return false;
    return !dragIds.some((d) => { const x = items.get(d); return x?.k === 'folder' && desc(d).some((y) => y.id === id); });
  };
  let dropEl = null;
  const markDrop = (el) => { if (dropEl === el) return; dropEl?.classList.remove('dropto'); dropEl = el; el?.classList.add('dropto'); };
  root.addEventListener('dragstart', (e) => {
    const c = e.target.closest?.('#out [data-id][draggable]');
    if (!c) return;
    const it = items.get(c.dataset.id);
    if (!it) return;
    dragIds = sel.has(it.id) ? [...sel] : [it.id];
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', dragIds.length > 1 ? `${dragIds.length} item` : it.n);
  });
  root.addEventListener('dragend', () => { dragIds = null; markDrop(null); });
  root.addEventListener('dragover', (e) => {
    if (!dragIds && !fromOutside(e)) return;
    const t = dropTarget(e);
    if (!t || !canDropIn(t.id)) { markDrop(null); return; }
    e.preventDefault();
    e.stopPropagation();
    main.classList.remove('drop');
    e.dataTransfer.dropEffect = dragIds ? 'move' : 'copy';
    markDrop(t.el);
  }, true);
  root.addEventListener('drop', (e) => {
    const t = dropTarget(e);
    markDrop(null);
    if (!t || !canDropIn(t.id)) return;
    if (dragIds) {
      e.preventDefault();
      e.stopPropagation();
      const list = dragIds.map((id) => items.get(id)).filter(Boolean);
      dragIds = null;
      moveItems(list, t.id);
      return;
    }
    if (!fromOutside(e)) return;
    const ents = [...(e.dataTransfer?.items || [])].map((x) => x.webkitGetAsEntry?.()).filter(Boolean);
    if (ents.some((x) => x.isDirectory)) return; // folder dari komputer: ditangani area utama (ke folder yang sedang dibuka)
    const plain = [...(e.dataTransfer?.files || [])];
    if (!plain.length) return;
    e.preventDefault();
    e.stopPropagation();
    main.classList.remove('drop');
    uploadFiles(plain, t.id);
  }, true);
  window.addEventListener('beforeunload', (e) => { if (jobs.some((j) => !j.remote && active(j))) { e.preventDefault(); e.returnValue = ''; } });

  // ---------- preview ----------
  let cur = null;
  let pvRet = null;
  let pvAbort = null;
  let pvBlob = null; // URL blob salinan offline (web) yang sedang ditampilkan
  let pvList = []; // file lain di daftar yang sama, untuk berpindah ke sebelumnya/berikutnya
  // Pemutar browser: lanjut dari posisi terakhir (Pengaturan > Lanjutkan dari terakhir ditonton)
  let pvKeep = null;
  let zoomer = null; // pembesar foto yang sedang tampil (zoom.js)
  /** Foto di pratinjau bisa diperbesar: cubit, ketuk dua kali, roda mouse, atau tombol + / -. */
  function zoomable(img) { zoomer = attachZoom(img, $('#pvb')); }
  function resumeWeb(v, it) {
    if (readPrefs().resume) {
      v.addEventListener('loadedmetadata', () => {
        const t = resumeAt(posMap(), it.id) / 1000;
        if (t > 0 && (!isFinite(v.duration) || t < v.duration - 30)) v.currentTime = t;
      }, { once: true });
    }
    let at = 0;
    const keep = () => { if (v.currentTime > 0 && isFinite(v.duration)) savePos(it.id, v.currentTime * 1000, v.duration * 1000); };
    v.addEventListener('pause', keep);
    v.addEventListener('ended', keep);
    v.addEventListener('timeupdate', () => { if (Date.now() - at > 5000) { at = Date.now(); keep(); } });
    pvKeep = keep;
  }
  function clearPv() {
    if (pvBlob) { URL.revokeObjectURL(pvBlob); pvBlob = null; }
    pvKeep?.();
    pvKeep = null;
    zoomer?.destroy();
    zoomer = null;
    pvAbort?.abort();
    const b = $('#pvb');
    b.classList.remove('doc');
    b.querySelectorAll('video,audio').forEach((m) => { m.pause(); m.removeAttribute('src'); m.load(); });
    b.querySelectorAll('img,iframe,track').forEach((m) => m.src.startsWith('blob:') && URL.revokeObjectURL(m.src));
    b.innerHTML = '';
  }
  /**
   * Subtitel terpisah untuk video (file .srt/.vtt/.ass bernama sama di folder yang sama), sudah dibaca isinya.
   * Paling lama 10 detik; lewat dari itu video diputar tanpa subtitel.
   */
  function subsFor(it, sig) {
    const p = pid(it);
    const L = findSubs(it, [...items.values()].filter((x) => pid(x) === p));
    if (!L.length) return Promise.resolve([]);
    const read = (async () => {
      const out = [];
      for (const s of L) {
        try {
          const text = (await (await blobOf(s.item, sig)).text()).replace(/^\uFEFF/, '');
          if (text.trim()) out.push({ ...s, text });
        } catch (e) {
          if (e?.message === 'CANCELLED') break;
          console.warn('subtitel', s.item.n, e);
        }
      }
      return out;
    })();
    return Promise.race([read, new Promise((r) => setTimeout(() => r([]), 10000))]);
  }
  /**
   * Subtitel asing (Inggris, dll.) tanpa versi Indonesia: diterjemahkan otomatis dengan bahasa santai, disimpan
   * sebagai "<nama video>.id.srt" (atau .id.ass) di folder yang sama, lalu langsung ditampilkan di pemutar yang
   * masih memutar video itu. Berikutnya file itu langsung dipakai, jadi tiap video cukup sekali diterjemahkan.
   * show(sub): tampilkan di pemutar yang sedang terbuka (web atau APK).
   */
  const subTrBusy = new Set();
  const subTrWarned = new Set();
  const subTrDone = new Set(); // file terjemahan yang sudah dibuat sesi ini (upload-nya mungkin belum selesai)
  const NOSUB_KEY = 'awk_nosub'; // video yang sudah dicek tidak punya subtitel teks bawaan
  const noSub = () => { try { return JSON.parse(localStorage.getItem(NOSUB_KEY) || '[]'); } catch { return []; } };
  const markNoSub = (id) => { try { localStorage.setItem(NOSUB_KEY, JSON.stringify([id, ...noSub().filter((x) => x !== id)].slice(0, 500))); } catch {} };
  async function autoSub(it, L, show) {
    if (!readPrefs().subTr || subTrBusy.has(it.id)) return;
    const p = pid(it);
    const exists = (n) => subTrDone.has(p + '/' + n.toLowerCase()) || [...items.values()].some((x) => pid(x) === p && !x.t && x.n.toLowerCase() === n.toLowerCase());
    let src = null;
    if (L?.length) {
      src = pickSource(L);
      if (!src || exists(targetName(it.n, src.ext))) return;
    } else {
      // Tidak ada subtitel terpisah: ambil subtitel teks bawaan MKV/MP4 (biasanya bahasa Inggris)
      if (!EMBED.test(it.n) || !(it.s > 0) || noSub().includes(it.id)) return;
      if (findSubs(it, [...items.values()].filter((x) => pid(x) === p)).length) return; // subtitel terpisah ada, cuma lambat dibaca
      if (exists(targetName(it.n, 'ass')) || exists(targetName(it.n, 'srt'))) return;
    }
    subTrBusy.add(it.id);
    try {
      if (!src) {
        let said = false;
        const t0 = Date.now();
        src = await embeddedText(it.n, (off, len) => tg.readAt(it.id, off, len, false, 0), it.s, {
          onProg: () => { if (!said && Date.now() - t0 > 4000) { said = true; toast('Mengambil subtitle dari dalam video…'); } },
        }).catch((e) => { console.warn('subtitel bawaan', e); return undefined; });
        if (src === null) markNoSub(it.id);
        if (!src) return;
      }
      const name = targetName(it.n, src.ext);
      if (exists(name)) return;
      if (!src.indo) toast('Menerjemahkan subtitle ke bahasa Indonesia…');
      const text = src.indo ? keepFile(src) : await translateSub(src, { title: it.n.replace(/\.[^.]+$/, '') });
      const now = items.get(it.id);
      if (!now || now.t) return;
      // Dicek lagi: selama menerjemahkan, file yang sama bisa sudah dibuat dari HP/web lain
      if (exists(name)) return;
      enqueueUp([new File([text], name, { type: 'text/plain' })], pid(now), null);
      subTrDone.add(pid(now) + '/' + name.toLowerCase());
      const ext = name.slice(name.lastIndexOf('.') + 1);
      const shown = await Promise.resolve(show?.({ ext, lang: 'id', label: 'Indonesia (otomatis)', text: text.replace(/^\uFEFF/, '') })).catch(() => false);
      toast(shown ? `Subtitle Indonesia siap dan disimpan sebagai "${name}"` : `Subtitle Indonesia disimpan sebagai "${name}"`);
    } catch (e) {
      if (e?.message === 'CANCELLED') return;
      console.warn('terjemah subtitel', e);
      const msg = trErrText(e);
      if (!subTrWarned.has(msg)) { subTrWarned.add(msg); toast(msg); }
    } finally {
      subTrBusy.delete(it.id);
    }
  }

  /** Pasang subtitel di pemutar browser (<track> WebVTT). */
  function addTracks(vid, L) {
    L.forEach((s, i) => {
      const tr = document.createElement('track');
      tr.kind = 'subtitles';
      tr.label = s.label;
      if (s.lang) tr.srclang = s.lang;
      tr.src = URL.createObjectURL(new Blob([toVtt(s.text, s.ext)], { type: 'text/vtt' }));
      if (i === 0) tr.default = true;
      vid.appendChild(tr);
    });
    if (L.length && vid.textTracks[0]) vid.textTracks[0].mode = 'showing';
  }
  /**
   * Audio: selesai satu lagu, lagu berikutnya di folder yang sama diputar (seperti daftar putar di
   * Google Drive / OneDrive), ikut pengaturan putar berikutnya otomatis. Tombol media (headset, layar kunci
   * di browser) bisa pindah lagu.
   */
  function audioNext(aud, it) {
    const step = (d) => {
      const i = pvList.findIndex((x) => x.id === it.id);
      if (i < 0) return null;
      for (let j = i + d; j >= 0 && j < pvList.length; j += d) if (kind(pvList[j]) === 'audio') return pvList[j];
      return null;
    };
    aud.addEventListener('ended', () => {
      const nx = cur === it && readPrefs().autoNext && step(1);
      if (nx) preview(nx);
    });
    const ms = navigator.mediaSession;
    if (!ms) return;
    try {
      if (typeof MediaMetadata === 'function') ms.metadata = new MediaMetadata({ title: it.n.replace(/\.[^.]+$/, ''), artist: 'Awanku Drive' });
      ms.setActionHandler('nexttrack', step(1) ? () => { const nx = step(1); if (nx && cur === it) preview(nx); } : null);
      ms.setActionHandler('previoustrack', step(-1) ? () => { const pv = step(-1); if (pv && cur === it) preview(pv); } : null);
    } catch (e) { console.warn('media session', e); }
  }
  /** Video sesudah `it` di daftar yang sedang dibuka (episode berikutnya). */
  function nextVideo(it) {
    const i = pvList.findIndex((x) => x.id === it.id);
    return i < 0 ? null : nextOf(pvList, i, (x) => kind(x) === 'video');
  }
  function pvStep(d) {
    const i = pvList.findIndex((x) => x.id === cur?.id);
    const nx = pvList[i + d];
    if (i >= 0 && nx) preview(nx);
  }
  // Pemutar musik (layar Sedang diputar + pemutar mini), dibuat saat lagu pertama diputar
  let music = null;
  const coverUrls = new Map(); // id gambar sampul -> Promise alamat gambar
  /** Baca potongan file berapa pun panjangnya (per 512 KB). */
  async function readRange(id, off, len) {
    const out = new Uint8Array(len);
    let got = 0;
    while (got < len) {
      const v = new Uint8Array(await tg.readAt(id, off + got, Math.min(512 * 1024, len - got)));
      if (!v.length) break;
      out.set(v, got);
      got += v.length;
    }
    return out.subarray(0, got);
  }
  function musicPlayer() {
    if (music) return music;
    music = initMusic({
      readAt: readRange,
      src: async (x) => {
        if (offlineSupported && isOffline(x.id)) {
          const s = await offlineSrc(x.id).catch(() => null);
          if (s) return { url: s.url, revoke: s.blob ? () => URL.revokeObjectURL(s.url) : null };
        }
        const url = await streamUrl(x);
        return url ? { url } : null;
      },
      prefs: readPrefs,
      resume: { at: (id) => resumeAt(posMap(), id), save: savePos },
      size: (x) => fmt(x.s),
      folderName: (x) => items.get(pid(x))?.n || 'Drive Saya',
      // Sampul dari gambar di folder yang sama: nama sama dengan lagunya, cover.jpg, folder.jpg, dll.
      coverFile: (x) => {
        const p = pid(x);
        const base = x.n.replace(/\.[^.]+$/, '');
        let best = null;
        let bs = 0;
        for (const y of items.values()) {
          if (y.k !== 'file' || y.broken || pid(y) !== p || y.t) continue;
          const sc = coverScore(y.n, base);
          if (sc > bs) { bs = sc; best = y; }
        }
        return best;
      },
      // Sampul folder (cover.jpg) dipakai banyak lagu: satu alamat per gambar, bukan satu per lagu
      imageUrl: (img) => {
        const had = coverUrls.get(img.id);
        if (had) { coverUrls.delete(img.id); coverUrls.set(img.id, had); return had.p; } // tandai baru dipakai
        const rec = { own: false, url: '' };
        rec.p = (async () => {
          if (img.s && img.s <= 8 * 1024 * 1024) {
            const b = await Promise.race([blobOf(img), new Promise((_, no) => setTimeout(() => no(new Error('lama')), 15000))]);
            rec.own = true;
            return (rec.url = URL.createObjectURL(b.type.startsWith('image/') ? b : new Blob([b], { type: 'image/jpeg' })));
          }
          // Gambar besar: thumbnail. Tidak disimpan di sini, karena thumbnail bisa dilepas oleh batas thumbnail
          coverUrls.delete(img.id);
          return tg.thumbUrl(img);
        })();
        coverUrls.set(img.id, rec);
        rec.p.catch(() => coverUrls.delete(img.id));
        // Dulu setiap sampul folder (sampai 8 MB) disimpan selamanya: menjelajah banyak album terus menambah memori
        for (const [id, r] of coverUrls) {
          if (coverUrls.size <= 24) break;
          if (!r.url || music?.coverInUse(r.url)) continue;
          coverUrls.delete(id);
          music?.forgetCover(r.url);
          if (r.own) URL.revokeObjectURL(r.url);
        }
        return rec.p;
      },
      download: (x) => download(x),
      toast: (t) => toast(t),
    });
    return music;
  }
  async function preview(it) {
    markOpened(it);
    // Lagu: buka pemutar musik (tetap jalan di pemutar mini walau pindah folder)
    if (kind(it) === 'audio' && it.k === 'file' && !it.broken) {
      if (!$('#pv').hidden) closePv();
      musicPlayer().play(it, pvList.filter((x) => kind(x) === 'audio'));
      return;
    }
    if (cur) clearPv();
    cur = it;
    // Video dibuka saat lagu diputar: lagu dijeda supaya dua suara tidak bertumpuk (seperti Drive/OneDrive)
    if (kind(it) === 'video') music?.pause?.();
    pvAbort = new AbortController();
    const sig = pvAbort.signal;
    $('#pvn').textContent = it.n;
    pvStar();
    const b = $('#pvb');
    const k = kind(it);
    if ($('#pv').hidden) pvRet = retOf(document.activeElement);
    $('#pv').hidden = false;
    if (!$('#pv').contains(document.activeElement)) $('#pvx').focus();
    const pi = pvList.findIndex((x) => x.id === it.id);
    $('#pvp').hidden = pi <= 0;
    $('#pvnx').hidden = pi < 0 || pi >= pvList.length - 1;
    const fallback = (why) => {
      b.querySelectorAll('img,iframe').forEach((m) => m.src.startsWith('blob:') && URL.revokeObjectURL(m.src));
      b.innerHTML = `<div class="nopv">${ic(k)}<p>${esc(why)}</p>${native ? '<button class="btn p" id="pvo">Buka di aplikasi lain</button>' : ''}<button class="btn${native ? '' : ' p'}" id="pvd2">Unduh ke perangkat</button></div>`;
      $('#pvd2').onclick = () => download(it);
      const o = $('#pvo');
      if (o) o.onclick = () => download(it, { open: true });
    };
    // Ada salinan offline: tampilkan dari perangkat (video APK tetap lewat pemutar bawaan kalau ada internet,
    // karena pemutar itu bisa MKV/AC3 yang tidak bisa diputar WebView)
    if (it.k === 'file' && offlineSupported && isOffline(it.id) && (k !== 'video' || !hasNativePlayer() || navigator.onLine === false)) {
      const s = await offlineSrc(it.id).catch(() => null);
      if (cur !== it) { if (s?.blob) URL.revokeObjectURL(s.url); return; }
      if (s) return showLocal(it, k, s, b, fallback);
    }
    // Subtitel terpisah (.srt/.vtt/.ass) di folder yang sama, mulai dibaca bersamaan
    const subsP = k === 'video' && it.k === 'file' ? subsFor(it, sig).catch(() => []) : null;
    if (k === 'video' && hasNativePlayer()) {
      // APK: pemutar bawaan (MKV, AVI, TS, audio AC3/DTS, subtitel bawaan & terpisah, file 4 GB+)
      let opening = false;
      const play = async () => {
        // Sudah sedang membuka (ketuk Putar saat masih menunggu subtitel) atau pengguna sudah kembali
        // selagi subtitel dibaca: jangan buka pemutar layar penuh di atas daftar file
        if (opening) return;
        opening = true;
        try {
          const subs = (await subsP) || [];
          if (cur !== it) return;
          await playNative(it, (id, next) => {
            if (cur !== it || id !== it.id) return;
            const nx = next && nextVideo(it);
            if (nx) preview(nx); else closePv();
          }, nextVideo(it), subs);
          subsP?.then((L) => autoSub(it, L, (sub) => addNativeSub(it.id, sub)));
        } finally { opening = false; }
      };
      b.innerHTML = `<div class="nopv">${ic('video')}<p>${esc(it.n)}</p><button class="btn p" id="pvplay">${ic('play')} Putar</button><button class="btn" id="pvd2">Unduh ke perangkat</button></div>`;
      $('#pvd2').onclick = () => download(it);
      $('#pvplay').onclick = () => play().catch((e) => toast('Pemutar gagal dibuka: ' + (e?.message || e)));
      try {
        await play();
        return;
      } catch {
        if (cur !== it) return;
        // lanjut ke pemutar WebView di bawah
      }
    }
    if (k === 'video' || k === 'audio') {
      const url = await streamUrl(k === 'video' ? { ...it, m: videoMime(it) } : it);
      if (cur !== it) return;
      if (!url) return fallback('Streaming belum siap di perangkat ini. Coba buka ulang aplikasinya.');
      b.innerHTML = k === 'video'
        ? `<video src="${esc(url)}" controls autoplay playsinline preload="metadata"></video>`
        : `<div class="nopv">${ic('audio')}<p>${esc(it.n)}</p><audio src="${esc(url)}" controls autoplay></audio></div>`;
      const vid = b.querySelector('video');
      if (vid) {
        subsP?.then((L) => {
          if (cur === it && vid.isConnected) addTracks(vid, L);
          autoSub(it, L, (sub) => {
            if (cur !== it || !vid.isConnected) return false;
            addTracks(vid, [sub]);
            const n = vid.textTracks.length;
            for (let i = 0; i < n; i++) vid.textTracks[i].mode = i === n - 1 ? 'showing' : 'disabled';
            return true;
          });
        });
        resumeWeb(vid, it);
        // Selesai: putar video berikutnya di folder yang sama (bisa dimatikan di Pengaturan)
        vid.addEventListener('ended', () => {
          const nx = cur === it && readPrefs().autoNext && nextVideo(it);
          if (nx) { toast('Memutar berikutnya: ' + nx.n); preview(nx); }
        });
      }
      const aud = b.querySelector('audio');
      if (aud) audioNext(aud, it);
      b.querySelector('video,audio').addEventListener('error', () => {
        if (cur === it) fallback(native
          ? 'Format ini belum bisa diputar di pemutar bawaan. Buka pakai aplikasi lain seperti VLC atau MX Player (file diunduh dulu ke perangkat).'
          : 'Browser ini belum bisa memutar file ini (biasanya karena codec-nya, misalnya audio AC3/DTS atau video HEVC). Coba di Chrome/Edge terbaru, buka di aplikasi Android Awanku Drive, atau unduh dulu.');
      });
      return;
    }
    // PDF dan Word: digambar di dalam aplikasi (web & APK), tanpa aplikasi lain
    const dt = docType(it);
    if (dt) {
      if (it.s > 100 * 1024 * 1024) return fallback('Dokumen terlalu besar untuk dipratinjau.');
      b.innerHTML = '<div class="nopv"><span class="spin" style="width:28px;height:28px"></span><p>Membuka dokumen…</p></div>';
      try {
        const blob = await blobOf(it, sig);
        if (cur !== it) return;
        indexBlob(it, blob);
        b.classList.add('doc');
        if (dt === 'pdf') await renderPdf(b, blob, { signal: sig });
        else await renderDocx(b, blob, { signal: sig });
      } catch (e) {
        if (cur !== it || e.message === 'CANCELLED') return;
        console.error(e);
        b.classList.remove('doc');
        fallback(docError(e) || 'Dokumen ini tidak bisa ditampilkan: ' + tg.errText(e));
      }
      return;
    }
    // ZIP: lihat isinya tanpa mengunduh seluruh arsip, lalu ekstrak satu file atau semuanya ke Drive (seperti Google Drive)
    if (it.k === 'file' && !it.broken && it.s > 22 && (/\.zip$/i.test(it.n) || /^application\/(x-)?zip/.test(it.m || ''))) {
      b.innerHTML = '<div class="nopv"><span class="spin" style="width:28px;height:28px"></span><p>Membaca isi ZIP…</p></div>';
      const read = (off, len) => tg.readAt(it.id, off, len, false, 0);
      let L;
      try { L = zipTree(await readZipIndex(read, it.s)); } catch (e) {
        if (cur === it) fallback(e?.message ? `${e.message}.` : 'Isi ZIP tidak bisa dibaca.');
        return;
      }
      if (cur !== it) return;
      zipView(b, it, L, read);
      return;
    }
    if (['image', 'text'].includes(k)) {
      if (it.s > 150 * 1024 * 1024) return fallback('File terlalu besar untuk dipratinjau.');
      b.innerHTML = '<div class="nopv"><span class="spin" style="width:28px;height:28px"></span><p>Memuat…</p></div>';
      try {
        const blob = await blobOf(it, sig);
        if (cur !== it) return;
        if (k === 'text') {
          indexBlob(it, blob);
          let t = await blob.text();
          if (t.length > 400000) t = t.slice(0, 400000) + '\n\n… (dipotong)';
          const cut = t.length > 400000;
          b.innerHTML = (!cut && canEditText(it) ? `<div class="txe"><button class="btn" id="pvedit">${ic('edit')}Ubah</button></div>` : '') + '<pre></pre>';
          b.querySelector('pre').textContent = t;
          const eb = $('#pvedit');
          if (eb) eb.onclick = () => { closePv(); editText(it, t); };
        } else {
          const u = URL.createObjectURL(blob);
          b.innerHTML = `<img src="${u}" alt="${esc(it.n)}">`;
          zoomable(b.querySelector('img'));
          // Gambar gagal tampil: isi pratinjau diganti, jadi alamat blob-nya tidak lagi terlihat oleh clearPv dan harus dilepas di sini
          b.querySelector('img').addEventListener('error', () => { URL.revokeObjectURL(u); if (cur === it) fallback('Format gambar ini belum bisa ditampilkan di sini.'); });
        }
      } catch (e) {
        if (cur === it && e.message !== 'CANCELLED') fallback('Gagal memuat: ' + tg.errText(e));
      }
      return;
    }
    fallback('Pratinjau tidak tersedia untuk jenis file ini.');
  }
  /** Pratinjau dari salinan offline. */
  async function showLocal(it, k, s, b, fallback) {
    if (s.blob) pvBlob = s.url;
    const ext = async () => { try { skipLockOnce(); await openOfflineExternal(it.id); } catch (e) { toast(e?.message || 'Gagal membuka file'); } };
    const other = (why) => {
      b.innerHTML = `<div class="nopv">${ic(k)}<p>${esc(why)}</p><button class="btn p" id="pvo">${native ? 'Buka di aplikasi lain' : 'Buka salinan offline'}</button></div>`;
      $('#pvo').onclick = ext;
    };
    if (k === 'image') {
      b.innerHTML = `<img src="${esc(s.url)}" alt="${esc(it.n)}">`;
      zoomable(b.querySelector('img'));
      b.querySelector('img').addEventListener('error', () => { if (cur === it) other('Format gambar ini belum bisa ditampilkan di sini.'); });
      return;
    }
    if (k === 'video' || k === 'audio') {
      b.innerHTML = k === 'video'
        ? `<video src="${esc(s.url)}" controls autoplay playsinline preload="metadata"></video>`
        : `<div class="nopv">${ic('audio')}<p>${esc(it.n)}</p><audio src="${esc(s.url)}" controls autoplay></audio></div>`;
      const vid = b.querySelector('video');
      if (vid) {
        resumeWeb(vid, it);
        // Selesai: putar video berikutnya di folder yang sama (bisa dimatikan di Pengaturan)
        vid.addEventListener('ended', () => {
          const nx = cur === it && readPrefs().autoNext && nextVideo(it);
          if (nx) { toast('Memutar berikutnya: ' + nx.n); preview(nx); }
        });
      }
      const aud = b.querySelector('audio');
      if (aud) audioNext(aud, it);
      b.querySelector('video,audio').addEventListener('error', () => { if (cur === it) other('Format ini belum bisa diputar di sini tanpa internet.'); });
      return;
    }
    if (k === 'text') {
      try {
        let t = await (s.blob || await (await fetch(s.url)).blob()).text();
        if (cur !== it) return;
        if (t.length > 400000) t = t.slice(0, 400000) + '\n\n… (dipotong)';
        b.innerHTML = '<pre></pre>';
        b.querySelector('pre').textContent = t;
      } catch { if (cur === it) other('Gagal membaca salinan offline.'); }
      return;
    }
    const dt = docType(it);
    if (dt) {
      try {
        const blob = s.blob || await (await fetch(s.url)).blob();
        if (cur !== it) return;
        b.classList.add('doc');
        if (dt === 'pdf') await renderPdf(b, blob, { signal: pvAbort?.signal });
        else await renderDocx(b, blob, { signal: pvAbort?.signal });
      } catch (e) {
        if (cur !== it || e?.message === 'CANCELLED') return;
        b.classList.remove('doc');
        other(docError(e) || 'Dokumen ini tidak bisa ditampilkan di sini.');
      }
      return;
    }
    other('Pratinjau tidak tersedia untuk jenis file ini.');
  }
  const ZIP_ONE = 300 * 1024 * 1024; // batas ekstrak di perangkat (isi file dipegang di memori sampai terunggah)
  /** Isi ZIP di pratinjau: ketuk file untuk menyimpannya ke Drive, atau Ekstrak semua ke folder baru. */
  function zipView(b, it, L, read) {
    const total = L.reduce((a, e) => a + e.usize, 0);
    const dest = pid(it);
    const base = it.n.replace(/\.zip$/i, '') || 'Ekstrak';
    const enc = L.some((e) => e.enc);
    b.innerHTML = `<div class="zipv"><div class="zh"><div><b>${L.length} file</b><small>${esc(fmt(total))} setelah diekstrak${enc ? ' · sebagian dikunci kata sandi' : ''}</small></div>${L.length && total <= ZIP_ONE && !enc ? `<button class="btn p" id="zxall">${ic('dl')}Ekstrak semua</button>` : ''}</div>
      <p class="zn">Ketuk file untuk menyimpannya ke folder "${esc(dest === 'root' ? 'Drive Saya' : items.get(dest)?.n || 'Drive Saya')}".</p>
      <div class="zl">${L.slice(0, 2000).map((e, i) => { const dir = e.path.includes('/') ? e.path.slice(0, e.path.lastIndexOf('/')) : ''; return `<button class="zr" data-z="${i}"><span class="thumb" data-k="${esc(look({ k: 'file', n: e.base, m: guessMime(e.base) }))}">${ic(look({ k: 'file', n: e.base, m: guessMime(e.base) }))}</span><span class="zt"><b>${esc(e.base)}</b>${dir ? `<small>${esc(dir)}</small>` : ''}</span><span class="zs">${e.enc ? ic('lock') : esc(fmt(e.usize))}</span></button>`; }).join('')}
      ${L.length > 2000 ? `<p class="zn">dan ${L.length - 2000} file lainnya</p>` : ''}${L.length ? '' : '<p class="zn">ZIP ini kosong.</p>'}</div></div>`;
    const take = async (e) => new File([await extractEntry(read, e)], e.base, { type: guessMime(e.base) || 'application/octet-stream', lastModified: Date.now() });
    b.querySelectorAll('[data-z]').forEach((btn) => (btn.onclick = async () => {
      const e = L[+btn.dataset.z];
      if (!e || btn.disabled) return;
      if (e.usize > ZIP_ONE) return toast('File ini terlalu besar untuk diekstrak di sini. Unduh ZIP-nya ke perangkat.');
      if (!e.usize) return toast('File ini kosong (0 byte).');
      btn.disabled = true;
      btn.classList.add('busy');
      try {
        const f = await take(e);
        uploadFiles([f], dest);
        toast(`Menyimpan "${e.base}" ke Drive…`);
      } catch (er) { toast(er?.message || 'Gagal mengekstrak'); }
      btn.disabled = false;
      btn.classList.remove('busy');
    }));
    const all = b.querySelector('#zxall');
    if (all) all.onclick = async () => {
      all.disabled = true;
      const out = [];
      try {
        for (let i = 0; i < L.length; i++) {
          if (cur !== it) return;
          all.textContent = `Mengekstrak ${i + 1}/${L.length}…`;
          out.push({ file: await take(L[i]), rel: `${base}/${L[i].path}` });
        }
      } catch (er) {
        all.disabled = false;
        all.innerHTML = `${ic('dl')}Ekstrak semua`;
        return toast(er?.message || 'Gagal mengekstrak');
      }
      closePv();
      toast(`Mengekstrak ke folder "${base}"…`);
      uploadTree(out, [base], dest);
    };
  }
  function closePv() {
    const last = cur?.id;
    clearPv();
    $('#pv').hidden = true;
    cur = null;
    // Dibuka dari daftar lalu digeser ke file lain: daftar menunjukkan file terakhir yang dilihat (seperti Google Foto/Drive)
    if (last && pvRet?.id && last !== pvRet.id && items.has(last)) {
      win?.ensure(last);
      const c = cardEl(last);
      if (c) {
        const r = c.getBoundingClientRect(), hb = root.querySelector('header')?.getBoundingClientRect().bottom || 0;
        if (r.top < hb || r.bottom > innerHeight) c.scrollIntoView({ block: 'center' });
        c.classList.add('flash');
        setTimeout(() => c.classList.remove('flash'), 1600);
        pvRet = { el: null, id: last, m: null };
      }
    }
    refocus(pvRet);
    pvRet = null;
  }
  $('#pvp').onclick = () => pvStep(-1);
  $('#pvnx').onclick = () => pvStep(1);
  // Geser kiri/kanan di layar sentuh (kecuali di atas video/audio, supaya tidak bentrok dengan seek)
  let sw = null;
  $('#pvb').addEventListener('touchstart', (e) => {
    const dv = e.target.closest('.dv');
    sw = zoomer?.zoomed() || e.target.closest('video,audio') || e.touches.length > 1 || (dv && dv.scrollWidth > dv.clientWidth + 2) ? null : { x: e.touches[0].clientX, y: e.touches[0].clientY }; }, { passive: true });
  $('#pvb').addEventListener('touchend', (e) => {
    if (!sw) return;
    const t = e.changedTouches[0];
    const dx = t.clientX - sw.x, dy = t.clientY - sw.y;
    sw = null;
    if (Math.abs(dx) > 60 && Math.abs(dy) < 50) pvStep(dx < 0 ? 1 : -1);
  }, { passive: true });
  $('#pvx').onclick = closePv;
  $('#pvd').onclick = () => cur && download(cur);
  // Bintang langsung dari pratinjau
  function pvStar() {
    const b = $('#pvs');
    const on = !!cur?.st;
    b.setAttribute('aria-pressed', on);
    b.setAttribute('aria-label', on ? 'Hapus bintang' : 'Beri bintang');
    b.title = on ? 'Hapus bintang' : 'Beri bintang';
    b.classList.toggle('on', on);
    b.hidden = !!cur?.vh; // versi lama tidak bisa diberi bintang
  }
  $('#pvs').onclick = async () => {
    const it = cur;
    if (!it) return;
    const v = !it.st;
    it.st = v; pvStar(); // langsung terlihat, dibatalkan kalau gagal
    try {
      await tg.editMeta(it, { st: v });
      treeC = null; render();
      toast(v ? 'Diberi bintang' : 'Bintang dihapus');
    } catch (e) {
      it.st = !v; if (cur === it) pvStar();
      toast('Gagal menyimpan bintang: ' + tg.errText(e));
    }
  };
  $('#pvm').onclick = () => {
    if (!cur) return;
    const c = cur;
    closePv();
    // Versi lama (dibuka dari "Versi lama"): menu versi, bukan menu file biasa (ganti nama/pindah/bintang/sampah)
    if (c.vh) { const now = currentOf(items, c); if (now) versionMenu(now, c); else toast('File versi ini sudah tidak ada'); return; }
    menu(c);
  };

  // ---------- events ----------
  // Tekan lama (HP) atau Ctrl/Cmd+klik (desktop) untuk memilih banyak item.
  let lpT = 0;
  let lpAt = 0;
  let lpFired = false;
  let lpXY = null;
  let lpGo = null; // langkah tekan lama yang sedang ditunggu (bisa dijalankan lebih awal oleh contextmenu)
  const lpStop = () => { clearTimeout(lpT); lpT = 0; lpGo = null; };
  $('#out').addEventListener('pointerdown', (e) => {
    // Direset di setiap sentuhan baru (juga pada tombol ⋮ dan kartu Akses cepat), supaya ketukan pertama sesudah tekan lama tidak hilang
    lpFired = false;
    const c = e.target.closest('[data-id]');
    if (!c || e.target.closest('[data-m]') || (e.pointerType === 'mouse' && e.button !== 0)) return;
    lpXY = [e.clientX, e.clientY];
    lpStop();
    lpGo = () => {
      lpT = 0; lpGo = null; lpAt = Date.now(); lpFired = true;
      const it = items.get(c.dataset.id);
      if (!it) return;
      // Layar sentuh: geser tanpa mengangkat jari untuk memilih deretan item (seperti Google Foto/Files).
      // Tampilan tidak digambar ulang dulu, karena kartu yang sedang disentuh harus tetap ada.
      if (e.pointerType === 'touch' && !sel.has(it.id)) {
        anchor = it.id;
        sel.add(it.id);
        if (sel.size === 1 && navigator.vibrate) try { navigator.vibrate(15); } catch {}
        paintSel();
        dragSel = { from: it.id, base: new Set(sel), last: it.id, y: e.clientY };
      } else toggleSel(it);
    };
    lpT = setTimeout(lpGo, 480);
  });
  // ---------- tekan lama lalu geser: pilih rentang ----------
  let dragSel = null;
  let dragRaf = 0;
  function paintSel() {
    for (const el of $('#out').querySelectorAll('[data-id]')) {
      const on = sel.has(el.dataset.id);
      el.classList.toggle('sel', on);
      el.setAttribute('aria-pressed', on);
    }
    renderSel();
  }
  function dragTo(id) {
    if (!dragSel || id === dragSel.last) return;
    dragSel.last = id;
    // Urutan kartu dihitung sekali per geseran; dihitung ulang hanya kalau kartu baru menyusul tergambar
    if (!dragSel.idx?.has(id)) dragSel.order = [...$('#out').querySelectorAll('[data-sx] [data-id]')].map((x) => x.dataset.id), dragSel.idx = new Map(dragSel.order.map((x, i) => [x, i]));
    const order = dragSel.order;
    const a = dragSel.idx.get(dragSel.from) ?? -1, b = dragSel.idx.get(id) ?? -1;
    if (a < 0 || b < 0) return;
    sel.clear();
    dragSel.base.forEach((x) => sel.add(x));
    for (let i = Math.min(a, b); i <= Math.max(a, b); i++) sel.add(order[i]);
    paintSel();
  }
  // Jari di dekat tepi atas/bawah: gulir pelan supaya bisa memilih lebih dari satu layar
  function dragScroll() {
    dragRaf = 0;
    if (!dragSel) return;
    const y = dragSel.y, edge = 96, H = innerHeight;
    const v = y < edge ? -Math.ceil((edge - y) / 8) : y > H - edge - 64 ? Math.ceil((y - (H - edge - 64)) / 8) : 0;
    if (!v) return;
    scrollBy(0, v);
    const el = document.elementFromPoint(dragSel.x || innerWidth / 2, y)?.closest?.('#out [data-id]');
    if (el) dragTo(el.dataset.id);
    dragRaf = requestAnimationFrame(dragScroll);
  }
  // Di document, bukan #out: kartu yang disentuh diganti saat tampilan digambar ulang
  document.addEventListener('touchmove', (e) => {
    if (!dragSel) return;
    e.preventDefault(); // jangan menggulir halaman selama memilih dengan geser
    const t = e.touches[0];
    dragSel.y = t.clientY; dragSel.x = t.clientX;
    const el = document.elementFromPoint(t.clientX, t.clientY)?.closest?.('#out [data-id]');
    if (el) dragTo(el.dataset.id);
    if (!dragRaf) dragRaf = requestAnimationFrame(dragScroll);
  }, { passive: false });
  const dragEnd = () => { if (dragSel) { dragSel = null; cancelAnimationFrame(dragRaf); dragRaf = 0; render(); } };
  ['touchend', 'touchcancel'].forEach((t) => document.addEventListener(t, dragEnd));
  $('#out').addEventListener('pointermove', (e) => { if (lpT && lpXY && Math.hypot(e.clientX - lpXY[0], e.clientY - lpXY[1]) > 10) lpStop(); });
  ['pointerup', 'pointercancel', 'pointerleave'].forEach((t) => $('#out').addEventListener(t, lpStop));
  $('#out').addEventListener('contextmenu', (e) => {
    const qk = e.target.closest('[data-q]');
    if (qk) { e.preventDefault(); const it = items.get(qk.dataset.q); if (it) menu(it); return; }
    const c = e.target.closest('[data-id]');
    if (!c) return;
    e.preventDefault();
    if (Date.now() - lpAt < 1200) return; // sudah ditangani tekan lama
    // Android 12+ mengirim contextmenu sekitar 400 md, sebelum penghitung 480 md: jalankan tekan lamanya sekarang,
    // jangan memilih di sini lalu dibatalkan lagi oleh penghitung itu
    if (e.pointerType === 'touch' && lpT && lpGo) { const go = lpGo; clearTimeout(lpT); go(); return; }
    const it = items.get(c.dataset.id);
    if (it) (e.pointerType === 'touch' || sel.size ? toggleSel(it) : menu(it));
  });
  $('#out').addEventListener('click', (e) => {
    const sb = e.target.closest('[data-srt]');
    if (sb) {
      // Klik judul kolom: urutkan menurut kolom itu; klik lagi untuk membalik urutan
      const k = sb.dataset.srt;
      if (st.sort === k) st.rev = !st.rev; else { st.sort = k; st.rev = false; }
      $('#sort').value = st.sort;
      savePref(); render();
      return;
    }
    if (lpFired) { lpFired = false; return; } // klik sesudah tekan lama
    const qk = e.target.closest('[data-q]');
    if (qk) { const it = items.get(qk.dataset.q); if (it) { pvList = quickL.filter((x) => items.has(x.id)); preview(it); } return; }
    const m = e.target.closest('[data-m]');
    if (m && !sel.size) { e.stopPropagation(); const it = items.get(m.dataset.m); if (it) menu(it); return; }
    const c = e.target.closest('[data-id]');
    if (!c) return;
    const it = items.get(c.dataset.id);
    if (!it) return;
    if (e.shiftKey && anchor) rangeSel(it);
    else if (sel.size || e.ctrlKey || e.metaKey) toggleSel(it);
    else openItem(it);
  });
  $('#out').addEventListener('keydown', (e) => {
    if (isLocked()) return;
    if ((e.key === 'Enter' || e.key === ' ') && e.target.dataset?.id) {
      e.preventDefault();
      const it = items.get(e.target.dataset.id);
      if (it) (sel.size || e.key === ' ' ? keepCardFocus(() => toggleSel(it)) : openItem(it));
    }
  });
  // Panah/Home/End berpindah antar kartu (seperti Google Drive, Dropbox, OneDrive di komputer). Di kisi, atas/bawah
  // pindah ke baris sebelah dengan posisi terdekat; di daftar, ke item sebelum/sesudahnya. Shift+panah ikut memilih.
  $('#out').addEventListener('keydown', (e) => {
    if (isLocked() || e.altKey || e.ctrlKey || e.metaKey || !ov.hidden || !$('#pv').hidden) return;
    if (!/^(Arrow(Up|Down|Left|Right)|Home|End)$/.test(e.key)) return;
    const c = e.target;
    if (!c?.dataset?.id || !c.closest('[data-sx]')) return;
    const all = [...$('#out').querySelectorAll('[data-sx] [data-id]')];
    const i = all.indexOf(c);
    if (i < 0) return;
    let t = null;
    if (e.key === 'Home') t = all[0];
    else if (e.key === 'End') t = all[all.length - 1];
    else if (e.key === 'ArrowLeft') t = all[i - 1];
    else if (e.key === 'ArrowRight') t = all[i + 1];
    else {
      const down = e.key === 'ArrowDown', r = c.getBoundingClientRect(), cx = r.left + r.width / 2;
      let row = null, best = Infinity;
      for (let k = i + (down ? 1 : -1), n = 0; k >= 0 && k < all.length && n < 400; k += down ? 1 : -1, n++) {
        const q = all[k].getBoundingClientRect();
        if (row === null) { if (down ? q.top > r.top + 2 : q.top < r.top - 2) row = q.top; else continue; }
        if (Math.abs(q.top - row) > 2) break;
        const d = Math.abs(q.left + q.width / 2 - cx);
        if (d < best) { best = d; t = all[k]; }
      }
    }
    if (!t) return;
    e.preventDefault();
    t.focus();
    if (e.shiftKey) {
      const it = items.get(t.dataset.id);
      if (!it) return;
      if (!sel.size) anchor = c.dataset.id; // mulai dari kartu tadi
      rangeSel(it);
      cardEl(it.id)?.focus(); // masuk mode pilih menggambar ulang daftar
    }
  });
  $('#crumbs').addEventListener('click', (e) => {
    const b = e.target.closest('[data-f]');
    if (!b) return;
    if (b.dataset.f === st.folder) { const f = items.get(st.folder); if (f && st.folder !== 'root') menu(f); return; }
    sel.clear();
    // Posisi folder yang lebih dalam dari tujuan tidak dipakai lagi; posisi tujuan dipulihkan seperti tombol kembali
    const ids = ['root', ...path(st.folder).map((x) => x.id)];
    for (const id of ids.slice(ids.indexOf(b.dataset.f) + 1)) scrollMem.delete(id);
    openBack(b.dataset.f);
  });
  $('#nav').addEventListener('click', (e) => {
    const b = e.target.closest('[data-t]');
    if (!b) return;
    sel.clear();
    scrollMem.clear();
    st.tab = b.dataset.t;
    if (st.tab === 'home') st.folder = 'root';
    // Tab Foto tidak menampilkan saringan jenis: saringan dari tab lain jangan ikut terbawa tanpa terlihat
    st.type = st.tab === 'photos' ? '' : typeFor(st.type, st.tab);
    st.when = '';
    st.q = ''; $('#q').value = ''; $('#qx').hidden = true;
    render(); scrollTo(0, 0);
  });
  $('#chips').addEventListener('scroll', chipEdges, { passive: true });
  addEventListener('resize', () => { chipEdges(); crumbEdge(); });
  $('#crumbs').addEventListener('scroll', crumbEdge, { passive: true });
  $('#chips').addEventListener('click', (e) => {
    if (e.target.closest('[data-inf]')) { st.inF = !st.inF; sel.clear(); render(); return; }
    const w = e.target.closest('[data-wh]');
    if (w) { st.when = st.when === w.dataset.wh ? '' : w.dataset.wh; sel.clear(); render(); return; }
    const b = e.target.closest('[data-ty]');
    if (!b) return;
    st.type = st.type === b.dataset.ty ? '' : b.dataset.ty;
    sel.clear();
    render();
  });
  $('#vw').onclick = () => { st.view = st.view === 'grid' ? 'list' : 'grid'; savePref(); render(); };
  $('#sort').onchange = (e) => { st.sort = e.target.value; st.rev = false; savePref(); render(); };
  $('#dir').onclick = () => { st.rev = !st.rev; savePref(); render(); };
  // Render ditunda sebentar selama mengetik (seperti Drive), supaya tiap huruf tidak menyusun ulang seluruh daftar
  let qT = 0;
  $('#q').oninput = (e) => {
    st.q = e.target.value; if (!st.q) dropQFilters(); $('#qx').hidden = !st.q; showQh();
    clearTimeout(qT);
    if (!st.q) render(); else qT = setTimeout(render, 140);
  };
  // ---------- riwayat pencarian (kotak cari kosong diketuk: kata kunci terakhir) ----------
  function rememberQ(q) { writeQ(addQuery(readQ(), q)); }
  function showQh() {
    const box = $('#qh');
    const L = readQ();
    const on = document.activeElement === $('#q') && !$('#q').value && L.length > 0;
    box.hidden = !on;
    if (!on) return;
    // Posisi tetap di bawah kotak cari (header memotong isi yang keluar dari batasnya)
    const r = root.querySelector('.srch').getBoundingClientRect();
    Object.assign(box.style, { top: `${Math.round(r.bottom + 6)}px`, left: `${Math.round(r.left)}px`, width: `${Math.round(r.width)}px` });
    box.innerHTML = `<div class="qhh"><span>Pencarian terakhir</span><button type="button" data-qc>Hapus semua</button></div>${L.map((q, i) => `<div class="qhr"><button type="button" class="qhq" data-qi="${i}">${ic('clock')}<span>${esc(q)}</span></button><button type="button" class="ib qhx" data-qd="${i}" aria-label="Hapus ${esc(q)} dari riwayat">${ic('close')}</button></div>`).join('')}`;
  }
  $('#q').addEventListener('focus', showQh);
  addEventListener('resize', () => { if (!$('#qh').hidden) showQh(); });
  addEventListener('scroll', () => { if (!$('#qh').hidden) showQh(); }, { passive: true });
  // Saat digulir: bilah atas diberi garis tipis, dan tombol Baru mengecil jadi ikon saja waktu menggulir ke bawah
  // (kembali lebar saat menggulir ke atas), supaya tidak menutupi isi seperti di Google Drive.
  let lastY = scrollY;
  addEventListener('scroll', () => {
    const y = scrollY;
    document.documentElement.classList.toggle('scrolled', y > 4);
    if (Math.abs(y - lastY) > 10) { $('#fab').classList.toggle('mini', y > lastY && y > 160); lastY = y; }
  }, { passive: true });
  $('#q').addEventListener('blur', () => setTimeout(() => { if (document.activeElement !== $('#q') && !$('#qh').contains(document.activeElement)) $('#qh').hidden = true; }, 150));
  $('#q').addEventListener('keydown', (e) => { if (e.key === 'Enter' && st.q.trim()) { rememberQ(st.q); $('#qh').hidden = true; e.target.blur(); } else if (e.key === 'Escape') {
    // Esc pertama menutup riwayat; Esc berikutnya mengosongkan pencarian (seperti Google Drive)
    if (!$('#qh').hidden) $('#qh').hidden = true;
    else if (st.q) { clearTimeout(qT); clearQ(); render(); }
  } });
  // pointerdown + preventDefault: kotak cari tidak kehilangan fokus sebelum klik terbaca
  $('#qh').addEventListener('pointerdown', (e) => { if (e.target.closest('button')) e.preventDefault(); });
  $('#qh').addEventListener('click', (e) => {
    const L = readQ();
    const q = e.target.closest('[data-qi]'), d = e.target.closest('[data-qd]');
    if (e.target.closest('[data-qc]')) { writeQ([]); $('#qh').hidden = true; return; }
    if (d) { L.splice(+d.dataset.qd, 1); writeQ(L); showQh(); return; }
    if (q && L[+q.dataset.qi] != null) {
      const v = L[+q.dataset.qi];
      $('#q').value = v; st.q = v; $('#qx').hidden = false; $('#qh').hidden = true;
      rememberQ(v);
      render();
    }
  });
  $('#qx').onclick = () => { st.q = ''; dropQFilters(); $('#q').value = ''; $('#qx').hidden = true; render(); };
  $('#rf').onclick = () => load();
  // Tarik ke bawah dari puncak daftar untuk menyinkronkan ulang (seperti Drive/Dropbox di HP)
  initPull(() => load(), (t) => isLocked() || !$('#ov').hidden || !$('#pv').hidden || sel.size > 0 || !!music?.isOpen()
    || !!document.querySelector('.setp:not([hidden]),.upd-ov,#lk') || !!t.closest?.('input,textarea,select,.quick,#crumbs,.chips,.up,.sheet,.dlg'));
  $('#qt').onclick = storage;
  // Kembali ke aplikasi setelah lama ditinggal: muat ulang supaya perubahan dari perangkat lain ikut tampil
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && Date.now() - srvAt > 60 * 1000) srvWatch();
    if (document.visibilityState === 'visible' && st.lastLoad && Date.now() - st.lastLoad > 3 * 60 * 1000 && !jobs.some(active) && !sel.size) load();
  });
  const askLogout = () => confirmD('Keluar dari akun?', 'File kamu tetap aman di Telegram. Kamu bisa masuk lagi kapan saja.', 'Keluar', () => { clearIndex(); onLogout(); });

  // ---------- akun & pengaturan ----------
  let prof = LS.get('awk_me');
  const paintAcc = () => { $('#acc').innerHTML = avatar(prof); };
  paintAcc();
  tg.me().then((m) => { if (m) { prof = m; LS.set('awk_me', m); paintAcc(); if (!$('#set').hidden) setPage.paint(); } }).catch(() => {});
  const setPage = mountSettings($('#set'), {
    me: () => prof,
    view: () => st.view,
    sort: () => st.sort,
    // Sama dengan halaman Penyimpanan: versi lama tidak dihitung sebagai file, ukurannya tetap masuk terpakai
    usage: () => {
      const all = [...items.values()];
      const r = summarize(all.filter((x) => !x.vh), alive);
      r.used += all.reduce((a, x) => a + (x.vh && x.k === 'file' ? x.s || 0 : 0), 0);
      return r;
    },
    setView: (v) => { st.view = v; savePref(); render(); },
    setSort: (s) => { st.sort = s; st.rev = false; $('#sort').value = s; savePref(); render(); },
    onPrefs: () => { wifiGuard(); pumpUp(); if (jobs.length) showJobs(); },
    openStorage: () => { closeSet(); storage(); },
    logout: askLogout,
    confirm: confirmD,
    toast,
    close: () => closeSet(),
    extras: () => extras.filter((x) => !x.show || x.show()).map((x) => ({ ...x, d: typeof x.d === 'function' ? x.d() : x.d })),
  });
  // Ringkasan di Pengaturan (Kunci aplikasi, Bagikan link, File offline, Cadangan galeri) ikut berubah
  // begitu dialognya ditutup dengan cara apa pun, bukan cuma tombol ✕.
  afterClose = () => { if (!$('#set').hidden) setPage.paint(); };
  let setRet = null;
  function openSet() {
    if ($('#set').hidden) setRet = document.activeElement;
    $('#set').hidden = false;
    setPage.show();
    $('#set').querySelector('[data-a=close]')?.focus();
  }
  function closeSet() {
    if ($('#set').hidden) return;
    $('#set').hidden = true;
    if (setRet?.isConnected && setRet.offsetParent !== null) setRet.focus?.();
    setRet = null;
  }
  $('#acc').onclick = () => {
    const A = [
      { i: 'gear', t: 'Pengaturan', f: openSet },
      { i: 'cloud', t: 'Penyimpanan', f: storage },
    ];
    if (matchMedia('(pointer:fine)').matches) A.push({ i: 'kbd', t: 'Pintasan keyboard', f: keysHelp });
    if (updateSupported) A.push({ i: 'refresh', t: 'Periksa pembaruan aplikasi', f: () => { toast('Memeriksa pembaruan…'); checkUpdate({ manual: true, notify: toast }); } });
    A.push({ i: 'logout', t: 'Keluar', bad: 1, f: askLogout });
    sheet('Akun', A, `<div class="accs">${avatar(prof, 'big')}<div><b>${esc(meName(prof))}</b><small>${esc(meSub(prof) || 'Masuk lewat Telegram')}</small></div></div>`);
  };
  $('#fab').onclick = () => sheet('Buat baru', [
    { i: 'newf', t: 'Folder', c: 'folder', f: newFolder },
    { i: 'upload', t: 'Upload file', c: 'up', f: () => pickFiles('') },
    { i: 'image', t: 'Foto & video', c: 'img', f: () => pickFiles('image/*,video/*') },
    ...(canFolder ? [{ i: 'move', t: 'Upload folder', c: 'fold', f: pickFolder }] : []),
    { i: 'text', t: 'Catatan', c: 'note', f: newNote },
    { i: 'scan', t: 'Pindai dokumen', c: 'scan', f: scanDoc },
    { i: 'link', t: 'Dari link', c: 'link', f: pindah },
  ], '', { tiles: true, head: '<h3>Buat baru</h3>' });
  gal = initGallery({
    ov, showOv, close: closeDlg, toast, tg, items, alive, pid, jobs, uploadFiles, folderPicker, render,
    invalidate: () => { treeC = null; }, pump: pumpUp, ready: () => !!st.lastLoad, onNet: netChanged,
    // Upload cadangan yang tertinggal: buka lagi file dari galeri, coba kirim lagi, atau buang dari daftar
    reopenJob: async (j) => {
      if (j.f || (j.st !== 'lost' && j.st !== 'bad')) return false;
      j.opening = true;
      let ok = false;
      try { ok = await reopenFor(j); } catch (e) { console.error(e); } finally { j.opening = false; }
      if (!ok) return false;
      j.st = 'wait';
      j.msg = '';
      j.cancelled = false;
      saveRecs();
      showSoon();
      return true;
    },
    retryJob: (j) => {
      if (!j.f || j.st !== 'bad') return false;
      j.st = 'wait';
      j.msg = '';
      saveRecs();
      showSoon();
      return true;
    },
    dropJob: (j) => {
      j.dropped = true; // dibuang galeri sendiri (file hilang/tak bisa diunggah), bukan dibatalkan pengguna
      endCancel(j);
      const i = jobs.indexOf(j);
      if (i >= 0) jobs.splice(i, 1);
      saveRecs();
      showSoon();
    },
  });
  extras.push({ key: 'share', i: 'link', t: 'Bagikan link', d: () => shareSummary(), open: () => shareSet() });
  extras.push({ key: 'lock', i: 'lock', t: 'Kunci aplikasi', d: () => lockSummary(), open: () => openLockSettings({ ov, showOv, close: closeDlg, toast }) });
  if (offlineSupported) extras.push({ key: 'offline', i: 'offline', t: 'File offline', d: () => (offlineList().length ? `${offlineList().length} file · ${fmt(offlineBytes())} di perangkat ini` : 'Simpan file supaya bisa dibuka tanpa internet'), open: () => offlineDlg() });
  if (gallerySupported) extras.push({ key: 'gallery', i: 'image', t: 'Cadangan galeri', d: () => gal.summary(), open: () => gal.open() });

  // ---------- mesin Telegram native (TDLib, APK) ----------
  // Dialog isian sekali jalan (kata sandi Telegram / kode), hasilnya Promise teks atau null kalau dibatalkan
  function askText({ title, text = '', type = 'text', ok = 'OK', err = '' }) {
    return new Promise((res) => {
      ov.className = 'ov c';
      const attrs = type === 'password' ? 'type="password" autocomplete="current-password"'
        : type === 'tel' ? 'type="tel" inputmode="tel" autocomplete="tel"'
          : type === 'code' ? 'inputmode="numeric" autocomplete="one-time-code"' : 'type="text"';
      ov.innerHTML = `<form class="dlg"><h3>${esc(title)}</h3>${text ? `<p>${esc(text)}</p>` : ''}<input id="dv" ${attrs} required>${err ? `<p class="err">${esc(err)}</p>` : ''}<div class="row"><button type="button" class="btn" id="dc">Batal</button><button class="btn p">${esc(ok)}</button></div></form>`;
      showOv();
      const i = $('#dv');
      i.focus();
      // Ditutup lewat Esc, tombol kembali, atau ketuk di luar = batal. Tanpa ini Promise-nya menggantung dan
      // dialog sandi mesin native tidak bisa dibuka lagi sampai app dimulai ulang.
      ov._onClose = () => res(null);
      $('#dc').onclick = () => { ov._onClose = null; close(); res(null); };
      ov.querySelector('form').onsubmit = (e) => { e.preventDefault(); const v = i.value.trim(); if (!v) return; ov._onClose = null; close(); res(v); };
    });
  }
  const chooseOne = (title, opts) => new Promise((res) => {
    sheet(title, opts.map(([k, t]) => ({ i: k === 'code' ? 'text' : 'refresh', t, f: () => res(k) })));
    ov._onClose = () => res(null); // ditutup tanpa memilih
  });
  if (tdSupported) {
    extras.push({ key: 'td', i: 'shield', t: 'Mesin Telegram native', d: () => tdSummary(), open: () => tdOpen() });
    tdBoot({ ask: askText, choose: chooseOne, toast, onChange: () => { if (!$('#set').hidden) setPage.paint(); } });
  }
  // Pemindahan dari link yang sedang jalan di server: tampil sebagai baris progres di atas daftar file,
  // supaya kelihatan tanpa membuka layar Pindah dari link. Diperbarui tiap 8 detik selama app terbuka.
  let srvT = 0;
  let srvAct = [];
  let srvPaintT = 0;
  let srvSub = null; // kabar terjemahan subtitle (tampil kalau tidak ada pemindahan yang jalan)
  let srvAt = 0;
  async function srvWatch() {
    clearTimeout(srvT);
    let act = [];
    try { act = (await tg.remote('listJobs')).filter((j) => j.st === 'antre' || j.st === 'jalan'); } catch {}
    srvAct = act;
    srvAt = Date.now();
    if (!act.length) { try { srvSub = subView(await tg.remote('subStatus')); } catch { srvSub = null; } }
    // Jadwal GitHub telat/terlewat padahal waktu tunggu batas unduhan sudah lewat: jalankan server sekarang
    resumeOverdue(act).then((ok) => { if (ok) toast('Melanjutkan pemindahan yang tertunda di server'); });
    srvPaint();
    const next = () => { srvT = setTimeout(() => (document.visibilityState === 'visible' ? srvWatch() : next()), act.length ? 4000 : 20000); };
    if (act.length || srvSub?.live) next();
  }
  // Tiap detik dari data terakhir, supaya angka bergerak di antara kabar dari server
  function srvPaint() {
    clearTimeout(srvPaintT);
    const act = srvAct;
    const el = $('#srv');
    if (!el) return;
    // Hanya di Drive Saya dan Terbaru; di Foto, Berbintang, Sampah, dan hasil pencarian kartunya cuma memakan tempat
    el.hidden = srvHide();
    if (!act.length) {
      const s = srvSub;
      if (!s?.live) { el.innerHTML = ''; return; }
      const p = s.pct == null ? '' : `${Math.round(s.pct * 100)}%`;
      el.innerHTML = `<div class="srvj"><div class="srh"><span class="srvi">${ic('text')}</span><b>Subtitle Indonesia</b>${p ? `<span class="srvp">${p}</span>` : ''}<button class="lnk">Lihat</button></div>`
        + `<small class="srvs">${esc(s.line)}</small>`
        + (p ? `<i class="srvbar"><u style="width:${Math.max(2, Math.round(s.pct * 100))}%"></u></i>` : '')
        + `<div class="srvf"><span>${esc(s.count)}</span><span>${esc(s.sub)}</span></div></div>`;
      el.querySelector('button').onclick = pindah;
      return;
    }
    act.sort((a, b) => (a.st === 'jalan' ? -1 : 1) - (b.st === 'jalan' ? -1 : 1) || (a.t || 0) - (b.t || 0));
    const j = act[0];
    const v = jobView(j);
    const pct = v.pct == null || j.st === 'antre' ? '' : ` · ${Math.round(v.pct * 100)}%`;
    const more = act.length > 1 ? ` · +${act.length - 1} lagi` : '';
    const bytes = j.bt ? `${fmt(Math.round((v.pct || 0) * j.bt))} dari ${fmt(j.bt)}` : '';
    // Kartu ringkas: judul + persen, satu baris status, bar, lalu ukuran dan sisa waktu
    const stat = [v.line, v.files, v.speed ? `${fmt(v.speed)}/dtk` : ''].filter(Boolean).join(' · ');
    const eta = etaText(v.eta);
    el.innerHTML = `<div class="srvj"><div class="srh"><span class="srvi">${ic('link')}</span><b>${esc(j.n)}<em>${esc(more)}</em></b>${pct ? `<span class="srvp">${Math.round(v.pct * 100)}%</span>` : ''}<button class="lnk">Lihat</button></div>`
      + `<small class="srvs">${esc(stat)}</small>`
      + (pct ? `<i class="srvbar"><u style="width:${Math.max(2, Math.round(v.pct * 100))}%"></u></i>` : '')
      + (bytes || eta ? `<div class="srvf"><span>${esc(bytes)}</span><span>${esc(eta)}</span></div>` : '') + '</div>';
    el.querySelector('button').onclick = pindah;
    if (j.st === 'jalan') srvPaintT = setTimeout(() => (document.visibilityState === 'visible' ? srvPaint() : null), 1000);
  }
  // Pindah dari link (Google Drive, Mega, dll) lewat server: tujuan = folder yang sedang dibuka
  function pindah() {
    const f = st.tab === 'home' && st.folder !== 'root' ? items.get(st.folder) : null;
    openPindah({ ov, showOv, close, toast, items: () => items.values(), folder: { id: f ? f.id : 'root', name: f ? f.n : 'Drive Saya' }, onDone: () => load(), onClose: srvWatch });
  }
  // Tombol kembali Android / browser: tutup lapisan paling atas dulu, lalu naik folder satu per satu.
  /** Buka folder induk `f` dan kembalikan posisi gulirnya seperti saat ditinggalkan. */
  function openBack(f) {
    st.folder = f;
    render();
    const m = scrollMem.get(f);
    scrollMem.delete(f);
    scrollTo(0, 0);
    if (m?.y) {
      win?.ensure(m.id);
      // Patokannya kartu folder tadi, bukan angka gulir: tinggi kartu di luar layar baru perkiraan. Kalau sudah tidak ada, pakai angkanya
      const back = () => { const c = cardEl(m.id); if (c) scrollBy(0, c.getBoundingClientRect().top - m.top); else { win?.reach(m.y); scrollTo(0, m.y); } };
      back();
      requestAnimationFrame(() => { back(); requestAnimationFrame(back); });
    }
  }
  const clearQ = () => { st.q = ''; dropQFilters(); $('#q').value = ''; $('#qx').hidden = true; };
  const gate = exitGate(2000);
  function goBack() {
    const step = backStep({
      lock: isLocked(), ask: !!document.querySelector('.lk-ask'),
      ov: !ov.hidden, mus: !!music?.isOpen(), set: !$('#set').hidden, pv: !$('#pv').hidden, jobs: !$('#up').hidden && !upMin,
      sel: sel.size, q: st.q, type: st.type, tab: st.tab, folder: st.folder, qh: !$('#qh').hidden,
    });
    if (step === 'qh') { $('#qh').hidden = true; $('#q').blur(); }
    else if (step === 'ask') document.querySelector('.lk-ask')?.remove();
    else if (step === 'ov') { if (!ov._guard?.()) close(); }
    else if (step === 'mus') music.back();
    else if (step === 'set') closeSet();
    else if (step === 'pv') closePv();
    else if (step === 'jobs') closeUp();
    else if (step === 'sel') clearSel();
    else if (step === 'q') { clearQ(); render(); }
    else if (step === 'type') { st.type = ''; render(); }
    else if (step === 'up') {
      const f = items.get(st.folder);
      openBack(f ? pid(f) : 'root');
    } else if (step === 'home') { st.tab = 'home'; st.folder = 'root'; clearQ(); render(); scrollTo(0, 0); }
    return step;
  }
  if (native) {
    // Dipanggil MainActivity.java. true = sudah ditangani; false = aplikasi boleh ditutup.
    window.awkBack = () => {
      const step = goBack();
      if (step === 'lock') return false; // terkunci: aplikasi ke latar, layar kunci tetap
      if (step !== 'exit') return true;
      if (gate(Date.now())) return false;
      toast(jobs.some(active) ? 'Tekan kembali sekali lagi untuk keluar. Transfer tetap jalan.' : 'Tekan kembali sekali lagi untuk keluar');
      return true;
    };
  } else {
    // Posisi gulir diatur aplikasi; tanpa ini browser menimpanya dan kembali dari folder selalu loncat ke atas
    try { history.scrollRestoration = 'manual'; } catch {}
    history.pushState({ awk: 1 }, '');
    window.addEventListener('popstate', () => {
      if (goBack() !== 'exit') history.pushState({ awk: 1 }, '');
      else history.back();
    });
  }

  // Catatan yang sedang ditulis (ov._guard) tidak ditimpa dialog file masuk: ditunda sampai ditutup
  // Pratinjau dan pemutar musik layar penuh berada di atas lapisan dialog: tutup dulu supaya pemilih folder terlihat
  onShared((files) => {
    if (shareReady && !ov._guard) {
      if (!$('#pv').hidden) closePv();
      if (music?.isOpen()) music.back();
      shareDlg(files);
    } else pendingShare.push(...files);
  });
  if (jobs.length) showJobs();
  scanOthers();
  load().then(() => { shareReady = true; if (pendingShare.length) shareDlg(pendingShare.splice(0)); });
}
