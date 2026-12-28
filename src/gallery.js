// Cadangan galeri otomatis (APK): foto & video baru diunggah sendiri ke folder pilihan,
// satu subfolder per album, seperti Google Foto. Upload tetap lewat antrean upload biasa.
//
// Kapan jalan: saat app dibuka atau kembali dibuka, tiap 15 menit selama app hidup, dan saat
// Android memberi tahu ada foto baru (GalleryJob). Kalau app sudah ditutup sepenuhnya, Android
// menampilkan notifikasi "Ada foto atau video baru" untuk membuka app dan mencadangkannya.
import { Capacitor, registerPlugin } from '@capacitor/core';
import { reopenNative } from './share.js';
import { planBackup, fileKey, albumName, markDone, noteOpenFails, nextSince, mergePage, staleBackups } from './backup.js';
import { esc, ic, fmt } from './ui.js';
import { onAppBack } from './appback.js';
import './gallery.css';

const G = Capacitor.isNativePlatform() ? registerPlugin('Gallery') : null;
export const gallerySupported = !!G;

const KEY = 'awk_gallery';
// since = mulai dari (pilihan pengguna, detik); mark = sampai mana galeri sudah beres dipindai
// fail = {id: berapa kali gagal dibuka}; skipped = jumlah file yang dilewati karena terus gagal dibuka
// stop = kapan pengguna terakhir membatalkan upload cadangan (cadangan otomatis berhenti 30 menit)
const DEF = { on: false, wifi: true, buckets: null, dest: null, since: 0, mark: 0, done: {}, last: 0, count: 0, fail: {}, skipped: 0, stop: 0 };
const load = () => { try { return { ...DEF, ...(JSON.parse(localStorage.getItem(KEY)) || {}) }; } catch { return { ...DEF }; } };
const save = (c) => { try { localStorage.setItem(KEY, JSON.stringify(c)); } catch {} };
const BATCH = 30;
const PAGE = 2000; // item per halaman pemindaian galeri
const PAGES = 10; // paling banyak 20.000 item dibaca per putaran
const ROOT_NAME = 'Cadangan Galeri';

const ago = (t) => {
  if (!t) return 'belum pernah';
  const m = Math.round((Date.now() - t) / 60000);
  return m < 1 ? 'baru saja' : m < 60 ? `${m} menit lalu` : m < 1440 ? `${Math.round(m / 60)} jam lalu` : `${Math.round(m / 1440)} hari lalu`;
};

/**
 * h: { ov, showOv, close, toast, tg, items, alive, pid, jobs, uploadFiles, folderPicker, render, invalidate }
 * Hasil: { open(), run(why), hold(job), ended(job), summary() }
 */
