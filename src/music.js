// Pemutar musik bergaya Spotify / YouTube Music: layar "Sedang diputar" dengan sampul besar, antrean
// satu folder, acak/ulang, kecepatan, timer tidur, dan pemutar mini di bawah yang tetap jalan saat
// berpindah folder. Audio memakai satu elemen <audio> milik modul ini, jadi tidak berhenti ketika
// pratinjau ditutup.
import './music.css';
import { esc } from './ui.js';
import { parseTags, parseMoov, tagSpan } from './cover.js';
import { makeOrder, stepPos, sleepLabel, tfmt, hues } from './queue.js';

const S = (d, extra = '') => `<svg class="mi${extra.includes('stroke=') ? ' s' : ''}" viewBox="0 0 24 24" aria-hidden="true"${extra}>${d}</svg>`;
const I = {
  play: S('<path d="M8 5.14v13.72a1 1 0 0 0 1.52.85l10.6-6.86a1 1 0 0 0 0-1.7L9.52 4.29A1 1 0 0 0 8 5.14z"/>'),
  pause: S('<rect x="6" y="5" width="4.2" height="14" rx="1.2"/><rect x="13.8" y="5" width="4.2" height="14" rx="1.2"/>'),
  prev: S('<path d="M7 6a1 1 0 0 1 1 1v4.13l8.47-5.5A1 1 0 0 1 18 6.47v11.06a1 1 0 0 1-1.53.84L8 12.87V17a1 1 0 1 1-2 0V7a1 1 0 0 1 1-1z"/>'),
  next: S('<path d="M17 6a1 1 0 0 0-1 1v4.13l-8.47-5.5A1 1 0 0 0 6 6.47v11.06a1 1 0 0 0 1.53.84L16 12.87V17a1 1 0 1 0 2 0V7a1 1 0 0 0-1-1z"/>'),
  shuffle: S('<path d="M16 3h5v5M4 20 21 3M21 16v5h-5M15 15l6 6M4 4l5 5"/>', ' fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"'),
  repeat: S('<path d="m17 2 4 4-4 4"/><path d="M3 11V9a3 3 0 0 1 3-3h15M7 22l-4-4 4-4"/><path d="M21 13v2a3 3 0 0 1-3 3H3"/>', ' fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"'),
  down: S('<path d="m6 9 6 6 6-6"/>', ' fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"'),
  more: S('<circle cx="12" cy="5" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="12" cy="19" r="1.8"/>'),
  queue: S('<path d="M4 6h12M4 12h12M4 18h8"/><path d="M16 15v6l5-3z" style="fill:currentColor"/>', ' fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"'),
  moon: S('<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/>', ' fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"'),
  close: S('<path d="M6 6l12 12M18 6 6 18"/>', ' fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"'),
  note: S('<path d="M9 18V6l10-2v12"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="16.5" cy="16" r="2.5"/>', ' fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"'),
  dl: S('<path d="M12 4v11m-5-5 5 5 5-5M5 20h14"/>', ' fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"'),
  check: S('<path d="m5 12.5 4.5 4.5L19 7"/>', ' fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"'),
};
const back15 = (dir) => `<span class="m15">${S('<path d="M4 12a8 8 0 1 0 2.4-5.7L4 8.5M4 4v4.5h4.5"/>', ` fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"${dir > 0 ? ' style="transform:scaleX(-1)"' : ''}`)}<b>15</b></span>`;

const SPEEDS = [0.75, 1, 1.25, 1.5, 1.75, 2];
const SLEEPS = [[0, 'Mati'], [15, '15 menit'], [30, '30 menit'], [45, '45 menit'], [60, '1 jam'], [90, '1,5 jam'], [-1, 'Akhir lagu ini']];

