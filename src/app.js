import * as tg from './tg.js';
import { initStream, streamUrl } from './stream.js';
import { Capacitor } from '@capacitor/core';
import { saveItem, blobOf, pickDir } from './save.js';
import { loadIndex, saveIndex, dropThumbs } from './cache.js';
import { onShared, clearShared } from './share.js';
import { bgSet } from './bg.js';
import { esc, ic, kind, fmt, day } from './ui.js';

const LS = {
  get: (k) => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};

export function startDrive(root, { onLogout }) {
  const items = new Map();
  const pref = LS.get('awk_pref') || {};
  const st = { tab: 'home', folder: 'root', view: pref.view || 'grid', sort: pref.sort || 'name', q: '', loading: true };
  const savePref = () => LS.set('awk_pref', { view: st.view, sort: st.sort });
  let ready = false; // daftar dari Telegram sudah dimuat (bukan cuma dari cache)
  const sel = new Set(); // id item yang sedang dipilih
  let selAnchor = null;
  const native = Capacitor.isNativePlatform();
  const canDir = !native && 'webkitdirectory' in document.createElement('input');

  root.innerHTML = `
<div class="selbar" id="sb" hidden role="toolbar" aria-label="Item terpilih"></div>
<header><div class="wrap">
  <div class="top"><div class="logo">${ic('cloud')}</div><h1>Awanku Drive</h1>
    <button class="ib" id="rf" aria-label="Muat ulang">${ic('refresh')}</button>
    <button class="ib" id="lo" aria-label="Keluar">${ic('logout')}</button></div>
  <label class="srch">${ic('search')}<input id="q" type="search" placeholder="Cari di Drive" aria-label="Cari file">
    <button class="ib" id="qx" aria-label="Hapus pencarian" hidden>${ic('close')}</button></label>
  <div class="quota" id="qt">Memuat…</div>
</div></header>
<main class="wrap" id="main">
  <div class="bar2"><nav class="crumbs" id="crumbs" aria-label="Lokasi folder"></nav>
    <div class="tools"><select id="sort" aria-label="Urutkan"><option value="name">Nama</option><option value="date">Terbaru</option><option value="size">Ukuran</option></select>
    <button class="ib" id="vw"></button></div></div>
  <div id="msg"></div><div id="out"></div>
</main>
<nav class="nav" id="nav" aria-label="Menu utama">
  <button data-t="home">${ic('home')}Drive Saya</button>
  <button data-t="star">${ic('star')}Berbintang</button>
  <button data-t="recent">${ic('clock')}Terbaru</button>
  <button data-t="trash">${ic('trash')}Sampah</button>
</nav>
<button class="fab" id="fab">${ic('upload')}Baru</button>
<input type="file" id="fi" multiple hidden>
<input type="file" id="fd" webkitdirectory multiple hidden>
<div class="ov" id="ov" hidden></div>
<div class="pv" id="pv" hidden><div class="pvh"><button id="pvx" aria-label="Tutup">${ic('back')}</button><b id="pvn"></b>
  <button id="pvd" aria-label="Unduh">${ic('dl')}</button><button id="pvm" aria-label="Opsi lain">${ic('more')}</button></div><div class="pvb" id="pvb"></div>
  <button class="pvnav prev" id="pvp" aria-label="Sebelumnya" hidden>${ic('back')}</button><button class="pvnav next" id="pvnx" aria-label="Berikutnya" hidden>${ic('fwd')}</button></div>
<div class="up" id="up" hidden><div class="uph"><span id="uph"></span><button class="ib" id="upx" aria-label="Tutup daftar">${ic('close')}</button></div><div class="upl" id="upl"></div></div>
<div class="toast" id="toast" hidden></div>`;
  const $ = (s) => root.querySelector(s);
  $('#sort').value = st.sort;
  // desktop: tampilkan nav di atas sebagai tab
  if (matchMedia('(min-width:900px)').matches) {
    const nav = $('#nav');
    nav.style.cssText = 'display:flex;position:static;border:0;background:none;justify-content:flex-start;gap:4px;padding:8px 0 0';
    $('#main').prepend(nav);
    nav.querySelectorAll('button').forEach((b) => { b.style.cssText = 'flex:none;flex-direction:row;gap:8px;padding:0 14px;font-size:14px;border-radius:999px'; });
  }

  initStream();

  // ---------- helpers ----------
  const par = (it) => (it && it.p && it.p !== 'root' ? items.get(it.p) : null);
  const alive = (it) => { let x = it, n = 0; while (x && n++ < 64) { if (x.t) return false; x = par(x); } return true; };
  const desc = (id) => { const o = []; for (const it of items.values()) if (it.p === id) { o.push(it); if (it.k === 'folder') o.push(...desc(it.id)); } return o; };
  const path = (id) => { const o = []; let x = items.get(id), n = 0; while (x && n++ < 64) { o.unshift(x); x = par(x); } return o; };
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
    if (!needReady()) return;
    try { await fn(); persist(); render(); } catch (e) { console.error(e); toast(`${fail}: ${tg.errText(e)}`); }
  }
  /** Aksi yang butuh data dari Telegram baru boleh jalan setelah daftar selesai dimuat. */
  function needReady() {
    if (ready) return true;
    toast(st.loading ? 'Tunggu sebentar, Drive masih dimuat…' : 'Drive belum termuat. Ketuk tombol muat ulang.');
    return false;
  }
  const persist = () => { if (ready) saveIndex([...items.values()]); };

  // ---------- data ----------
  async function load() {
    if (st.loading && load.busy) return;
    load.busy = true;
    st.loading = true;
    // Tampilkan daftar terakhir dari cache dulu supaya tidak menunggu, lalu perbarui dari Telegram.
    let fromCache = false;
    if (!ready && !items.size) {
      const cached = await loadIndex();
      if (cached?.length && !items.size) { for (const it of cached) items.set(it.id, it); fromCache = true; }
    }
    if (fromCache) msg('Memperbarui daftar file…');
    render();
    try {
      const all = await tg.loadAll((n) => msg(`${fromCache || ready ? 'Memperbarui' : 'Memuat'}… ${n} item dibaca`));
      items.clear();
      for (const [k, v] of all) items.set(k, v);
      ready = true;
      msg('');
      persist();
    } catch (e) {
      msg('Gagal memuat isi Drive: ' + tg.errText(e), true);
    }
    st.loading = false;
    load.busy = false;
    for (const id of [...sel]) if (!items.has(id)) sel.delete(id);
    if (st.folder !== 'root' && !items.has(st.folder)) st.folder = 'root';
    render();
  }

  // ---------- render ----------
  function rows() {
    const q = st.q.trim().toLowerCase();
    let L = [...items.values()];
    if (q) L = L.filter((it) => alive(it) && it.n.toLowerCase().includes(q));
    else if (st.tab === 'home') L = L.filter((it) => alive(it) && (it.p || 'root') === st.folder);
    else if (st.tab === 'star') L = L.filter((it) => alive(it) && it.st);
    else if (st.tab === 'recent') return L.filter((it) => alive(it) && it.k === 'file').sort((a, b) => b.e - a.e).slice(0, 60);
    else if (st.tab === 'trash') L = L.filter((it) => it.t && !par(it)?.t);
    const by = { name: (a, b) => a.n.localeCompare(b.n, 'id', { numeric: true }), date: (a, b) => b.e - a.e, size: (a, b) => (b.s || 0) - (a.s || 0) }[st.sort];
    return L.sort((a, b) => (a.k === 'folder' ? 0 : 1) - (b.k === 'folder' ? 0 : 1) || by(a, b));
  }
  function card(it) {
    const k = kind(it);
    const on = sel.has(it.id);
    const chk = `<span class="chk" aria-hidden="true">${ic('check')}</span>`;
    const sub = it.k === 'folder' ? `Folder · ${day(it.e)}` : it.broken ? 'Upload belum selesai' : `${fmt(it.s)} · ${day(it.e)}`;
    const star = it.st ? ic('star', 'stari') : '';
    const more = `<button class="more" data-m="${esc(it.id)}" aria-label="Opsi ${esc(it.n)}">${ic('more')}</button>`;
    const a = `data-id="${esc(it.id)}" role="button" tabindex="0"${sel.size ? ` aria-pressed="${on}"` : ''}`;
    if (it.k === 'folder' && st.view === 'grid') return `<div class="card fold${on ? ' sel' : ''}" ${a}>${chk}${ic('folder')}<b>${esc(it.n)}</b>${star}${more}</div>`;
    const hasThumb = it.k === 'file' && it.hasThumb;
    return `<div class="card${it.broken ? ' broken' : ''}${on ? ' sel' : ''}" ${a}>${chk}<div class="thumb"${hasThumb ? ` data-th="${esc(it.id)}"` : ''}>${ic(it.broken ? 'warn' : k)}${k === 'video' && hasThumb ? `<span class="play">${ic('play')}</span>` : ''}</div>
      <div class="meta"><b>${esc(it.n)}</b><small>${esc(sub)}</small></div>${st.view === 'list' ? star : ''}${more}</div>`;
  }
  const EMPTY = {
    home: ['Folder ini masih kosong', 'Ketuk tombol Baru untuk mengunggah file atau membuat folder.'],
    star: ['Belum ada yang berbintang', 'Beri bintang pada file penting supaya gampang dicari.'],
    recent: ['Belum ada file', 'File yang baru diunggah atau diubah akan muncul di sini.'],
    trash: ['Sampah kosong', 'File yang dihapus masuk ke sini dulu sebelum dihapus permanen.'],
  };
  function render() {
    renderSel();
    root.querySelectorAll('#nav button').forEach((b) => (b.dataset.t === st.tab ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current')));
    const cr = $('#crumbs');
    if (st.q) cr.innerHTML = '<button>Hasil pencarian</button>';
    else if (st.tab === 'home') {
      cr.innerHTML = ['<button data-f="root">Drive Saya</button>', ...path(st.folder).map((x) => `<span>›</span><button data-f="${esc(x.id)}">${esc(x.n)}</button>`)].join('');
      cr.scrollLeft = cr.scrollWidth;
    } else cr.innerHTML = `<button>${{ star: 'Berbintang', recent: 'Terbaru', trash: 'Sampah' }[st.tab]}</button>`;
    $('#vw').innerHTML = ic(st.view === 'grid' ? 'list' : 'grid');
    $('#vw').setAttribute('aria-label', st.view === 'grid' ? 'Tampilan daftar' : 'Tampilan grid');
    $('#fab').hidden = !ready || st.tab === 'trash' || !!st.q || sel.size > 0;
    $('#main').classList.toggle('selecting', sel.size > 0);
    let used = 0, count = 0;
    for (const it of items.values()) if (it.k === 'file') { used += it.s || 0; count++; }
    $('#qt').textContent = `${fmt(used)} terpakai · ${count} file · kapasitas tanpa batas`;
    const out = $('#out');
    if (st.loading && !items.size) { out.innerHTML = '<div class="empty"><span class="spin" style="width:28px;height:28px"></span><h3>Memuat Drive…</h3></div>'; return; }
    const L = rows();
    let top = '';
    if (st.tab === 'trash' && L.length && !st.q) top = '<div class="note"><span>Isi sampah bisa dipulihkan atau dihapus permanen.</span><button class="btn" id="empt">Kosongkan</button></div>';
    if (!L.length) {
      out.innerHTML = top + `<div class="empty">${ic(st.q ? 'search' : st.tab === 'trash' ? 'trash' : 'cloud')}<h3>${st.q ? 'Tidak ditemukan' : EMPTY[st.tab][0]}</h3><div>${st.q ? 'Coba kata kunci lain.' : EMPTY[st.tab][1]}</div></div>`;
      return;
    }
    const F = L.filter((x) => x.k === 'folder'), Fi = L.filter((x) => x.k !== 'folder');
    out.innerHTML = top + (st.view === 'grid'
      ? (F.length ? `<div class="sec">Folder</div><div class="grid">${F.map(card).join('')}</div>` : '') + (Fi.length ? `<div class="sec">File</div><div class="grid">${Fi.map(card).join('')}</div>` : '')
      : `<div class="list">${L.map(card).join('')}</div>`);
    $('#empt')?.addEventListener('click', emptyTrash);
    if (ready) out.querySelectorAll('[data-th]').forEach((el) => thObs.observe(el));
  }
  const thObs = new IntersectionObserver((ents) => {
    for (const e of ents) {
      if (!e.isIntersecting) continue;
      thObs.unobserve(e.target);
      const it = items.get(e.target.dataset.th);
      if (!it) continue;
      tg.thumbUrl(it).then((u) => {
        if (u && e.target.isConnected) {
          const img = new Image(); img.alt = ''; img.src = u;
          e.target.prepend(img);
        }
      });
    }
  }, { rootMargin: '200px' });

  // ---------- overlays ----------
  const ov = $('#ov');
  const close = () => { ov.hidden = true; ov.innerHTML = ''; ov.className = 'ov'; };
  ov.addEventListener('click', (e) => { if (e.target === ov) close(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { if (!ov.hidden) close(); else if (!$('#pv').hidden) closePv(); } });
  function sheet(title, acts, extra = '') {
    ov.className = 'ov';
    ov.innerHTML = `<div class="sheet" role="dialog" aria-label="${esc(title)}"><div class="grab"></div><h3>${esc(title)}</h3>${extra}${acts.map((a, i) => `<button class="act${a.bad ? ' bad' : ''}" data-i="${i}">${ic(a.i)}${esc(a.t)}</button>`).join('')}</div>`;
    ov.hidden = false;
    ov.querySelectorAll('.act').forEach((b) => (b.onclick = () => { close(); acts[+b.dataset.i].f(); }));
  }
  function ask(title, val, ok, cb) {
    ov.className = 'ov c';
    ov.innerHTML = `<form class="dlg"><h3>${esc(title)}</h3><input id="dv" value="${esc(val)}" maxlength="200" required><div class="row"><button type="button" class="btn" id="dc">Batal</button><button class="btn p">${esc(ok)}</button></div></form>`;
    ov.hidden = false;
    const i = $('#dv');
    i.focus();
    const dot = val.lastIndexOf('.');
    i.setSelectionRange(0, dot > 0 ? dot : val.length);
    $('#dc').onclick = close;
    ov.querySelector('form').onsubmit = (e) => { e.preventDefault(); const v = i.value.trim(); if (!v) return; close(); cb(v); };
  }
  function confirmD(title, text, ok, cb) {
    ov.className = 'ov c';
    ov.innerHTML = `<div class="dlg"><h3>${esc(title)}</h3><p>${esc(text)}</p><div class="row"><button class="btn" id="dc">Batal</button><button class="btn d" id="dk">${esc(ok)}</button></div></div>`;
    ov.hidden = false;
    $('#dc').onclick = close;
    $('#dk').onclick = () => { close(); cb(); };
  }

  // ---------- actions ----------
  function openItem(it) {
    if (it.k === 'folder') {
      if (it.t) return menu(it);
      sel.clear();
      Object.assign(st, { tab: 'home', folder: it.id, q: '' });
      $('#q').value = ''; $('#qx').hidden = true;
      render(); scrollTo(0, 0);
      return;
    }
    if (it.broken) return menu(it);
    if (!needReady()) return;
    pvList = rows().filter((x) => x.k === 'file' && !x.broken);
    preview(it);
  }
  function menu(it) {
    if (it.t || it.broken) {
      const A = [];
      if (it.t) A.push({ i: 'restore', t: 'Pulihkan', f: () => restore(it) });
      if (it.broken && !it.t) A.push({ i: 'upload', t: 'Lanjutkan upload', f: () => resumeBroken(it) });
      A.push({ i: 'trash', t: 'Hapus permanen', bad: 1, f: () => confirmD('Hapus permanen?', `"${it.n}"${it.k === 'folder' ? ' beserta isinya' : ''} akan dihapus selamanya dari Telegram.`, 'Hapus', () => purge([it])) });
      return sheet(it.n, A);
    }
    const A = [{ i: 'open', t: 'Buka', f: () => openItem(it) }, { i: 'select', t: 'Pilih', f: () => toggleSel(it, false) }];
    if (it.k !== 'folder') A.push({ i: 'dl', t: 'Unduh ke perangkat', f: () => download(it) });
    A.push(
      { i: 'edit', t: 'Ganti nama', f: () => ask('Ganti nama', it.n, 'Simpan', (v) => act(() => tg.editMeta(it, { n: v }))) },
      { i: 'star', t: it.st ? 'Hapus bintang' : 'Beri bintang', f: () => act(() => tg.editMeta(it, { st: !it.st })) },
      { i: 'move', t: 'Pindahkan', f: () => moveDlg(it) },
      { i: 'info', t: 'Detail', f: () => details(it) },
      { i: 'trash', t: 'Pindahkan ke sampah', bad: 1, f: () => trash(it) },
    );
    sheet(it.n, A);
  }
  function details(it) {
    const loc = it.p && it.p !== 'root' ? path(it.p).map((x) => x.n).join(' / ') : '';
    const rowsD = [
      ['Jenis', it.k === 'folder' ? 'Folder' : it.m || 'File'],
      it.k === 'folder' ? ['Isi', `${desc(it.id).filter((x) => !x.t).length} item`] : ['Ukuran', fmt(it.s)],
      ...(it.k === 'file' && it.count > 1 ? [['Disimpan', `${it.count} bagian di Telegram`]] : []),
      ['Lokasi', 'Drive Saya' + (loc ? ' / ' + loc : '')],
      ['Dibuat', new Date(it.c || 0).toLocaleString('id-ID')],
      ['Diubah', new Date(it.e || 0).toLocaleString('id-ID')],
    ];
    sheet(it.n, [], `<dl class="info">${rowsD.map(([a, b]) => `<dt>${esc(a)}</dt><dd>${esc(b)}</dd>`).join('')}</dl>`);
  }
  function trash(it) {
    act(async () => {
      await tg.editMeta(it, { t: true });
      toast(`"${it.n}" dipindahkan ke sampah`, 'Urungkan', () => act(() => tg.editMeta(it, { t: false })));
    });
  }
  function restore(it) {
    const p = par(it);
    const patch = { t: false };
    if (it.p && it.p !== 'root' && (!p || !alive(p))) patch.p = 'root';
    act(async () => { await tg.editMeta(it, patch); toast(`"${it.n}" dipulihkan`); });
  }
  async function purge(list) {
    const all = [];
    for (const it of list) { all.push(it); if (it.k === 'folder') all.push(...desc(it.id)); }
    await act(async () => {
      await tg.deleteItems(all);
      all.forEach((it) => { items.delete(it.id); sel.delete(it.id); });
      dropThumbs(all.map((it) => it.id));
      toast(`${all.length} item dihapus permanen`);
    }, 'Gagal menghapus');
  }
  function emptyTrash() {
    const L = [...items.values()].filter((it) => it.t && !par(it)?.t);
    confirmD('Kosongkan sampah?', `${L.length} item akan dihapus selamanya dari Telegram.`, 'Kosongkan', () => purge(L));
  }
  function folderPicker({ title, exclude = new Set(), initial = 'root', ok, extra = '', onOk, onCancel }) {
    const F = [...items.values()].filter((x) => x.k === 'folder' && alive(x) && !exclude.has(x.id));
    const tree = [];
    const walk = (pid, d) => F.filter((x) => (x.p || 'root') === pid).sort((a, b) => a.n.localeCompare(b.n)).forEach((x) => { tree.push([x, d]); walk(x.id, d + 1); });
    walk('root', 1);
    let sel = items.has(initial) || initial === 'root' ? initial : 'root';
    ov.className = 'ov c';
    ov.innerHTML = `<div class="dlg"><h3>${esc(title)}</h3>${extra}<div class="tree">${[`<button data-f="root" style="padding-left:12px">${ic('folder')}Drive Saya</button>`, ...tree.map(([x, d]) => `<button data-f="${esc(x.id)}" style="padding-left:${12 + d * 18}px">${ic('folder')}${esc(x.n)}</button>`)].join('')}</div><div class="row"><button class="btn" id="dc">Batal</button><button class="btn p" id="dk">${esc(ok)}</button></div></div>`;
    ov.hidden = false;
    const mark = () => ov.querySelectorAll('.tree button').forEach((b) => b.setAttribute('aria-pressed', b.dataset.f === sel));
    mark();
    ov.querySelectorAll('.tree button').forEach((b) => (b.onclick = () => { sel = b.dataset.f; mark(); }));
    $('#dc').onclick = () => { close(); onCancel?.(); };
    $('#dk').onclick = () => { close(); onOk(sel); };
  }
  function moveDlg(it) {
    const exclude = new Set([it.id, ...(it.k === 'folder' ? desc(it.id).map((x) => x.id) : [])]);
    folderPicker({
      title: `Pindahkan "${it.n}"`, exclude, initial: it.p || 'root', ok: 'Pindahkan',
      onOk: (sel) => { if (sel !== (it.p || 'root')) act(async () => { await tg.editMeta(it, { p: sel }); toast('Dipindahkan'); }); },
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
  function newFolder() {
    const parent = st.tab === 'home' ? st.folder : 'root';
    ask('Folder baru', 'Folder tanpa judul', 'Buat', (v) => act(async () => { const f = await tg.createFolder(v, parent); items.set(f.id, f); }, 'Gagal membuat folder'));
  }

  // ---------- transfers (upload & unduh) ----------
  const jobs = [];
  let netWait = false;
  // Upload paralel: file kecil sampai 3 sekaligus; file besar (sudah kirim 3 potongan paralel) jalan sendiri.
  const SLOTS = 3;
  let slotsUsed = 0;
  const slotsOf = (j) => ((j.size || 0) > 20 * 1024 * 1024 ? SLOTS : 1);
  const JKEY = 'awk_jobs';
  const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const active = (j) => j.st === 'go' || j.st === 'wait';
  let upMin = false;
  tg.on('netWait', (v) => { netWait = v; showSoon(); });

  // Catatan upload yang belum selesai disimpan, supaya bisa dilanjutkan setelah app ditutup.
  function saveRecs() {
    const recs = jobs.filter((j) => j.type === 'up' && j.st !== 'ok' && j.st !== 'cancel')
      .map((j) => ({ jobId: j.jobId, name: j.name, size: j.size, dest: j.dest, resume: j.resume || null }));
    LS.set(JKEY, recs);
  }
  for (const r of LS.get(JKEY) || []) {
    jobs.push({ type: 'up', jobId: r.jobId, name: r.name, size: r.size, dest: r.dest, resume: r.resume, f: null, st: 'lost', p: r.resume ? (r.resume.piecesDone * 1950 * 1024 * 1024) / r.size : 0 });
  }

  function showJobs() {
    const run = jobs.filter(active);
    const left = jobs.filter((j) => j.st === 'bad' || j.st === 'lost').length;
    $('#uph').textContent = run.length ? (netWait ? 'Menunggu koneksi internet…' : `${run.length} proses berjalan…`) : left ? `${left} belum selesai` : 'Selesai';
    $('#upl').innerHTML = jobs.map((j, i) => {
      const head = `${ic(j.type === 'up' ? 'upload' : 'dl')}<b>${esc(j.name)}</b>`;
      if (active(j)) {
        return `<div>${head}<div class="pb"><i style="width:${(j.p * 100).toFixed(1)}%"></i></div><em>${j.st === 'wait' ? 'Menunggu giliran' : `${Math.floor(j.p * 100)}% · ${fmt(j.p * j.size)} / ${fmt(j.size)}`}</em><button class="ib" data-c="${i}" aria-label="Batalkan">${ic('close')}</button></div>`;
      }
      if (j.st === 'bad' || j.st === 'lost') {
        const why = j.st === 'lost' ? 'Terputus. Pilih file yang sama untuk melanjutkan.' : j.msg;
        return `<div>${head}<em class="bad">${esc(why)}</em><span class="acts"><button class="btn" data-r="${i}">${j.f ? 'Coba lagi' : 'Lanjutkan'}</button><button class="ib" data-x="${i}" aria-label="Hapus dari daftar">${ic('close')}</button></span></div>`;
      }
      return `<div>${head}<em class="${j.st === 'ok' ? 'ok' : ''}">${esc(j.msg || '')}</em></div>`;
    }).join('');
    $('#up').hidden = !jobs.length;
    $('#upl').hidden = upMin;
    $('#upx').innerHTML = ic(upMin ? 'more' : 'close');
    $('#upx').setAttribute('aria-label', upMin ? 'Tampilkan daftar' : 'Tutup daftar');
    if (upMin) $('#upx').onclick = () => { upMin = false; showJobs(); };
    else $('#upx').onclick = closeUp;
    // notifikasi + layanan latar Android
    if (run.length) {
      const tot = run.reduce((a, j) => a + (j.size || 0), 0);
      const done = run.reduce((a, j) => a + j.p * (j.size || 0), 0);
      const pct = tot ? Math.floor((done / tot) * 100) : -1;
      const cur = run.find((j) => j.st === 'go') || run[0];
      const ups = run.filter((j) => j.type === 'up').length;
      bgSet(true, {
        title: netWait ? 'Menunggu koneksi internet…' : ups ? `Mengunggah ${ups} file` : `Mengunduh ${run.length} file`,
        text: `${cur.name} · ${pct}%`,
        progress: pct,
      });
    } else bgSet(false);
  }
  let showT = 0;
  const showSoon = () => { if (!showT) showT = setTimeout(() => { showT = 0; showJobs(); }, 300); };

  let pickFor = null; // job yang menunggu dipilihkan file untuk dilanjutkan
  function askFile(j) {
    pickFor = j;
    $('#fi').accept = '';
    $('#fi').click();
  }
  $('#upl').addEventListener('click', (e) => {
    const c = e.target.closest('[data-c]');
    const r = e.target.closest('[data-r]');
    const x = e.target.closest('[data-x]');
    if (c) {
      const j = jobs[+c.dataset.c];
      if (!j) return;
      if (j.type === 'dl') return j.ac.abort();
      j.cancelled = true;
      if (j.st === 'wait') { j.st = 'cancel'; j.msg = 'Dibatalkan'; saveRecs(); showJobs(); }
      else tg.cancelUpload(j.jobId);
    } else if (r) {
      const j = jobs[+r.dataset.r];
      if (!j) return;
      if (j.f) { j.st = 'wait'; j.cancelled = false; j.msg = ''; showJobs(); pumpUp(); }
      else askFile(j);
    } else if (x) {
      const j = jobs[+x.dataset.x];
      if (!j) return;
      jobs.splice(+x.dataset.x, 1);
      if (j.f?.shared) clearShared([j.f]);
      saveRecs();
      showJobs();
      if (j.resume?.piecesDone) toast('Bagian yang sudah terkirim ada di Drive sebagai "Upload belum selesai". Hapus dari menunya kalau tidak dipakai.');
    }
  });
  // Tombol X: buang yang sudah selesai; kalau masih ada yang belum selesai, kecilkan panel.
  function closeUp() {
    for (let i = jobs.length - 1; i >= 0; i--) if (jobs[i].st === 'ok' || jobs[i].st === 'cancel') jobs.splice(i, 1);
    upMin = jobs.length > 0;
    showJobs();
  }
  $('#uph').onclick = () => { upMin = !upMin; showJobs(); };

  const curDest = () => (st.tab === 'home' && !st.q ? st.folder : 'root');
  function uploadFiles(files, dest = curDest()) {
    enqueue(files.map((f) => [f, dest]));
  }
  function enqueue(pairs) {
    if (!pairs.length) return;
    if (!needReady()) { pairs.forEach(([f]) => f.shared && clearShared([f])); return; }
    upMin = false;
    for (const [f, dest] of pairs) jobs.push({ type: 'up', jobId: newId(), f, name: f.name, size: f.size, dest, st: 'wait', p: 0, resume: null });
    saveRecs();
    showJobs();
    pumpUp();
  }
  /** Upload isi folder (pairs: [File, "folder/sub/nama.ext"]), struktur foldernya ikut dibuat. */
  async function uploadTree(pairs, dest = curDest()) {
    if (!pairs.length || !needReady()) return;
    const made = new Map();
    const ensure = async (dir) => {
      if (!dir) return dest;
      if (made.has(dir)) return made.get(dir);
      const i = dir.lastIndexOf('/');
      const parent = await ensure(i < 0 ? '' : dir.slice(0, i));
      const name = dir.slice(i + 1);
      let f = [...items.values()].find((x) => x.k === 'folder' && !x.t && (x.p || 'root') === parent && x.n === name);
      if (!f) { f = await tg.createFolder(name, parent); items.set(f.id, f); }
      made.set(dir, f.id);
      return f.id;
    };
    const out = [];
    try {
      for (const [file, rel] of pairs) {
        const k = rel.lastIndexOf('/');
        msg(`Menyiapkan folder… (${out.length + 1}/${pairs.length})`);
        out.push([file, await ensure(k > 0 ? rel.slice(0, k) : '')]);
      }
    } catch (e) {
      console.error(e);
      toast('Gagal membuat folder: ' + tg.errText(e));
    }
    msg('');
    persist();
    render();
    enqueue(out);
  }
  /** Kumpulkan file dari folder yang di-drag ke jendela (desktop). */
  async function entriesToPairs(entries) {
    const out = [];
    const walk = async (en, base) => {
      if (en.isFile) {
        const f = await new Promise((res, rej) => en.file(res, rej));
        out.push([f, base + f.name]);
      } else if (en.isDirectory) {
        const r = en.createReader();
        for (;;) {
          const batch = await new Promise((res, rej) => r.readEntries(res, rej));
          if (!batch.length) break;
          for (const c of batch) await walk(c, `${base}${en.name}/`);
        }
      }
    };
    for (const en of entries) await walk(en, '');
    return out;
  }
  function resumeBroken(it) {
    let j = jobs.find((x) => x.type === 'up' && x.resume?.itemId === it.id);
    if (!j) {
      j = { type: 'up', jobId: newId(), name: it.n, size: it.s, dest: it.p, st: 'lost', p: 0, f: null, resume: { itemId: it.id, cr: it.c, piecesDone: 0, cur: null } };
      jobs.push(j);
      saveRecs();
      showJobs();
    }
    if (j.f) { j.st = 'wait'; pumpUp(); showJobs(); }
    else askFile(j);
  }
  function pumpUp() {
    for (;;) {
      const j = jobs.find((x) => x.type === 'up' && x.st === 'wait');
      if (!j) return;
      const need = slotsOf(j);
      if (slotsUsed + need > SLOTS) return; // tunggu giliran (urutan tetap)
      slotsUsed += need;
      j.st = 'go';
      j.msg = '';
      runUp(j).finally(() => { slotsUsed -= need; pumpUp(); });
    }
  }
  async function runUp(j) {
    showJobs();
    try {
      const it = await tg.uploadFile(j.f, j.dest, {
        jobId: j.jobId,
        resume: j.resume,
        onProg: (p) => { j.p = p; showSoon(); },
        onState: (s) => { j.resume = s; saveRecs(); },
      });
      items.set(it.id, it);
      j.st = 'ok';
      j.msg = `${fmt(j.size)}${it.count > 1 ? ` · ${it.count} bagian` : ''}`;
      j.resume = null;
      persist();
      render();
    } catch (e) {
      console.error(e);
      if (j.cancelled || e.message === 'CANCELLED') {
        j.st = 'cancel';
        j.msg = 'Dibatalkan';
        if (j.resume?.piecesDone) load();
        j.resume = null;
      } else {
        j.st = 'bad';
        j.msg = `${tg.errText(e)}. Bisa dilanjutkan.`;
      }
    }
    if (j.st !== 'bad') {
      if (j.f?.shared) clearShared([j.f]);
      j.f = null;
    }
    saveRecs();
    showJobs();
  }
  // Sinyal kembali: lanjutkan otomatis upload yang gagal karena koneksi
  window.addEventListener('online', () => {
    let any = false;
    for (const j of jobs) if (j.type === 'up' && j.st === 'bad' && j.f) { j.st = 'wait'; any = true; }
    if (any) { showJobs(); pumpUp(); }
  });
  async function download(it, dir) {
    if (!needReady()) return;
    const j = { type: 'dl', name: it.n, size: it.s, st: 'go', p: 0, ac: new AbortController() };
    jobs.push(j);
    showJobs();
    try {
      const where = await saveItem(it, (p) => { j.p = p; showSoon(); }, j.ac.signal, dir);
      j.st = 'ok';
      j.msg = `Tersimpan di ${where}`;
    } catch (e) {
      j.st = 'cancel';
      j.msg = e.message === 'CANCELLED' ? 'Dibatalkan' : tg.errText(e);
    }
    showJobs();
  }
  $('#fi').onchange = (e) => {
    const files = [...e.target.files];
    e.target.value = '';
    if (pickFor) {
      const j = pickFor;
      pickFor = null;
      const f = files[0];
      if (!f) return;
      if (f.size !== j.size) { toast(`File berbeda: ukurannya harus ${fmt(j.size)} seperti "${j.name}"`); return; }
      j.f = f;
      j.st = 'wait';
      j.cancelled = false;
      showJobs();
      pumpUp();
      return;
    }
    uploadFiles(files);
  };
  $('#fd').onchange = (e) => {
    const files = [...e.target.files];
    e.target.value = '';
    uploadTree(files.map((f) => [f, f.webkitRelativePath || f.name]));
  };
  const main = $('#main');
  main.addEventListener('dragover', (e) => { e.preventDefault(); main.classList.add('drop'); });
  main.addEventListener('dragleave', () => main.classList.remove('drop'));
  main.addEventListener('drop', (e) => {
    e.preventDefault();
    main.classList.remove('drop');
    const dt = e.dataTransfer;
    if (!dt) return;
    // folder yang di-drag: baca isinya (entry harus diambil sekarang, sebelum await)
    const entries = [...(dt.items || [])].map((x) => x.webkitGetAsEntry?.()).filter(Boolean);
    if (entries.some((en) => en.isDirectory)) {
      const dest = curDest();
      entriesToPairs(entries).then((pairs) => uploadTree(pairs, dest)).catch((err) => toast('Gagal membaca folder: ' + (err?.message || err)));
    } else if (dt.files?.length) uploadFiles([...dt.files]);
  });
  window.addEventListener('beforeunload', (e) => { if (jobs.some(active)) { e.preventDefault(); e.returnValue = ''; } });

  // ---------- preview ----------
  let cur = null;
  let pvAbort = null;
  let pvList = []; // file lain di daftar yang sama, untuk tombol sebelumnya/berikutnya
  function clearPv() {
    pvAbort?.abort();
    const b = $('#pvb');
    b.querySelectorAll('video,audio').forEach((m) => { m.pause(); m.removeAttribute('src'); m.load(); });
    b.querySelectorAll('img,iframe').forEach((m) => m.src.startsWith('blob:') && URL.revokeObjectURL(m.src));
    b.innerHTML = '';
  }
  function pvStep(d) {
    const i = pvList.findIndex((x) => x.id === cur?.id);
    const nx = pvList[i + d];
    if (i >= 0 && nx) preview(nx);
  }
  async function preview(it) {
    clearPv();
    cur = it;
    pvAbort = new AbortController();
    const sig = pvAbort.signal;
    $('#pvn').textContent = it.n;
    const b = $('#pvb');
    const k = kind(it);
    $('#pv').hidden = false;
    const pi = pvList.findIndex((x) => x.id === it.id);
    $('#pvp').hidden = pi <= 0;
    $('#pvnx').hidden = pi < 0 || pi >= pvList.length - 1;
    const fallback = (why) => {
      b.innerHTML = `<div class="nopv">${ic(k)}<p>${esc(why)}</p><button class="btn p" id="pvd2">Unduh ke perangkat</button></div>`;
      $('#pvd2').onclick = () => download(it);
    };
    if (k === 'video' || k === 'audio') {
      const url = await streamUrl(it);
      if (cur !== it) return;
      if (!url) return fallback('Streaming belum siap di perangkat ini. Coba buka ulang aplikasinya.');
      b.innerHTML = k === 'video'
        ? `<video src="${esc(url)}" controls autoplay playsinline preload="metadata"></video>`
        : `<div class="nopv">${ic('audio')}<p>${esc(it.n)}</p><audio src="${esc(url)}" controls autoplay></audio></div>`;
      b.querySelector('video,audio').addEventListener('error', () => {
        if (cur === it) fallback('Format ini belum bisa diputar di pemutar bawaan perangkat ini. Unduh lalu putar pakai aplikasi lain (misalnya VLC atau MX Player).');
      });
      return;
    }
    if (['image', 'pdf', 'text'].includes(k)) {
      if (it.s > 150 * 1024 * 1024) return fallback('File terlalu besar untuk dipratinjau.');
      b.innerHTML = '<div class="nopv"><span class="spin" style="width:28px;height:28px"></span><p>Memuat…</p></div>';
      try {
        const blob = await blobOf(it, sig);
        if (cur !== it) return;
        if (k === 'text') {
          let t = await blob.text();
          if (t.length > 400000) t = t.slice(0, 400000) + '\n\n… (dipotong)';
          b.innerHTML = '<pre></pre>';
          b.querySelector('pre').textContent = t;
        } else {
          const u = URL.createObjectURL(blob);
          b.innerHTML = k === 'image' ? `<img src="${u}" alt="${esc(it.n)}">` : `<iframe src="${u}" title="${esc(it.n)}"></iframe>`;
          if (k === 'pdf') b.querySelector('iframe').addEventListener('error', () => fallback('PDF tidak bisa ditampilkan di sini.'));
        }
      } catch (e) {
        if (cur === it && e.message !== 'CANCELLED') fallback('Gagal memuat: ' + tg.errText(e));
      }
      return;
    }
    fallback('Pratinjau tidak tersedia untuk jenis file ini.');
  }
  function closePv() {
    clearPv();
    $('#pv').hidden = true;
    cur = null;
  }
  $('#pvp').onclick = () => pvStep(-1);
  $('#pvnx').onclick = () => pvStep(1);
  // geser kiri/kanan di layar sentuh (kecuali di video/audio, supaya tidak bentrok dengan seek)
  let sw = null;
  $('#pvb').addEventListener('touchstart', (e) => { sw = e.target.closest('video,audio') || e.touches.length > 1 ? null : { x: e.touches[0].clientX, y: e.touches[0].clientY }; }, { passive: true });
  $('#pvb').addEventListener('touchend', (e) => {
    if (!sw) return;
    const t = e.changedTouches[0];
    const dx = t.clientX - sw.x, dy = t.clientY - sw.y;
    sw = null;
    if (Math.abs(dx) > 60 && Math.abs(dy) < 50) pvStep(dx < 0 ? 1 : -1);
  }, { passive: true });
  $('#pvx').onclick = closePv;
  $('#pvd').onclick = () => cur && download(cur);
  $('#pvm').onclick = () => { if (cur) { const c = cur; closePv(); menu(c); } };

  // ---------- pilih banyak ----------
  function toggleSel(it, range) {
    if (range && selAnchor && sel.size) {
      const L = rows();
      const a = L.findIndex((x) => x.id === selAnchor), b = L.findIndex((x) => x.id === it.id);
      if (a >= 0 && b >= 0) { for (let i = Math.min(a, b); i <= Math.max(a, b); i++) sel.add(L[i].id); render(); return; }
    }
    if (sel.has(it.id)) sel.delete(it.id); else sel.add(it.id);
    selAnchor = it.id;
    render();
  }
  function clearSel() { if (!sel.size) return; sel.clear(); selAnchor = null; render(); }
  const selItems = () => [...sel].map((id) => items.get(id)).filter(Boolean);
  function renderSel() {
    const bar = $('#sb');
    if (!sel.size) { bar.hidden = true; bar.innerHTML = ''; return; }
    const L = selItems();
    const trashTab = st.tab === 'trash' && !st.q;
    const allStar = L.every((x) => x.st);
    const B = (id, icon, label, cls = '') => `<button class="ib${cls}" id="${id}" aria-label="${label}" title="${label}">${ic(icon)}</button>`;
    bar.innerHTML = `<div class="wrap">${B('sbx', 'close', 'Batal pilih')}<b>${L.length} dipilih</b>${B('sba', 'selall', 'Pilih semua')}` +
      (trashTab
        ? B('sbr', 'restore', 'Pulihkan') + B('sbd', 'trash', 'Hapus permanen', ' bad')
        : B('sbs', allStar ? 'unstar' : 'star', allStar ? 'Hapus bintang' : 'Beri bintang') + B('sbm', 'move', 'Pindahkan') +
          (L.some((x) => x.k === 'file' && !x.broken) ? B('sbl', 'dl', 'Unduh') : '') + B('sbt', 'trash', 'Pindahkan ke sampah')) + '</div>';
    bar.hidden = false;
    const on = (id, f) => bar.querySelector('#' + id)?.addEventListener('click', f);
    on('sbx', clearSel);
    on('sba', () => { rows().forEach((x) => sel.add(x.id)); render(); });
    on('sbs', () => bulk(L, allStar ? 'Menghapus bintang' : 'Memberi bintang', (it) => tg.editMeta(it, { st: !allStar })));
    on('sbm', () => bulkMove(L));
    on('sbl', () => bulkDownload(L));
    on('sbt', () => bulkTrash(L));
    on('sbr', () => bulk(L, 'Memulihkan', (it) => {
      const p = par(it);
      return tg.editMeta(it, it.p && it.p !== 'root' && (!p || !alive(p)) ? { t: false, p: 'root' } : { t: false });
    }, (n) => `${n} item dipulihkan`));
    on('sbd', () => confirmD('Hapus permanen?', `${L.length} item akan dihapus selamanya dari Telegram.`, 'Hapus', () => { clearSel(); purge(L); }));
  }
  /** Jalankan fn untuk tiap item satu per satu, dengan keterangan progres. */
  async function bulk(L, label, fn, done) {
    if (!needReady()) return 0;
    let n = 0, fail = 0, lastErr = null;
    for (const it of L) {
      msg(`${label}… ${++n}/${L.length}`);
      try { await fn(it); } catch (e) { fail++; lastErr = e; console.error(e); }
    }
    msg('');
    sel.clear();
    persist();
    render();
    if (fail) toast(`${fail} item gagal: ${tg.errText(lastErr)}`);
    else if (done) toast(done(L.length));
    return L.length - fail;
  }
  async function bulkTrash(L) {
    const ok = await bulk(L, 'Memindahkan ke sampah', (it) => tg.editMeta(it, { t: true }));
    if (ok) toast(`${ok} item dipindahkan ke sampah`, 'Urungkan', () => bulk(L.filter((x) => x.t), 'Mengurungkan', (it) => tg.editMeta(it, { t: false })));
  }
  function bulkMove(L) {
    const exclude = new Set();
    for (const it of L) if (it.k === 'folder') { exclude.add(it.id); desc(it.id).forEach((x) => exclude.add(x.id)); }
    folderPicker({
      title: `Pindahkan ${L.length} item`, exclude, initial: st.tab === 'home' ? st.folder : 'root', ok: 'Pindahkan',
      onOk: (dest) => bulk(L.filter((it) => (it.p || 'root') !== dest), 'Memindahkan', (it) => tg.editMeta(it, { p: dest }), (n) => `${n} item dipindahkan`),
    });
  }
  async function bulkDownload(L) {
    const files = L.filter((x) => x.k === 'file' && !x.broken);
    if (!files.length || !needReady()) return;
    let dir = null;
    if (files.length > 1) {
      try { dir = await pickDir(); } catch { return; }
    }
    if (L.some((x) => x.k === 'folder')) toast('Folder dilewati, yang diunduh hanya file');
    clearSel();
    for (const it of files) await download(it, dir);
  }

  // ---------- events ----------
  $('#out').addEventListener('click', (e) => {
    const m = e.target.closest('[data-m]');
    if (m) { e.stopPropagation(); const it = items.get(m.dataset.m); if (it) menu(it); return; }
    const c = e.target.closest('[data-id]');
    if (!c) return;
    const it = items.get(c.dataset.id);
    if (!it) return;
    if (longFired) { longFired = false; return; }
    if (sel.size || e.ctrlKey || e.metaKey || e.shiftKey) { e.preventDefault(); toggleSel(it, e.shiftKey); return; }
    openItem(it);
  });
  // tekan lama (HP) untuk mulai memilih
  let longT = 0, longFired = false, longAt = null;
  const cancelLong = () => { clearTimeout(longT); longT = 0; };
  $('#out').addEventListener('pointerdown', (e) => {
    longFired = false;
    if (e.pointerType === 'mouse' || e.target.closest('[data-m]')) return;
    const c = e.target.closest('[data-id]');
    if (!c) return;
    longAt = { x: e.clientX, y: e.clientY };
    longT = setTimeout(() => {
      longT = 0;
      const it = items.get(c.dataset.id);
      if (!it) return;
      longFired = true;
      navigator.vibrate?.(15);
      if (!sel.has(it.id)) toggleSel(it, false);
    }, 480);
  });
  $('#out').addEventListener('pointermove', (e) => { if (longT && longAt && Math.hypot(e.clientX - longAt.x, e.clientY - longAt.y) > 10) cancelLong(); });
  ['pointerup', 'pointercancel'].forEach((n) => $('#out').addEventListener(n, cancelLong, { passive: true }));
  window.addEventListener('scroll', cancelLong, { passive: true });
  $('#out').addEventListener('contextmenu', (e) => {
    const c = e.target.closest('[data-id]');
    if (!c) return;
    e.preventDefault();
    // klik kanan (mouse) membuka menu item; di layar sentuh tekan lama sudah ditangani di atas
    if (!longFired && !longT) { const it = items.get(c.dataset.id); if (it) menu(it); }
  });
  $('#out').addEventListener('keydown', (e) => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target.dataset?.id) {
      e.preventDefault();
      const it = items.get(e.target.dataset.id);
      if (it) (sel.size || e.key === ' ' ? toggleSel(it, e.shiftKey) : openItem(it));
    }
  });
  // pintasan keyboard (desktop)
  document.addEventListener('keydown', (e) => {
    if (!ov.hidden || /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName)) return;
    if (!$('#pv').hidden) {
      if (/^(VIDEO|AUDIO)$/.test(e.target.tagName)) return;
      if (e.key === 'ArrowRight') pvStep(1); else if (e.key === 'ArrowLeft') pvStep(-1);
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') { e.preventDefault(); rows().forEach((x) => sel.add(x.id)); render(); }
    else if (e.key === 'Escape' && sel.size) clearSel();
    else if (e.key === 'Delete' && sel.size && st.tab !== 'trash') bulkTrash(selItems());
  });
  $('#crumbs').addEventListener('click', (e) => { const b = e.target.closest('[data-f]'); if (b) { sel.clear(); st.folder = b.dataset.f; render(); } });
  $('#nav').addEventListener('click', (e) => {
    const b = e.target.closest('[data-t]');
    if (!b) return;
    st.tab = b.dataset.t;
    sel.clear();
    if (st.tab === 'home') st.folder = 'root';
    st.q = ''; $('#q').value = ''; $('#qx').hidden = true;
    render(); scrollTo(0, 0);
  });
  $('#vw').onclick = () => { st.view = st.view === 'grid' ? 'list' : 'grid'; savePref(); render(); };
  $('#sort').onchange = (e) => { st.sort = e.target.value; savePref(); render(); };
  $('#q').oninput = (e) => { st.q = e.target.value; sel.clear(); $('#qx').hidden = !st.q; render(); };
  $('#qx').onclick = () => { st.q = ''; $('#q').value = ''; $('#qx').hidden = true; render(); };
  $('#rf').onclick = load;
  $('#lo').onclick = () => confirmD('Keluar dari akun?', 'File kamu tetap aman di Telegram. Kamu bisa masuk lagi kapan saja.', 'Keluar', onLogout);
  $('#fab').onclick = () => sheet('Buat baru', [
    { i: 'newf', t: 'Folder baru', f: newFolder },
    { i: 'upload', t: 'Upload file', f: () => { $('#fi').accept = ''; $('#fi').click(); } },
    { i: 'image', t: 'Upload foto atau video', f: () => { $('#fi').accept = 'image/*,video/*'; $('#fi').click(); } },
    ...(canDir ? [{ i: 'folderup', t: 'Upload folder', f: () => $('#fd').click() }] : []),
  ]);
  // Tombol kembali Android / browser: tutup pratinjau, lalu naik folder
  history.pushState({ awk: 1 }, '');
  window.addEventListener('popstate', () => {
    let handled = true;
    if (!$('#pv').hidden) closePv();
    else if (!ov.hidden) close();
    else if (sel.size) clearSel();
    else if (st.q) { st.q = ''; $('#q').value = ''; render(); }
    else if (st.tab === 'home' && st.folder !== 'root') { st.folder = items.get(st.folder)?.p || 'root'; render(); }
    else if (st.tab !== 'home') { st.tab = 'home'; st.folder = 'root'; render(); }
    else handled = false;
    if (handled) history.pushState({ awk: 1 }, '');
    else history.back();
  });

  let shareReady = false;
  const pendingShare = [];
  onShared((files) => { if (shareReady) shareDlg(files); else pendingShare.push(...files); });
  if (jobs.length) showJobs();
  load().then(() => { shareReady = true; if (pendingShare.length) shareDlg(pendingShare.splice(0)); });
}