export function initGallery(h) {
  if (!G) return { open() {}, run() {}, hold: () => false, ended() {}, summary: () => '' };
  const { items, alive, pid, jobs, toast } = h;
  let cfg = load();
  // Belum tahu jaringannya sampai status pertama terbaca: upload cadangan yang dilanjutkan saat aplikasi dibuka lewat
  // data seluler jangan sempat jalan (dulu dianggap Wi-Fi sampai 4 detik kemudian, video besar terlanjur lewat seluler)
  let net = { online: true, wifi: true };
  let netKnown = false;
  let access = 'none';
  let busy = false;
  let note = '';
  let pending = false;

  // Baca ulang dulu: halaman lain (yang masih mengunggah di latar) bisa sudah menandai foto selesai; jangan ditimpa
  const set = (patch) => {
    const cur = load();
    cfg = { ...cur, ...patch, ...(patch.done ? { done: markDone(cur.done, Object.keys(patch.done)) } : {}) };
    save(cfg);
  };
  // Yang dijeda pengguna ikut dihitung: selama dijeda, galeri tidak mengantrekan foto berikutnya
  const activeBk = () => jobs.filter((j) => j.bk && (j.st === 'go' || j.st === 'wait' || j.st === 'pause'));
  const waitingWifi = () => cfg.wifi && (!netKnown || !net.wifi);
  // Upload cadangan yang dibatalkan pengguna: jangan langsung mengantrekan foto berikutnya
  const STOP_MS = 30 * 60 * 1000;
  const stopped = () => Date.now() - (cfg.stop || 0) < STOP_MS;

  async function refresh() {
    const was = waitingWifi();
    try {
      const s = await G.status();
      net = { online: !!s.online, wifi: !!s.wifi };
      access = s.access || 'none';
    } catch (e) { console.error(e); }
    // Status gagal dibaca: anggap seperti dulu (Wi-Fi) daripada menahan cadangan selamanya
    netKnown = true;
    // Ternyata pakai data seluler: upload cadangan yang terlanjur jalan dijeda; ternyata Wi-Fi: yang tertahan dilanjutkan
    if (!was && waitingWifi()) h.onNet?.();
    else if (was && !waitingWifi()) h.pump();
  }

  const folderOk = (id) => { const f = id && items.get(id); return f && f.k === 'folder' && alive(f) ? f : null; };
  const childFolder = (parent, name) => [...items.values()].find((x) => x.k === 'folder' && pid(x) === parent && alive(x) && x.n.toLowerCase() === name.toLowerCase());
  async function ensureFolder(parent, name) {
    const ex = childFolder(parent, name);
    if (ex) return ex.id;
    const f = await h.tg.createFolder(name, parent);
    items.set(f.id, f);
    h.invalidate();
    return f.id;
  }
  async function destRoot() {
    if (folderOk(cfg.dest)) return cfg.dest;
    const id = await ensureFolder('root', ROOT_NAME);
    set({ dest: id });
    return id;
  }
  /** Isi folder album di Drive (nama+ukuran), untuk melewati file yang sudah pernah diunggah. */
  function haveIn(root) {
    const cache = new Map();
    return (album) => {
      if (cache.has(album)) return cache.get(album);
      const f = childFolder(root, album);
      const s = new Set();
      if (f) for (const x of items.values()) if (x.k === 'file' && pid(x) === f.id && alive(x)) s.add(fileKey(x.n, x.s));
      cache.set(album, s);
      return s;
    };
  }

  /** Satu putaran: cari foto/video baru lalu masukkan ke antrean upload. */
  async function run(why = '') {
    if (!cfg.on || !h.ready()) return;
    if (busy) { pending = true; return; }
    busy = true;
    try {
      await refresh();
      if (access === 'none') { note = 'Izin galeri belum diberikan'; return; }
      if (!net.online) { note = 'Menunggu internet'; return; }
      if (waitingWifi()) { note = 'Menunggu Wi-Fi'; return; }
      // Baru saja dibatalkan pengguna (mis. "Batalkan semua" karena pakai data seluler): tunggu, kecuali diminta lewat tombol
      if (stopped() && !['manual', 'izin', 'atur'].includes(why)) { note = 'Dihentikan karena dibatalkan. Ketuk Cadangkan sekarang untuk lanjut'; return; }
      if (activeBk().length) { note = activeBk().every((j) => j.st === 'pause') ? 'Cadangan dijeda' : 'Sedang mencadangkan'; return; }
      // Upload cadangan yang terputus/gagal dari sebelumnya dihidupkan lagi dulu (atau dilewati kalau filenya
      // sudah tidak ada), supaya tidak menahan foto itu dan penanda pemindaian selamanya
      if (await revive()) { note = 'Sedang mencadangkan'; return; }
      const from = Math.max(cfg.since || 0, cfg.mark || 0);
      const root = await destRoot();
      const queued = new Set(jobs.filter((j) => j.bk && j.st !== 'cancel').map((j) => `${(j.album || '').toLowerCase()}\n${fileKey(j.gname || j.name, j.size)}`));
      const have = haveIn(root);
      // Baca galeri per halaman sampai cukup foto yang perlu diunggah, jadi foto baru tetap ketemu walau
      // ribuan foto lama di depannya sudah beres atau penandanya masih tertahan
      const media = [];
      const seenIds = new Set();
      let plan = { todo: [], dupes: [], upTo: from };
      for (let p = 0, at = from; p < PAGES && at != null; p++) {
        const { items: page = [] } = await G.scan({ since: at, buckets: cfg.buckets, limit: PAGE });
        mergePage(media, page, seenIds);
        plan = planBackup(media, { ...cfg, since: from }, have, queued, BATCH);
        if (plan.todo.length >= BATCH) break;
        at = nextSince(at, page, PAGE);
      }
      const { todo, dupes, upTo } = plan;
      if (dupes.length || upTo > from) set({ done: markDone(cfg.done, dupes), mark: Math.max(cfg.mark || 0, upTo) });
      if (!todo.length) {
        note = '';
        set({ last: Date.now() });
        G.jobDone().catch(() => {});
        return;
      }
      const files = await reopenNative(todo.map((m) => m.uri));
      const bad = todo.filter((m, i) => !files[i]).map((m) => m.id);
      const okIds = todo.filter((m, i) => files[i]).map((m) => m.id);
      // Semua gagal sekaligus (lebih dari satu file) kemungkinan gangguan sesaat, bukan file rusak: jangan dihitung
      const counted = bad.length && (okIds.length || todo.length === 1) ? bad : [];
      let skipped = 0;
      if (counted.length || okIds.some((id) => cfg.fail?.[id])) {
        const r = noteOpenFails(cfg.fail, counted, okIds);
        skipped = r.skip.length;
        set({ fail: r.fail, ...(skipped ? { done: markDone(cfg.done, r.skip), skipped: (cfg.skipped || 0) + skipped } : {}) });
      }
      const byDir = new Map();
      let n = 0;
      for (let i = 0; i < todo.length; i++) {
        const f = files[i];
        if (!f) continue;
        n++;
        const m = todo[i];
        const album = albumName(m.album);
        const dir = await ensureFolder(root, album);
        if (!byDir.has(dir)) byDir.set(dir, []);
        byDir.get(dir).push({ f, m, album });
      }
      for (const [dir, list] of byDir) {
        h.uploadFiles(list.map((x) => x.f), dir, (f) => {
          const x = list.find((y) => y.f === f);
          return { bk: true, gk: x.m.id, gname: x.m.name, album: x.album, quiet: true };
        });
      }
      const failTxt = bad.length ? `, ${bad.length} gagal dibuka` : '';
      if (n) {
        note = 'Sedang mencadangkan';
        h.render();
        if (why === 'manual') toast(`${n} foto/video masuk antrean cadangan${failTxt}`);
      } else {
        note = skipped ? `${skipped} file dilewati karena tidak bisa dibuka` : `Gagal membuka ${bad.length} file dari galeri`;
        G.jobDone().catch(() => {});
        if (why === 'manual') toast(note);
        // Yang dilewati sudah dianggap selesai: lanjut ke foto berikutnya tanpa menunggu pemicu lain
        if (skipped) pending = true;
      }
    } catch (e) {
      console.error(e);
      note = 'Gagal: ' + (h.tg.errText?.(e) || e.message);
    } finally {
      busy = false;
      paint();
      if (pending) { pending = false; setTimeout(() => run('lagi'), 500); }
    }
  }

  // Kapan job cadangan yang tertinggal terakhir dicoba lagi (jobId -> ms)
  const tried = new Map();
  /**
   * Hidupkan lagi upload cadangan yang terputus (aplikasi ditutup sistem) atau gagal: file dibuka lagi dari
   * galeri lalu masuk antrean lagi, melanjutkan dari bagian terakhir. Yang filenya tidak bisa dibuka 3 kali
   * (sudah dihapus dari HP) atau memang tidak bisa diunggah dibuang dari daftar dan dilewati.
   * Hasil: true kalau ada yang masuk antrean lagi.
   */
  async function revive() {
    if (!h.reopenJob || !h.dropJob) return false;
    const { reopen, retry, drop } = staleBackups(jobs, tried);
    const now = Date.now();
    [...reopen, ...retry, ...drop].forEach((j) => tried.set(j.jobId, now));
    let back = 0, skip = [];
    for (const j of retry) if (h.retryJob?.(j)) back++;
    if (reopen.length) {
      const ok = [], bad = [];
      for (const j of reopen) ((await h.reopenJob(j)) ? ok : bad).push(j);
      back += ok.length;
      // Semua gagal sekaligus (lebih dari satu) kemungkinan gangguan sesaat: jangan dihitung
      const counted = bad.length && (ok.length || reopen.length === 1) ? bad : [];
      const r = noteOpenFails(cfg.fail, counted.map((j) => j.gk || j.jobId), ok.map((j) => j.gk || j.jobId));
      set({ fail: r.fail });
      const out = new Set(r.skip);
      skip = counted.filter((j) => out.has(j.gk || j.jobId));
    }
    skip = [...skip, ...drop];
    if (skip.length) {
      set({ skipped: (cfg.skipped || 0) + skip.length });
      for (const j of skip) { tried.delete(j.jobId); h.dropJob(j); }
    }
    if (back) h.pump();
    return back > 0;
  }

  /** Dipanggil antrean upload saat sebuah job cadangan selesai/dibatalkan. */
  function ended(j) {
    if (!j.bk) return;
    // Dibatalkan pengguna: foto itu dilewati (dihitung di "file dilewati", bukan dianggap sudah dicadangkan) dan
    // cadangan berhenti sebentar. Dulu langsung mengantrekan 30 foto berikutnya begitu job terakhir berhenti.
    const userCancel = j.st === 'cancel' && !j.dropped;
    if (j.st === 'ok') set({ done: markDone(cfg.done, [j.gk]), count: (cfg.count || 0) + 1, last: Date.now() });
    else if (userCancel) set({ done: markDone(cfg.done, [j.gk]), skipped: (cfg.skipped || 0) + 1, stop: Date.now() });
    else if (j.st === 'cancel') set({ done: markDone(cfg.done, [j.gk]) });
    if (!activeBk().length) {
      note = '';
      if (!stopped()) setTimeout(() => run('lanjut'), 300);
    }
    paint();
  }
  /** Antrean upload menahan job cadangan saat harus lewat Wi-Fi tapi sedang pakai data seluler. */
  const hold = (j) => !!j.bk && cfg.on && waitingWifi();

  // ---- pemicu ----
  G.addListener('changed', () => run('baru'));
  G.addListener('net', (s) => {
    const was = waitingWifi();
    net = { online: !!s.online, wifi: !!s.wifi };
    if (was && !waitingWifi()) { h.pump(); run('wifi'); }
    // Data seluler: upload cadangan yang sedang jalan dijeda (dan "Upload hanya lewat Wi-Fi" di Pengaturan)
    h.onNet?.();
    paint();
  });
  onAppBack(() => run('buka'));
  setInterval(() => run('jadwal'), 15 * 60 * 1000);
  setTimeout(() => run('mulai'), 4000);
  refresh().then(paint);

  // ---- layar pengaturan ----
  let shown = false;
  function status() {
    if (!cfg.on) return { t: 'Mati', c: '' };
    if (access === 'none') return { t: 'Izin galeri belum diberikan', c: 'warn' };
    const all = activeBk();
    const pz = all.filter((j) => j.st === 'pause').length;
    const n = all.length - pz;
    if (n && waitingWifi()) return { t: `${n} file menunggu Wi-Fi`, c: 'warn' };
    if (n) return { t: `Mencadangkan ${n} file…${pz ? ` (${pz} dijeda)` : ''}`, c: 'on' };
    // Hanya yang dijeda: cadangan foto baru ikut tertahan sampai dilanjutkan, jangan bilang "sedang mencadangkan"
    if (pz) return { t: `${pz} file dijeda. Lanjutkan di panel transfer supaya foto baru ikut dicadangkan`, c: 'warn' };
    if (note) return { t: note, c: note.startsWith('Gagal') || note.startsWith('Menunggu') ? 'warn' : 'on' };
    return { t: 'Semua sudah dicadangkan', c: 'on' };
  }
  function paint() {
    if (!shown || !h.ov.querySelector('.gal')) return;
    const s = status();
    const el = h.ov.querySelector('#gst');
    if (el) el.innerHTML = `<span class="dot ${s.c === 'on' ? 'on' : ''}${s.c === 'warn' ? ' warn' : ''}"></span><div><b>${esc(s.t)}</b><small>Terakhir dicek ${esc(ago(cfg.last))} · ${cfg.count || 0} file dicadangkan${cfg.skipped ? ` · ${cfg.skipped} file dilewati` : ''}</small></div>`;
  }
  async function open() {
    await refresh();
    const destF = folderOk(cfg.dest);
    const destName = destF ? destF.n : `${ROOT_NAME} (dibuat otomatis)`;
    const alb = Array.isArray(cfg.buckets) ? `${cfg.buckets.length} album dipilih` : 'Semua album';
    h.ov.className = 'ov c';
    h.ov.innerHTML = `<div class="dlg gal" role="dialog" aria-label="Cadangan galeri">
      <div class="ph"><h3>Cadangan galeri</h3><button class="x" id="gx" aria-label="Tutup">${ic('close')}</button></div>
      <p class="gintro">Foto dan video baru di HP otomatis diunggah ke Awanku Drive, dipisah per album.</p>
      <label class="grow sw"><span><b>Cadangkan otomatis</b><small>Foto dan video baru langsung diunggah</small></span><input type="checkbox" id="gon" ${cfg.on ? 'checked' : ''}><i></i></label>
      <div class="gbox" ${cfg.on ? '' : 'hidden'}>
        <div class="gst" id="gst"></div>
        ${access === 'none' && cfg.on ? `<div class="pwarn">${ic('warn')}<span>Awanku Drive belum boleh membaca galeri.</span><button class="btn p" id="gperm">Izinkan</button></div>` : ''}
        ${access === 'partial' ? `<div class="pwarn">${ic('warn')}<span>Kamu cuma mengizinkan sebagian foto. Foto lain tidak ikut dicadangkan.</span><button class="btn" id="gperm">Ubah</button></div>` : ''}
        <button class="grow" id="gdest"><span><b>Folder tujuan</b><small>${esc(destName)}</small></span>${ic('folder')}</button>
        <button class="grow" id="galb"><span><b>Album</b><small>${esc(alb)}</small></span>${ic('image')}</button>
        <label class="grow sw"><span><b>Hanya lewat Wi-Fi</b><small>Tidak memakai kuota data seluler</small></span><input type="checkbox" id="gwifi" ${cfg.wifi ? 'checked' : ''}><i></i></label>
        <button class="btn p gnow" id="gnow">${ic('upload')}Cadangkan sekarang</button>
        <p class="gnote">Cadangan jalan saat aplikasi terbuka atau masih berjalan di latar. Kalau aplikasi sudah ditutup, kamu dapat notifikasi saat ada foto baru, tinggal ketuk untuk mencadangkan.</p>
      </div>
    </div>`;
    h.showOv();
    shown = true;
    paint();
    const $ = (s) => h.ov.querySelector(s);
    $('#gx').onclick = () => { shown = false; h.close(); };
    $('#gon').onchange = async (e) => {
      if (!e.target.checked) { set({ on: false }); await G.setAuto({ on: false }).catch(() => {}); return open(); }
      e.target.checked = false;
      turnOn();
    };
    const perm = $('#gperm');
    if (perm) perm.onclick = async () => { await askAccess(); open(); run('izin'); };
    $('#gwifi').onchange = (e) => { set({ wifi: e.target.checked }); if (!e.target.checked) h.pump(); else h.onNet?.(); run('atur'); paint(); };
    $('#gnow').onclick = () => { set({ stop: 0 }); run('manual'); };
    $('#gdest').onclick = () => {
      shown = false;
      h.folderPicker({ title: 'Folder tujuan cadangan', initial: cfg.dest || 'root', ok: 'Pilih', onOk: (id) => { set({ dest: id === 'root' ? null : id }); if (id === 'root') toast(`Folder "${ROOT_NAME}" dibuat di Drive Saya saat mencadangkan`); open(); }, onCancel: open });
    };
    $('#galb').onclick = albums;
  }
  async function askAccess() {
    try {
      const r = await G.request();
      access = r.access || 'none';
    } catch (e) { console.error(e); }
    if (access === 'none') toast('Izin galeri ditolak. Buka Pengaturan HP > Aplikasi > Awanku Drive > Izin untuk mengizinkannya.');
    return access !== 'none';
  }
  async function turnOn() {
    if (access === 'none' && !(await askAccess())) return open();
    // Pertama kali: tanya mulai dari mana
    h.ov.className = 'ov c';
    h.ov.innerHTML = `<div class="dlg gal"><div class="ph"><h3>Mulai cadangan</h3><button class="x" id="gx" aria-label="Tutup">${ic('close')}</button></div>
      <p class="gintro">Foto dan video lama yang sudah ada di HP mau ikut dicadangkan?</p>
      <button class="grow" id="gnew"><span><b>Cuma yang baru</b><small>Mulai dari foto yang diambil setelah ini</small></span>${ic('clock')}</button>
      <button class="grow" id="gall"><span><b>Semua, termasuk yang lama</b><small>Bisa makan waktu dan kuota kalau galerinya besar</small></span>${ic('cloud')}</button></div>`;
    h.showOv();
    const $ = (s) => h.ov.querySelector(s);
    const go = async (since) => {
      set({ on: true, since, mark: 0, last: 0, fail: {}, skipped: 0, stop: 0 });
      await G.setAuto({ on: true }).catch(() => {});
      open();
      run('manual');
    };
    $('#gx').onclick = open;
    $('#gnew').onclick = () => go(Math.floor(Date.now() / 1000));
    $('#gall').onclick = () => go(0);
  }
  async function albums() {
    let list = [];
    try { list = (await G.albums()).albums || []; } catch (e) { console.error(e); }
    const on = new Set(Array.isArray(cfg.buckets) ? cfg.buckets.map(String) : list.map((a) => String(a.id)));
    h.ov.className = 'ov c';
    h.ov.innerHTML = `<div class="dlg gal"><div class="ph"><h3>Album yang dicadangkan</h3><button class="x" id="gx" aria-label="Kembali">${ic('close')}</button></div>
      ${list.length ? `<div class="galb">${list.map((a) => `<label class="grow ck"><input type="checkbox" value="${esc(a.id)}" ${on.has(String(a.id)) ? 'checked' : ''}><span><b>${esc(a.name || 'Lainnya')}</b><small>${a.count} file</small></span></label>`).join('')}</div>` : '<p class="pnote empty">Belum ada album, atau izin galeri belum diberikan.</p>'}
      <div class="row"><button class="btn" id="gsall">Pilih semua</button><button class="btn p" id="gok">Simpan</button></div></div>`;
    h.showOv();
    const $ = (s) => h.ov.querySelector(s);
    const boxes = () => [...h.ov.querySelectorAll('.galb input')];
    $('#gx').onclick = open;
    $('#gsall').onclick = () => boxes().forEach((b) => (b.checked = true));
    $('#gok').onclick = () => {
      const picked = boxes().filter((b) => b.checked).map((b) => b.value);
      if (list.length && !picked.length) return toast('Pilih minimal satu album');
      set({ buckets: picked.length === list.length ? null : picked, mark: 0 });
      open();
      run('atur');
    };
  }

  /** Satu baris untuk Pengaturan. */
  const summary = () => (cfg.on ? `Aktif · ${status().t}` : 'Foto dan video baru otomatis diunggah ke Drive');
  return { open, run, hold, ended, summary };
}