const speedTxt = (v) => (v === 1 ? 'Normal' : String(v).replace('.', ',') + 'x');
const baseName = (n) => String(n || '').replace(/\.[^.]+$/, '');
const extOf = (n) => (String(n || '').match(/\.([^.]+)$/)?.[1] || '').toUpperCase();
export function initMusic(d) {
  const audio = new Audio();
  audio.preload = 'auto';
  const meta = new Map(); // id -> { cover, title, artist, album }
  let list = [];
  let order = [];
  let pos = -1;
  let it = null;
  let src = null; // { url, revoke }
  let open = false;
  let shuffle = false;
  let repeat = 'off';
  let sleepAt = null; // waktu berhenti (ms) atau 'end'
  let sleepT = 0;
  let fadeT = 0; // timer tidur sedang mengecilkan suara
  let loadId = 0;
  let saveAt = 0;
  let seeking = false;
  let err = '';

  const root = document.documentElement;
  const sheet = document.createElement('div');
  sheet.className = 'mus';
  sheet.id = 'mus';
  sheet.hidden = true;
  sheet.setAttribute('role', 'dialog');
  sheet.setAttribute('aria-modal', 'true');
  sheet.setAttribute('aria-label', 'Sedang diputar');
  sheet.tabIndex = -1;
  sheet.innerHTML = `<div class="mus-bg"><img alt=""></div>
<div class="mus-h"><button class="mb" data-a="min" aria-label="Kecilkan pemutar">${I.down}</button><div class="mus-from"><small>Diputar dari folder</small><b></b></div><button class="mb" data-a="more" aria-label="Lainnya">${I.more}</button></div>
<div class="mus-art"><div class="mus-ph">${I.note}</div><img alt="" hidden></div>
<div class="mus-info"><div class="mus-tt"><h2 class="mus-t"></h2><p class="mus-a"></p></div><button class="mb" data-a="queue" aria-label="Antrean">${I.queue}</button></div>
<div class="mus-seek"><input type="range" min="0" max="1000" value="0" step="1" aria-label="Posisi lagu"><div class="mus-tm"><span class="mus-p">0:00</span><span class="mus-d">0:00</span></div></div>
<div class="mus-ctl"><button class="mb sm" data-a="shuffle" aria-label="Acak" aria-pressed="false">${I.shuffle}</button><button class="mb md" data-a="prev" aria-label="Sebelumnya">${I.prev}</button><button class="mus-play" data-a="play" aria-label="Putar">${I.play}<span class="mus-spin"></span></button><button class="mb md" data-a="next" aria-label="Berikutnya">${I.next}</button><button class="mb sm" data-a="repeat" aria-label="Ulang: mati">${I.repeat}<i></i></button></div>
<div class="mus-sub"><button class="mb" data-a="b15" aria-label="Mundur 15 detik">${back15(-1)}</button><button class="mus-chip" data-a="speed" aria-label="Kecepatan">Normal</button><button class="mus-chip" data-a="sleep" aria-label="Timer tidur">${I.moon}<span>Timer</span></button><button class="mb" data-a="f15" aria-label="Maju 15 detik">${back15(1)}</button></div>
<p class="mus-err" hidden></p>
<div class="mus-menu" hidden><div class="mus-card" role="menu"><b class="mus-mt"></b><div class="mus-ml"></div></div></div>`;
  const mini = document.createElement('div');
  mini.className = 'mplay';
  mini.id = 'mini';
  mini.hidden = true;
  mini.innerHTML = `<button class="mini-open" aria-label="Buka pemutar musik"><span class="mini-art"><span class="mus-ph">${I.note}</span><img alt="" hidden></span><span class="mini-tt"><b></b><small></small></span></button><button class="mb" data-a="play" aria-label="Putar">${I.play}</button><button class="mb" data-a="next" aria-label="Berikutnya">${I.next}</button><button class="mb" data-a="close" aria-label="Hentikan">${I.close}</button><i class="mini-bar"><u></u></i>`;
  document.body.append(sheet, mini);
  // Sampul rusak / bukan gambar: kembali ke sampul warna
  for (const img of [sheet.querySelector('.mus-art img'), mini.querySelector('.mini-art img')]) {
    img.addEventListener('error', () => {
      const m = it && meta.get(it.id);
      if (m?.cover && img.getAttribute('src') === m.cover) { delete m.cover; paintArt(); }
    });
  }
  const q = (s, r = sheet) => r.querySelector(s);
  const range = q('.mus-seek input');

  // ---------- tampilan ----------
  function paintArt() {
    const m = (it && meta.get(it.id)) || {};
    const [a, b] = hues(it?.n || '');
    for (const box of [sheet, mini]) {
      box.style.setProperty('--h1', a);
      box.style.setProperty('--h2', b);
      const img = q(box === sheet ? '.mus-art img' : '.mini-art img', box);
      if (m.cover) {
        if (img.getAttribute('src') !== m.cover) img.src = m.cover;
        img.hidden = false;
      } else {
        img.hidden = true;
        img.removeAttribute('src');
      }
    }
    const bg = q('.mus-bg img');
    if (m.cover) { bg.src = m.cover; bg.hidden = false; } else { bg.hidden = true; bg.removeAttribute('src'); }
    sheet.classList.toggle('hasart', !!m.cover);
    const title = m.title || baseName(it?.n);
    const sub = m.artist ? m.artist + (m.album ? ' \u00B7 ' + m.album : '') : [extOf(it?.n), d.size?.(it)].filter(Boolean).join(' \u00B7 ');
    q('.mus-t').textContent = title;
    q('.mus-a').textContent = sub;
    q('.mini-tt b', mini).textContent = title;
    q('.mini-tt small', mini).textContent = m.artist || d.folderName?.(it) || '';
    q('.mus-from b').textContent = (it && d.folderName?.(it)) || 'Drive Saya';
    mediaMeta();
  }

  function paintState() {
    const playing = !audio.paused && !audio.ended;
    const waiting = !!it && !err && (audio.readyState < 3 || seeking) && !audio.paused;
    for (const b of [q('[data-a=play]'), q('[data-a=play]', mini)]) {
      b.firstElementChild.outerHTML = playing ? I.pause : I.play;
      b.setAttribute('aria-label', playing ? 'Jeda' : 'Putar');
    }
    sheet.classList.toggle('wait', waiting);
    mini.classList.toggle('wait', waiting);
    const sh = q('[data-a=shuffle]');
    sh.classList.toggle('on', shuffle);
    sh.setAttribute('aria-pressed', String(shuffle));
    const rp = q('[data-a=repeat]');
    rp.classList.toggle('on', repeat !== 'off');
    rp.classList.toggle('one', repeat === 'one');
    rp.setAttribute('aria-label', 'Ulang: ' + (repeat === 'off' ? 'mati' : repeat === 'all' ? 'semua' : 'lagu ini'));
    q('[data-a=prev]').disabled = !it;
    q('[data-a=next]').disabled = !it || (stepPos(order.length, pos, 1, repeat) < 0);
    q('[data-a=next]', mini).disabled = q('[data-a=next]').disabled;
    q('[data-a=speed]').textContent = speedTxt(audio.playbackRate);
    q('[data-a=speed]').classList.toggle('on', audio.playbackRate !== 1);
    const sl = q('[data-a=sleep]');
    sl.classList.toggle('on', sleepAt != null);
    q('span', sl).textContent = sleepAt === 'end' ? 'Akhir lagu' : sleepAt ? sleepLabel(sleepAt - Date.now()) : 'Timer';
    const e = q('.mus-err');
    e.hidden = !err;
    e.textContent = err;
  }

  function paintTime() {
    const dur = audio.duration;
    const t = audio.currentTime;
    if (!seeking) range.value = isFinite(dur) && dur > 0 ? Math.round((t / dur) * 1000) : 0;
    const frac = isFinite(dur) && dur > 0 ? (seeking ? range.value / 1000 : t / dur) : 0;
    let buf = 0;
    try { if (audio.buffered.length && isFinite(dur) && dur > 0) buf = audio.buffered.end(audio.buffered.length - 1) / dur; } catch {}
    range.style.setProperty('--v', (frac * 100).toFixed(2) + '%');
    range.style.setProperty('--b', (Math.max(frac, buf) * 100).toFixed(2) + '%');
    q('.mus-p').textContent = tfmt(seeking && isFinite(dur) ? (range.value / 1000) * dur : t);
    q('.mus-d').textContent = isFinite(dur) ? tfmt(dur) : '--:--';
    q('.mini-bar u', mini).style.width = (frac * 100).toFixed(2) + '%';
  }

  function show(on) {
    // Pemutar layar penuh ditutup: fokus pindah ke pemutar mini, bukan hilang ke balik daftar
    const back = !on && open && sheet.contains(document.activeElement);
    open = on;
    sheet.hidden = !on;
    mini.hidden = on || !it;
    root.classList.toggle('has-mini', !mini.hidden);
    root.classList.toggle('mus-open', on);
    if (on) sheet.focus({ preventScroll: true });
    else if (back) (mini.hidden ? null : mini.querySelector('.mini-open'))?.focus({ preventScroll: true });
    d.onChange?.();
  }

  // ---------- info lagu & sampul ----------
  async function loadMeta(x) {
    if (meta.has(x.id)) return;
    const m = {};
    meta.set(x.id, m);
    trimMeta();
    const done = () => { if (it?.id === x.id) paintArt(); };
    try {
      let head = new Uint8Array(await d.readAt(x.id, 0, Math.min(x.s, 512 * 1024)));
      // Sampul besar (>512 KB) di tag ID3/FLAC dulu terpotong jadi setengah gambar: baca ulang sepanjang tagnya
      for (let k = 0, need = tagSpan(head); k < 4 && need > head.length && head.length < x.s && need <= 16 * 1024 * 1024; k++, need = tagSpan(head)) {
        head = new Uint8Array(await d.readAt(x.id, 0, Math.min(x.s, need)));
      }
      let tags = parseTags(head);
      if (tags.moovAt && tags.moovAt < x.s) {
        const len = Math.min(x.s - tags.moovAt, tags.moovSize || 3 * 1024 * 1024, 6 * 1024 * 1024);
        tags = parseMoov(new Uint8Array(await d.readAt(x.id, tags.moovAt, len)));
      }
      if (tags.title) m.title = tags.title;
      if (tags.artist) m.artist = tags.artist;
      if (tags.album) m.album = tags.album;
      if (tags.pic?.data?.length > 100) { m.cover = URL.createObjectURL(new Blob([tags.pic.data], { type: tags.pic.mime })); m.own = true; }
    } catch (e) {
      console.warn('info lagu', e);
    }
    if (!m.cover) {
      try {
        const img = d.coverFile?.(x);
        if (img) m.cover = await d.imageUrl(img);
      } catch (e) { console.warn('sampul folder', e); }
    }
    done();
  }

  /** Sampul dari tag lagu disimpan sebagai blob; yang lama dilepas supaya memori tidak menumpuk saat memutar ratusan lagu. */
  function trimMeta() {
    for (const [id, m] of meta) {
      if (meta.size <= 120) break;
      if (id === it?.id) continue;
      if (m.own && m.cover) URL.revokeObjectURL(m.cover);
      meta.delete(id);
    }
  }

  // ---------- pemutaran ----------
  async function load(autoplay = true) {
    const x = list[order[pos]];
    if (!x) return;
    const my = ++loadId;
    stopFade();
    savePos();
    it = x;
    err = '';
    audio.pause();
    if (src?.revoke) src.revoke();
    src = null;
    audio.removeAttribute('src');
    paintArt();
    paintState();
    paintTime();
    loadMeta(x);
    let s;
    try {
      s = await d.src(x);
    } catch (e) {
      s = null;
      console.warn(e);
    }
    if (my !== loadId) { if (s?.revoke) s.revoke(); return; }
    if (!s?.url) {
      err = 'Lagu ini belum bisa diputar. Cek internet lalu coba lagi.';
      paintState();
      return;
    }
    src = s;
    audio.src = s.url;
    const at = d.prefs?.().resume ? d.resume?.at(x.id) / 1000 : 0;
    if (at > 0) audio.addEventListener('loadedmetadata', () => { if (my === loadId && (!isFinite(audio.duration) || at < audio.duration - 15)) audio.currentTime = at; }, { once: true });
    if (autoplay) audio.play().catch((e) => { if (e?.name !== 'AbortError') console.warn(e); });
    paintState();
  }

  function savePos() {
    if (it && audio.currentTime > 0 && isFinite(audio.duration) && audio.duration > 300) d.resume?.save(it.id, audio.currentTime * 1000, audio.duration * 1000);
  }

  function go(dir, auto = false) {
    if (!it) return;
    if (dir < 0 && audio.currentTime > 3) { audio.currentTime = 0; return; }
    const p = stepPos(order.length, pos, dir, repeat, auto);
    if (p < 0) {
      audio.pause();
      audio.currentTime = 0;
      paintState();
      return;
    }
    if (p === pos) { audio.currentTime = 0; audio.play().catch(() => {}); return; }
    if (dir > 0 && p === 0 && shuffle) order = makeOrder(list.length, order[p], true);
    pos = p;
    load(true);
  }

  function toggle() {
    if (!it) return;
    stopFade();
    if (err) { load(true); return; }
    if (audio.paused || audio.ended) audio.play().catch(() => {});
    else audio.pause();
  }

  function seekBy(sec) {
    if (!it || !isFinite(audio.duration)) return;
    audio.currentTime = Math.max(0, Math.min(audio.duration - 0.2, audio.currentTime + sec));
    paintTime();
  }

  function stop() {
    savePos();
    loadId++;
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
    if (src?.revoke) src.revoke();
    src = null;
    it = null;
    list = [];
    order = [];
    pos = -1;
    setSleep(0);
    try { if (navigator.mediaSession) navigator.mediaSession.metadata = null; } catch {}
    show(false);
  }

  function stopFade() {
    if (fadeT) { clearInterval(fadeT); fadeT = 0; audio.volume = 1; }
  }
  function setSleep(min) {
    clearTimeout(sleepT);
    stopFade();
    audio.volume = 1;
    if (min === -1) sleepAt = 'end';
    else if (min > 0) {
      sleepAt = Date.now() + min * 60000;
      sleepT = setTimeout(sleepNow, min * 60000);
    } else sleepAt = null;
    paintState();
  }
  /** Timer tidur habis: kecilkan suara pelan-pelan lalu jeda. */
  function sleepNow() {
    sleepAt = null;
    stopFade();
    let v = 1;
    fadeT = setInterval(() => {
      v -= 0.1;
      if (v <= 0) {
        stopFade();
        audio.pause();
        paintState();
      } else audio.volume = v;
    }, 400);
  }

  audio.addEventListener('timeupdate', () => {
    paintTime();
    if (Date.now() - saveAt > 5000) { saveAt = Date.now(); savePos(); positionState(); }
    if (typeof sleepAt === 'number') { const el = q('[data-a=sleep] span'); el.textContent = sleepLabel(sleepAt - Date.now()); }
  });
  for (const ev of ['play', 'pause', 'waiting', 'playing', 'canplay', 'ratechange', 'loadedmetadata', 'seeked']) audio.addEventListener(ev, () => { paintState(); paintTime(); if (ev === 'loadedmetadata' || ev === 'ratechange') positionState(); });
  audio.addEventListener('progress', paintTime);
  audio.addEventListener('ended', () => {
    savePos();
    if (it) d.resume?.save(it.id, 0, 0);
    if (sleepAt === 'end') { sleepAt = null; paintState(); return; }
    if (repeat !== 'off' || d.prefs?.().autoNext !== false) go(1, true);
    else paintState();
  });
  audio.addEventListener('error', () => {
    if (!it || !audio.getAttribute('src')) return;
    // Kode 2 = jaringan putus di tengah lagu: bukan soal format
    err = audio.error?.code === 2
      ? 'Lagu ini berhenti karena koneksi terputus. Cek internet lalu coba lagi.'
      : 'Format lagu ini belum bisa diputar di sini. Unduh lalu buka pakai aplikasi musik lain.';
    paintState();
  });

  // ---------- media session (headset, layar kunci, notifikasi browser) ----------
  function mediaMeta() {
    const ms = navigator.mediaSession;
    if (!ms || !it || typeof MediaMetadata !== 'function') return;
    const m = meta.get(it.id) || {};
    try {
      ms.metadata = new MediaMetadata({
        title: m.title || baseName(it.n),
        artist: m.artist || 'Awanku Drive',
        album: m.album || d.folderName?.(it) || '',
        artwork: m.cover ? [{ src: m.cover, sizes: '512x512' }] : [],
      });
    } catch {}
  }
  function positionState() {
    try {
      if (navigator.mediaSession?.setPositionState && isFinite(audio.duration) && audio.duration > 0) {
        navigator.mediaSession.setPositionState({ duration: audio.duration, playbackRate: audio.playbackRate, position: Math.min(audio.currentTime, audio.duration) });
      }
    } catch {}
  }
  (() => {
    const ms = navigator.mediaSession;
    if (!ms) return;
    const h = {
      play: () => { stopFade(); audio.play().catch(() => {}); },
      pause: () => audio.pause(),
      previoustrack: () => go(-1),
      nexttrack: () => go(1),
      seekbackward: (e) => seekBy(-(e?.seekOffset || 15)),
      seekforward: (e) => seekBy(e?.seekOffset || 15),
      seekto: (e) => { if (e?.seekTime != null) audio.currentTime = e.seekTime; },
      stop: () => stop(),
    };
    for (const [k, f] of Object.entries(h)) { try { ms.setActionHandler(k, f); } catch {} }
  })();

  // ---------- menu kecil (kecepatan, timer, antrean, lainnya) ----------
  const menu = q('.mus-menu');
  function openMenu(title, rows) {
    q('.mus-mt').textContent = title;
    q('.mus-ml').innerHTML = rows.map((r, i) => `<button role="menuitemradio" aria-checked="${!!r.on}" data-i="${i}" class="${r.on ? 'on' : ''}${r.dim ? ' dim' : ''}">${r.on ? I.check : '<span class="ck"></span>'}<span class="ml"><b>${esc(r.t)}</b>${r.s ? `<small>${esc(r.s)}</small>` : ''}</span></button>`).join('');
    q('.mus-ml').onclick = (e) => {
      const b = e.target.closest('button[data-i]');
      if (!b) return;
      closeMenu();
      rows[+b.dataset.i].f();
    };
    menu.hidden = false;
    const on = q('.mus-ml .on');
    if (on) on.scrollIntoView({ block: 'center' });
    (on || q('.mus-ml button'))?.focus();
  }
  function closeMenu() { menu.hidden = true; }
  menu.addEventListener('click', (e) => { if (e.target === menu) closeMenu(); });

  const acts = {
    min: () => show(false),
    more: () => openMenu(it?.n || 'Lagu', [
      { t: 'Unduh ke perangkat', f: () => it && d.download?.(it) },
      { t: 'Hentikan pemutaran', f: stop },
    ]),
    queue: () => openMenu(`Antrean \u00B7 ${order.length} lagu`, order.map((li, p) => {
      const x = list[li];
      const m = meta.get(x.id) || {};
      return { t: m.title || baseName(x.n), s: m.artist || extOf(x.n), on: p === pos, dim: p < pos, f: () => { pos = p; load(true); } };
    })),
    play: toggle,
    prev: () => go(-1),
    next: () => go(1),
    shuffle: () => {
      shuffle = !shuffle;
      const curI = order[pos];
      order = makeOrder(list.length, curI, shuffle);
      pos = shuffle ? 0 : curI;
      paintState();
    },
    repeat: () => { repeat = repeat === 'off' ? 'all' : repeat === 'all' ? 'one' : 'off'; paintState(); },
    b15: () => seekBy(-15),
    f15: () => seekBy(15),
    speed: () => openMenu('Kecepatan putar', SPEEDS.map((v) => ({ t: speedTxt(v), on: Math.abs(audio.playbackRate - v) < 0.01, f: () => { audio.playbackRate = v; audio.defaultPlaybackRate = v; paintState(); } }))),
    sleep: () => openMenu('Timer tidur', SLEEPS.map(([v, t]) => ({ t, on: v === 0 ? sleepAt == null : v === -1 ? sleepAt === 'end' : false, f: () => { setSleep(v); if (v) d.toast?.(v === -1 ? 'Berhenti setelah lagu ini' : `Berhenti dalam ${t}`); } }))),
    close: stop,
  };
  sheet.addEventListener('click', (e) => {
    const b = e.target.closest('[data-a]');
    if (b && acts[b.dataset.a]) acts[b.dataset.a]();
  });
  mini.addEventListener('click', (e) => {
    const b = e.target.closest('[data-a]');
    if (b) { e.stopPropagation(); acts[b.dataset.a]?.(); return; }
    if (e.target.closest('.mini-open')) show(true);
  });
  // Seret ke bawah di layar penuh untuk mengecilkan
  let dragY = null;
  sheet.addEventListener('touchstart', (e) => {
    dragY = e.touches.length === 1 && !e.target.closest('input,.mus-menu') ? e.touches[0].clientY : null;
  }, { passive: true });
  sheet.addEventListener('touchmove', (e) => {
    if (dragY == null) return;
    const dy = e.touches[0].clientY - dragY;
    sheet.style.transform = dy > 0 ? `translateY(${dy}px)` : '';
  }, { passive: true });
  sheet.addEventListener('touchend', (e) => {
    if (dragY == null) return;
    const dy = e.changedTouches[0].clientY - dragY;
    dragY = null;
    sheet.style.transform = '';
    if (dy > 120) show(false);
  });

  range.addEventListener('input', () => { seeking = true; paintTime(); });
  range.addEventListener('change', () => {
    if (isFinite(audio.duration)) audio.currentTime = (range.value / 1000) * audio.duration;
    seeking = false;
    paintTime();
    paintState();
  });
  sheet.addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT' && e.key !== ' ') return;
    // Spasi di tombol yang sedang fokus: biarkan tombol itu yang bekerja (bukan ikut putar/jeda)
    if (e.key === ' ' && e.target.closest('button')) return;
    if (!menu.hidden) return;
    if (e.key === ' ') { e.preventDefault(); toggle(); } else if (e.key === 'ArrowLeft') seekBy(-5); else if (e.key === 'ArrowRight') seekBy(5);
  });

  return {
    /** Alamat sampul ini sedang dipakai lagu yang diputar (jangan dilepas). */
    coverInUse: (url) => !!url && meta.get(it?.id)?.cover === url,
    /** Sampul folder dilepas: lagu lain yang memakainya memuat ulang sampulnya saat diputar. */
    forgetCover(url) { for (const [id, m] of meta) if (m.cover === url && id !== it?.id) meta.delete(id); },
    /** Putar `x`, antreannya lagu-lagu di `queue` (urutan daftar yang sedang dibuka). */
    play(x, queue = [x]) {
      const L = queue.filter((y) => y && y.k === 'file');
      if (!L.some((y) => y.id === x.id)) L.unshift(x);
      list = L;
      const i = L.findIndex((y) => y.id === x.id);
      order = makeOrder(L.length, i, shuffle);
      pos = shuffle ? 0 : i;
      show(true);
      if (it?.id === x.id && audio.getAttribute('src') && !err) {
        if (audio.paused) audio.play().catch(() => {});
        paintArt();
        paintState();
        return;
      }
      load(true);
    },
    /** Tombol kembali: true kalau ada yang ditutup. */
    back() {
      if (!menu.hidden) { closeMenu(); return true; }
      if (open) { show(false); return true; }
      return false;
    },
    isOpen: () => open,
    current: () => it,
    /** Jeda tanpa menutup pemutar (misalnya saat video mulai diputar). */
    pause: () => { if (!audio.paused) audio.pause(); },
    stop,
  };
}
