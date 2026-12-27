// File offline: salinan file di perangkat ini supaya bisa dibuka tanpa internet.
// APK: disimpan di folder data aplikasi (offline/<id>). Web: di Cache Storage browser.
import { Capacitor, registerPlugin } from '@capacitor/core';
import { Filesystem, Directory } from '@capacitor/filesystem';
import { iterFile } from './tg.js';
import { esc, ic, fmt, kind } from './ui.js';
import './offline.css';

const native = Capacitor.isNativePlatform();
const Opener = native ? registerPlugin('Opener') : null;
const KEY = 'awk_offline';
const CACHE = 'awk-offline';
const hasCaches = () => typeof caches !== 'undefined';
const webUrl = (id) => `/__offline/${encodeURIComponent(id)}`;
const fname = (id) => `offline/${String(id).replace(/[^\w.-]/g, '_')}`;

// Daftar offline diingat di memori: isOffline() dipanggil untuk setiap kartu di setiap render
let memo = null;
const read = () => { if (memo) return memo; try { memo = JSON.parse(localStorage.getItem(KEY)) || {}; } catch { memo = {}; } return memo; };
const write = (m) => { memo = m; try { localStorage.setItem(KEY, JSON.stringify(m)); } catch {} };
if (typeof window !== 'undefined') window.addEventListener('storage', (e) => { if (e.key === KEY || e.key === null) memo = null; });
const subs = new Set();
const emit = () => subs.forEach((f) => { try { f(); } catch {} });

export const offlineSupported = native || (typeof caches !== 'undefined' && typeof window !== 'undefined' && window.isSecureContext);
export const onOffline = (f) => { subs.add(f); return () => subs.delete(f); };
export const isOffline = (id) => !!read()[id];
export const offlineList = () => Object.entries(read()).map(([id, r]) => ({ id, ...r })).sort((a, b) => (b.at || 0) - (a.at || 0));
export const offlineBytes = () => offlineList().reduce((a, r) => a + (r.s || 0), 0);

/** Simpan salinan offline. onProg(0..1). Gagal di tengah: salinan setengah jadi dibuang. */
export async function makeOffline(item, onProg, signal) {
  let done = 0;
  if (native) {
    const path = fname(item.id);
    let first = true;
    try {
      for await (const data of iterFile(item, signal, true)) {
        if (first) { await Filesystem.writeFile({ path, data, directory: Directory.Data, recursive: true }); first = false; }
        else await Filesystem.appendFile({ path, data, directory: Directory.Data });
        done += Math.floor((data.length * 3) / 4);
        onProg?.(Math.min(1, done / (item.s || 1)));
      }
      if (first) await Filesystem.writeFile({ path, data: '', directory: Directory.Data, recursive: true });
    } catch (e) {
      await Filesystem.deleteFile({ path, directory: Directory.Data }).catch(() => {});
      throw e;
    }
  } else {
    // Cek ruang browser dulu: lebih jelas daripada gagal di tengah
    try {
      const est = await navigator.storage?.estimate?.();
      if (est?.quota && item.s && est.quota - (est.usage || 0) < item.s) throw new Error('Ruang penyimpanan browser tidak cukup untuk file ini');
    } catch (e) { if (/Ruang/.test(e.message)) throw e; }
    // Dialirkan langsung ke penyimpanan browser per potongan. Dulu seluruh isi file ditampung
    // di memori dulu, jadi video beberapa GB bisa membuat tab macet atau tertutup.
    const it = iterFile(item, signal);
    const body = new ReadableStream({
      async pull(ctl) {
        try {
          const { value, done: end } = await it.next();
          if (end) return ctl.close();
          done += value.length;
          onProg?.(Math.min(1, done / (item.s || 1)));
          ctl.enqueue(value);
        } catch (e) { ctl.error(e); }
      },
      cancel() { it.return?.(); },
    });
    const c = await caches.open(CACHE);
    const res = new Response(body, { headers: { 'Content-Type': item.m || 'application/octet-stream', 'Content-Length': String(item.s || 0) } });
    try {
      await c.put(webUrl(item.id), res);
    } catch (e) {
      await c.delete(webUrl(item.id)).catch(() => {});
      throw e;
    }
  }
  const m = read();
  m[item.id] = { n: item.n, s: item.s || 0, m: item.m || '', at: Date.now() };
  write(m);
  emit();
}

const dropCopy = async (id) => {
  if (native) await Filesystem.deleteFile({ path: fname(id), directory: Directory.Data }).catch(() => {});
  else if (hasCaches()) await caches.open(CACHE).then((c) => c.delete(webUrl(id))).catch(() => {});
};

export async function removeOffline(id) {
  const m = read();
  delete m[id];
  write(m);
  await dropCopy(id);
  emit();
}

/**
 * File yang dihapus permanen dari Drive: buang juga salinan offline-nya dari perangkat ini.
 * Daftar disimpan dan diumumkan sekali saja (dulu sekali per file: ratusan kali gambar ulang daftar Drive).
 */
export async function forgetOffline(ids) {
  const m = read();
  const gone = ids.filter((id) => m[id]);
  if (!gone.length) return;
  for (const id of gone) delete m[id];
  write(m);
  emit();
  for (const id of gone) await dropCopy(id);
}

export async function clearOffline() {
  // Satu folder sekaligus; kalau gagal, baru per file. Tanpa emit per file (dulu ratusan kali gambar ulang saat keluar akun).
  const ids = offlineList().map((r) => r.id);
  if (native) await Filesystem.rmdir({ path: 'offline', directory: Directory.Data, recursive: true }).catch(async () => { for (const id of ids) await dropCopy(id); });
  else if (hasCaches()) await caches.delete(CACHE).catch(() => {});
  write({});
  emit();
}

