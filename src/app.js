import * as tg from './tg.js';
import { initStream, streamUrl } from './stream.js';
import { saveItem, blobOf } from './save.js';
import { onShared, clearShared } from './share.js';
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

  root.innerHTML = `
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
<div class="ov" id="ov" hidden></div>
<div class="pv" id="pv" hidden><div class="pvh"><button id="pvx" aria-label="Tutup">${ic('back')}</button><b id="pvn"></b>
  <button id="pvd" aria-label="Unduh">${ic('dl')}</button><button id="pvm" aria-label="Opsi lain">${ic('more')}</button></div><div class="pvb" id="pvb"></div></div>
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

  initStream((id) => items.get(id));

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
    try { await fn(); render(); } catch (e) { console.error(e); toast(`${fail}: ${tg.errText(e)}`); }
  }

  // ---------- data ----------
  async function load() {
    st.loading = true;
    render();
    try {
      const all = await tg.loadAll((n) => msg(`Memuat… ${n} item dibaca`));
      items.clear();
      for (const [k, v] of all) items.set(k, v);
      msg('');
    } catch (e) {
      msg('Gagal memuat isi Drive: ' + tg.errText(e), true);
    }
    st.loading = false;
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
    const sub = it.k === 'folder' ? `Folder · ${day(it.e)}` : it.broken ? 'Upload belum selesai' : `${fmt(it.s)} · ${day(it.e)}`;
    const star = it.st ? ic('star', 'stari') : '';
    const more = `<button class="more" data-m="${esc(it.id)}" aria-label="Opsi ${esc(it.n)}">${ic('more')}</button>`;
    if (it.k === 'folder' && st.view === 'grid') return `<div class="card fold" data-id="${esc(it.id)}" role="button" tabindex="0">${ic('folder')}<b>${esc(it.n)}</b>${star}${more}</div>`;
    const hasThumb = it.k === 'file' && (it.parts[0]?.doc?.thumbs || []).length > 0;
    return `<div class="card${it.broken ? ' broken' : ''}" data-id="${esc(it.id)}" role="button" tabindex="0"><div class="thumb"${hasThumb ? ` data-th="${esc(it.id)}"` : ''}>${ic(it.broken ? 'warn' : k)}${k === 'video' && hasThumb ? `<span class="play">${ic('play')}</span>` : ''}</div>
      <div class="meta"><b>${esc(it.n)}</b><small>${esc(sub)}</small></div>${st.view === 'list' ? star : ''}${more}</div>`;
  }
  const EMPTY = {
    home: ['Folder ini masih kosong', 'Ketuk tombol Baru untuk mengunggah file atau membuat folder.'],
    star: ['Belum ada yang berbintang', 'Beri bintang pada file penting supaya gampang dicari.'],
    recent: ['Belum ada file', 'File yang baru diunggah atau diubah akan muncul di sini.'],
    trash: ['Sampah kosong', 'File yang dihapus masuk ke sini dulu sebelum dihapus permanen.'],
  };
  function render() {
    root.querySelectorAll('#nav button').forEach((b) => (b.dataset.t === st.tab ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current')));
    const cr = $('#crumbs');
    if (st.q) cr.innerHTML = '<button>Hasil pencarian</button>';
    else if (st.tab === 'home') {
      cr.innerHTML = ['<button data-f="root">Drive Saya</button>', ...path(st.folder).map((x) => `<span>›</span><button data-f="${esc(x.id)}">${esc(x.n)}</button>`)].join('');
      cr.scrollLeft = cr.scrollWidth;
    } else cr.innerHTML = `<button>${{ star: 'Berbintang', recent: 'Terbaru', trash: 'Sampah' }[st.tab]}</button>`;
    $('#vw').innerHTML = ic(st.view === 'grid' ? 'list' : 'grid');
    $('#vw').setAttribute('aria-label', st.view === 'grid' ? 'Tampilan daftar' : 'Tampilan grid');
    $('#fab').hidden = st.loading || st.tab === 'trash' || !!st.q;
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
    out.querySelectorAll('[data-th]').forEach((el) => thObs.observe(el));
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
      Object.assign(st, { tab: 'home', folder: it.id, q: '' });
      $('#q').value = ''; $('#qx').hidden = true;
      render(); scrollTo(0, 0);
      return;
    }
    if (it.broken) return menu(it);
    preview(it);
  }
  function menu(it) {
    if (it.t || it.broken) {
      const A = [];
      if (it.t) A.push({ i: 'restore', t: 'Pulihkan', f: () => restore(it) });
      A.push({ i: 'trash', t: 'Hapus permanen', bad: 1, f: () => confirmD('Hapus permanen?', `"${it.n}"${it.k === 'folder' ? ' beserta isinya' : ''} akan dihapus selamanya dari Telegram.`, 'Hapus', () => purge([it])) });
      return sheet(it.n, A);
    }
    const A = [{ i: 'open', t: 'Buka', f: () => openItem(it) }];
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
      ...(it.k === 'file' && it.parts.length > 1 ? [['Disimpan', `${it.parts.length} bagian di Telegram`]] : []),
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
      all.forEach((it) => items.delete(it.id));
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
  let upBusy = false;
  function showJobs() {
    const run = jobs.filter((j) => j.st === 'go' || j.st === 'wait').length;
    const bad = jobs.filter((j) => j.st === 'bad').length;
    $('#uph').textContent = run ? `${run} proses berjalan…` : `Selesai${bad ? `, ${bad} gagal` : ''}`;
    $('#upl').innerHTML = jobs.map((j, i) => `<div>${ic(j.type === 'up' ? 'upload' : 'dl')}<b>${esc(j.name)}</b>
      ${j.st === 'go' || j.st === 'wait' ? `<div class="pb"><i style="width:${(j.p * 100).toFixed(1)}%"></i></div><em>${j.st === 'wait' ? 'Menunggu' : `${Math.floor(j.p * 100)}% · ${fmt(j.p * j.size)} / ${fmt(j.size)}`}</em><button class="ib" data-c="${i}" aria-label="Batalkan">${ic('close')}</button>`
        : `<em class="${j.st}">${esc(j.msg || '')}</em>`}</div>`).join('');
    $('#up').hidden = !jobs.length;
  }
  let showT = 0;
  const showSoon = () => { if (!showT) showT = setTimeout(() => { showT = 0; showJobs(); }, 250); };
  $('#upl').addEventListener('click', (e) => { const b = e.target.closest('[data-c]'); if (b) jobs[+b.dataset.c]?.ac.abort(); });
  $('#upx').onclick = () => { for (let i = jobs.length - 1; i >= 0; i--) if (jobs[i].st === 'ok' || jobs[i].st === 'bad') jobs.splice(i, 1); showJobs(); };

  function uploadFiles(files, dest = st.tab === 'home' && !st.q ? st.folder : 'root') {
    for (const f of files) jobs.push({ type: 'up', f, name: f.name, size: f.size, dest, st: 'wait', p: 0, ac: new AbortController() });
    showJobs();
    pumpUp();
  }
  async function pumpUp() {
    if (upBusy) return;
    upBusy = true;
    for (const j of jobs) {
      if (j.type !== 'up' || j.st !== 'wait') continue;
      if (j.ac.signal.aborted) { j.st = 'bad'; j.msg = 'Dibatalkan'; if (j.f?.shared) clearShared([j.f]); continue; }
      j.st = 'go'; showJobs();
      try {
        const it = await tg.uploadFile(j.f, j.dest, (p) => { j.p = p; showSoon(); }, j.ac.signal);
        items.set(it.id, it);
        j.st = 'ok'; j.msg = `${fmt(j.size)}${it.parts.length > 1 ? ` · ${it.parts.length} bagian` : ''}`;
        render();
      } catch (e) {
        console.error(e);
        j.st = 'bad';
        j.msg = e.message === 'CANCELLED' ? 'Dibatalkan' : tg.errText(e);
      }
      if (j.f?.shared) clearShared([j.f]);
      j.f = null;
      showJobs();
    }
    upBusy = false;
    if (jobs.some((j) => j.type === 'up' && j.st === 'wait')) pumpUp();
  }
  async function download(it) {
    const j = { type: 'dl', name: it.n, size: it.s, st: 'go', p: 0, ac: new AbortController() };
    jobs.push(j); showJobs();
    try {
      const where = await saveItem(it, (p) => { j.p = p; showSoon(); }, j.ac.signal);
      j.st = 'ok'; j.msg = `Tersimpan di ${where}`;
    } catch (e) {
      j.st = 'bad'; j.msg = e.message === 'CANCELLED' ? 'Dibatalkan' : tg.errText(e);
    }
    showJobs();
  }
  $('#fi').onchange = (e) => { uploadFiles([...e.target.files]); e.target.value = ''; };
  const main = $('#main');
  main.addEventListener('dragover', (e) => { e.preventDefault(); main.classList.add('drop'); });
  main.addEventListener('dragleave', () => main.classList.remove('drop'));
  main.addEventListener('drop', (e) => { e.preventDefault(); main.classList.remove('drop'); if (e.dataTransfer?.files?.length) uploadFiles([...e.dataTransfer.files]); });
  window.addEventListener('beforeunload', (e) => { if (jobs.some((j) => j.st === 'go' || j.st === 'wait')) { e.preventDefault(); e.returnValue = ''; } });

  // ---------- preview ----------
  let cur = null;
  let pvAbort = null;
  async function preview(it) {
    cur = it;
    pvAbort?.abort();
    pvAbort = new AbortController();
    const sig = pvAbort.signal;
    $('#pvn').textContent = it.n;
    const b = $('#pvb');
    const k = kind(it);
    $('#pv').hidden = false;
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
    pvAbort?.abort();
    $('#pv').hidden = true;
    const b = $('#pvb');
    b.querySelectorAll('video,audio').forEach((m) => { m.pause(); m.removeAttribute('src'); m.load(); });
    b.querySelectorAll('img,iframe').forEach((m) => m.src.startsWith('blob:') && URL.revokeObjectURL(m.src));
    b.innerHTML = '';
    cur = null;
  }
  $('#pvx').onclick = closePv;
  $('#pvd').onclick = () => cur && download(cur);
  $('#pvm').onclick = () => { if (cur) { const c = cur; closePv(); menu(c); } };

  // ---------- events ----------
  $('#out').addEventListener('click', (e) => {
    const m = e.target.closest('[data-m]');
    if (m) { e.stopPropagation(); const it = items.get(m.dataset.m); if (it) menu(it); return; }
    const c = e.target.closest('[data-id]');
    if (c) { const it = items.get(c.dataset.id); if (it) openItem(it); }
  });
  $('#out').addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.dataset?.id) { const it = items.get(e.target.dataset.id); if (it) openItem(it); } });
  $('#crumbs').addEventListener('click', (e) => { const b = e.target.closest('[data-f]'); if (b) { st.folder = b.dataset.f; render(); } });
  $('#nav').addEventListener('click', (e) => {
    const b = e.target.closest('[data-t]');
    if (!b) return;
    st.tab = b.dataset.t;
    if (st.tab === 'home') st.folder = 'root';
    st.q = ''; $('#q').value = ''; $('#qx').hidden = true;
    render(); scrollTo(0, 0);
  });
  $('#vw').onclick = () => { st.view = st.view === 'grid' ? 'list' : 'grid'; savePref(); render(); };
  $('#sort').onchange = (e) => { st.sort = e.target.value; savePref(); render(); };
  $('#q').oninput = (e) => { st.q = e.target.value; $('#qx').hidden = !st.q; render(); };
  $('#qx').onclick = () => { st.q = ''; $('#q').value = ''; $('#qx').hidden = true; render(); };
  $('#rf').onclick = load;
  $('#lo').onclick = () => confirmD('Keluar dari akun?', 'File kamu tetap aman di Telegram. Kamu bisa masuk lagi kapan saja.', 'Keluar', onLogout);
  $('#fab').onclick = () => sheet('Buat baru', [
    { i: 'newf', t: 'Folder baru', f: newFolder },
    { i: 'upload', t: 'Upload file', f: () => { $('#fi').accept = ''; $('#fi').click(); } },
    { i: 'image', t: 'Upload foto atau video', f: () => { $('#fi').accept = 'image/*,video/*'; $('#fi').click(); } },
  ]);
  // Tombol kembali Android / browser: tutup pratinjau, lalu naik folder
  history.pushState({ awk: 1 }, '');
  window.addEventListener('popstate', () => {
    let handled = true;
    if (!$('#pv').hidden) closePv();
    else if (!ov.hidden) close();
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
  load().then(() => { shareReady = true; if (pendingShare.length) shareDlg(pendingShare.splice(0)); });
}