/**
 * Alamat salinan offline untuk ditampilkan di aplikasi: { url, uri } (APK) atau { url, blob } (web).
 * null kalau tidak ada / sudah hilang. url blob: harus di-revoke pemanggil kalau blob ada.
 */
export async function offlineSrc(id) {
  const r = read()[id];
  if (!r) return null;
  const forget = () => {
    const m = read();
    delete m[id];
    write(m);
    emit();
    return null;
  };
  if (native) {
    const path = fname(id);
    try {
      await Filesystem.stat({ path, directory: Directory.Data });
    } catch (e) {
      // Hanya kalau filenya memang tidak ada (mis. data aplikasi dibersihkan) catatannya dilupakan.
      // Gangguan sesaat lain tidak boleh menghapus tanda offline yang masih benar.
      if (gone(e)) return forget();
      throw e;
    }
    const { uri } = await Filesystem.getUri({ path, directory: Directory.Data });
    return { url: Capacitor.convertFileSrc(uri), uri, rec: r };
  }
  const res = await (await caches.open(CACHE)).match(webUrl(id));
  if (!res) return forget();
  const blob = await res.blob();
  return { url: URL.createObjectURL(blob), blob, rec: r };
}

/** Galat Filesystem yang berarti file tidak ada (bukan gangguan sesaat). */
export const gone = (e) => /not exist|no such|not found|ENOENT|does not exist/i.test(String(e?.message || e || ''));

/** Jenis yang aman dibuka langsung di tab baru (tanpa skrip). */
export const safeView = (m) => /^(image\/(png|jpe?g|gif|webp|avif|bmp)|video\/[\w.+-]+|audio\/[\w.+-]+|text\/plain|application\/pdf)$/i.test(String(m || '').split(';')[0].trim());

/** Buka salinan offline di aplikasi lain (APK) atau tab baru (web). */
export async function openOfflineExternal(id) {
  const s = await offlineSrc(id);
  if (!s) throw new Error('Salinan offline sudah tidak ada');
  if (native) return Opener.open({ uri: s.uri, mime: s.rec.m || '*/*' });
  const a = Object.assign(document.createElement('a'), { href: s.url, target: '_blank', rel: 'noopener' });
  // Tab baru dengan alamat blob: satu asal dengan aplikasi, jadi HTML/SVG/XML bisa menjalankan skrip
  // yang membaca login. Yang ditampilkan langsung hanya jenis yang tidak bisa menjalankan skrip.
  if (!safeView(s.rec.m)) a.download = s.rec.n;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(s.url), 120000);
}

/**
 * Daftar file offline. h: { ov, showOv, close, toast, confirm(title, text, ok, fn), open(id) }
 * Tanpa h.ov (layar awal saat tidak ada internet), daftar tampil sebagai halaman penuh sendiri.
 */
export function openOfflineList(h = {}) {
  let host = h.ov;
  let own = false;
  if (!host) {
    host = document.getElementById('offp') || Object.assign(document.createElement('div'), { id: 'offp', className: 'ov c' });
    document.body.appendChild(host);
    own = true;
  }
  const close = () => { off(); if (own) host.remove(); else h.close(); };
  const toast = h.toast || ((t) => alert(t));
  const paint = () => {
    const L = offlineList();
    host.className = 'ov c';
    host.innerHTML = `<div class="dlg offl" role="dialog" aria-label="File offline">
      <div class="ph"><h3>File offline</h3><button class="x" id="ofx" aria-label="Tutup">${ic('close')}</button></div>
      <p class="onote">${L.length ? `${L.length} file · ${esc(fmt(offlineBytes()))} di perangkat ini. Bisa dibuka tanpa internet.` : 'Belum ada file offline. Buka menu titik tiga di sebuah file lalu pilih "Tersedia offline".'}</p>
      <div class="olist">${L.map((r) => `<div class="orow"><button class="oopen" data-o="${esc(r.id)}">${ic(kind({ k: 'file', n: r.n, m: r.m }))}<span><b>${esc(r.n)}</b><small>${esc(fmt(r.s))}</small></span></button><button class="ib" data-r="${esc(r.id)}" aria-label="Hapus dari offline ${esc(r.n)}">${ic('close')}</button></div>`).join('')}</div>
      ${L.length ? '<button class="btn" id="ofall">Hapus semua dari offline</button>' : ''}
    </div>`;
    if (own) host.hidden = false;
    else h.showOv();
    host.querySelector('#ofx').onclick = close;
    host.querySelectorAll('[data-o]').forEach((b) => (b.onclick = async () => {
      const id = b.dataset.o;
      try {
        if (h.open && !own) { close(); await h.open(id); } else await openOfflineExternal(id);
      } catch (e) { toast(e?.message || 'Gagal membuka file'); }
    }));
    host.querySelectorAll('[data-r]').forEach((b) => (b.onclick = () => removeOffline(b.dataset.r)));
    const all = host.querySelector('#ofall');
    if (all) all.onclick = () => {
      const go = () => clearOffline().then(() => toast('Semua salinan offline dihapus. File di Drive tetap aman.'));
      if (h.confirm && !own) h.confirm('Hapus semua dari offline?', 'Salinan di perangkat ini dihapus. File di Drive tetap aman.', 'Hapus', go);
      else if (confirm('Hapus semua salinan offline di perangkat ini? File di Drive tetap aman.')) go();
    };
  };
  // Ditutup lewat Esc, tombol kembali, atau ketuk di luar (tanpa close() di atas): pendengar dilepas sendiri pada perubahan berikutnya
  const off = onOffline(() => { if (host.isConnected && host.querySelector('.offl')) paint(); else off(); });
  paint();
}
