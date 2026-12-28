// Menyimpan file dari Telegram ke perangkat.
import { Capacitor, registerPlugin } from '@capacitor/core';
import { Filesystem, Directory } from '@capacitor/filesystem';
import { iterFile } from './tg.js';
import { downloadUrl } from './stream.js';
import { createZip, zipSize } from './zip.js';
import { tdSave, tdTrack } from './tdnative.js';

export const native = Capacitor.isNativePlatform();
const Opener = native ? registerPlugin('Opener') : null;

// Nama file Android maks 255 byte (bukan karakter): 200 huruf Jepang/emoji bisa 600+ byte dan unduhan gagal.
// Nama dipotong sampai ~180 byte (ekstensi tetap), sisa ruang untuk " (12)".
const enc = new TextEncoder();
function fitBytes(s, max) {
  if (enc.encode(s).length <= max) return s;
  const cps = [...s];
  while (cps.length && enc.encode(cps.join('')).length > max) cps.pop();
  return cps.join('').trimEnd();
}
const safeName = (n) => {
  const s = n.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/^\.+/, '_') || 'file';
  const dot = s.lastIndexOf('.');
  const ext = dot > 0 && s.length - dot <= 12 ? s.slice(dot) : '';
  const base = ext ? s.slice(0, dot) : s;
  return `${fitBytes(base, Math.max(16, 180 - enc.encode(ext).length)) || 'file'}${ext}`;
};

// Nama yang sedang dipakai unduhan lain yang belum selesai menulis (belum ada di disk saat dicek)
const busy = new Set();

/** Nama yang belum dipakai di folder AwankuDrive: "foto.jpg", lalu "foto (1).jpg", dst. */
async function freePath(name) {
  const dot = name.lastIndexOf('.');
  const [base, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
  for (let i = 0; i < 1000; i++) {
    const path = `AwankuDrive/${i ? `${base} (${i})${ext}` : name}`;
    if (busy.has(path)) continue;
    try { await Filesystem.stat({ path, directory: Directory.Documents }); } catch {
      if (busy.has(path)) continue; // diambil unduhan lain selama stat
      busy.add(path);
      return path;
    }
  }
  const path = `AwankuDrive/${base} (${Date.now()})${ext}`;
  busy.add(path);
  return path;
}

/** Simpan item ke perangkat. onProg(0..1). Mengembalikan { where: teks lokasi, uri: lokasi file di Android }. */
export async function saveItem(item, onProg, signal) {
  if (native) {
    try { await Filesystem.requestPermissions(); } catch {}
    const path = await freePath(safeName(item.n));
    try {
      // Mesin Telegram native (TDLib) kalau sudah siap: lebih cepat dan tidak lewat WebView
      let viaTd = null;
      try { viaTd = await tdTrack(tdSave(item, path, onProg, signal), 'unduhan'); } catch (e) {
        if (e?.message === 'CANCELLED') throw e;
        console.warn('unduh native gagal, pakai cara lama', e);
      }
      if (viaTd) return viaTd;
      return await writeNative(item, path, onProg, signal);
    } finally {
      busy.delete(path);
    }
  }
  return saveWeb(item, onProg, signal);
}

async function writeNative(item, path, onProg, signal) {
  let done = 0;
  let first = true;
  try {
    for await (const data of iterFile(item, signal, true)) {
      if (first) {
        await Filesystem.writeFile({ path, data, directory: Directory.Documents, recursive: true });
        first = false;
      } else {
        await Filesystem.appendFile({ path, data, directory: Directory.Documents });
      }
      done += Math.floor((data.length * 3) / 4);
      onProg?.(Math.min(1, done / item.s));
    }
    // File kosong: tetap buat filenya
    if (first) await Filesystem.writeFile({ path, data: '', directory: Directory.Documents, recursive: true });
  } catch (e) {
    // Jangan tinggalkan file setengah jadi
    if (!first) await Filesystem.deleteFile({ path, directory: Directory.Documents }).catch(() => {});
    throw e;
  }
  let uri = '';
  try { uri = (await Filesystem.getUri({ path, directory: Directory.Documents })).uri; } catch {}
  return { where: `Documents/${path}`, uri };
}

async function saveWeb(item, onProg, signal) {
  let done = 0;
  // Web / desktop: pakai File System Access kalau ada (bisa file besar), kalau tidak pakai Blob.
  if (window.showSaveFilePicker) {
    let handle;
    try { handle = await window.showSaveFilePicker({ suggestedName: item.n }); }
    catch { throw new Error('CANCELLED'); }
    const w = await handle.createWritable();
    try {
      for await (const b of iterFile(item, signal)) { await w.write(b); done += b.length; onProg?.(done / item.s); }
      await w.close();
    } catch (e) { await w.abort?.(); throw e; }
    return { where: 'folder pilihanmu' };
  }
  // File besar: alirkan lewat service worker ke pengelola unduhan browser, tanpa menampung di memori.
  if (item.s > 50 * 1024 * 1024) {
    const href = await downloadUrl(item);
    if (href) {
      const a = Object.assign(document.createElement('a'), { href, download: item.n });
      document.body.appendChild(a); a.click(); a.remove();
      return { where: 'folder Unduhan (lihat progresnya di daftar unduhan browser)' };
    }
  }
  // Tanpa service worker (mis. sesudah muat ulang paksa) seluruh file ditampung di memori: file sangat besar
  // membuat tab browser mogok di tengah unduhan, jadi lebih baik berhenti di awal dengan penjelasan
  if (item.s > 1024 * 1024 * 1024) throw new Error('File ini terlalu besar untuk diunduh di browser ini. Muat ulang halaman (biasa, bukan Ctrl+Shift+R) lalu coba lagi, atau pakai Chrome/Edge');
  const parts = [];
  for await (const b of iterFile(item, signal)) { parts.push(b); done += b.length; onProg?.(done / item.s); }
  const url = URL.createObjectURL(new Blob(parts, { type: item.m || 'application/octet-stream' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: item.n });
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  return { where: 'folder Unduhan' };
}

/** Ambil seluruh isi file kecil sebagai Blob (untuk pratinjau gambar/PDF/teks). */
export async function blobOf(item, signal) {
  const parts = [];
  for await (const b of iterFile(item, signal)) parts.push(b);
  return new Blob(parts, { type: item.m || 'application/octet-stream' });
}

/** Android: buka file yang sudah diunduh di aplikasi lain (VLC, MX Player, pembaca PDF, dll.). */
export async function openFile(uri, mime) {
  if (!Opener) throw new Error('Tidak tersedia');
  await Opener.open({ uri, mime: mime || '*/*' });
}

/** Android: kirim salinan file yang sudah diunduh lewat lembar Bagikan. */
export async function sendFile(uri, mime) {
  if (!Opener) throw new Error('Tidak tersedia');
  await Opener.send({ uri, mime: mime || '*/*' });
}

function toB64(u8) {
  let s = '';
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
  return btoa(s);
}

/**
 * Simpan beberapa file/folder sebagai satu ZIP (dialirkan, tanpa ditampung utuh di memori bila bisa).
 * entries: [{ path: 'Folder/a.jpg', item }, { path: 'Folder/kosong/', dir: true, item }].
 * Di web, pemilih lokasi simpan dibuka sebelum await pertama (butuh klik pengguna).
 */
export async function saveZip(zipName, entries, onProg, signal) {
  const total = zipSize(entries.map((e) => ({ path: e.path, dir: e.dir, size: e.dir ? 0 : e.item.s })));
  let done = 0;
  const fill = async (write) => {
    const z = createZip(async (b) => { await write(b); done += b.length; onProg?.(Math.min(1, done / total)); });
    for (const e of entries) {
      if (signal?.aborted) throw new Error('CANCELLED');
      if (e.dir) await z.addDir(e.path, e.item?.e);
      else await z.addFile(e.path, e.item.s, e.item.e || e.item.c, iterFile(e.item, signal));
    }
    await z.finish();
  };
  if (native) {
    try { await Filesystem.requestPermissions(); } catch {}
    const path = await freePath(safeName(zipName));
    let buf = [], len = 0, first = true;
    const flush = async () => {
      if (!len && !first) return;
      const u = new Uint8Array(len);
      let o = 0;
      for (const b of buf) { u.set(b, o); o += b.length; }
      buf = []; len = 0;
      const data = toB64(u);
      if (first) { await Filesystem.writeFile({ path, data, directory: Directory.Documents, recursive: true }); first = false; }
      else await Filesystem.appendFile({ path, data, directory: Directory.Documents });
    };
    try {
      await fill(async (b) => { buf.push(b.slice()); len += b.length; if (len >= 2 * 1024 * 1024) await flush(); });
      await flush();
    } catch (e) {
      if (!first) await Filesystem.deleteFile({ path, directory: Directory.Documents }).catch(() => {});
      throw e;
    } finally {
      busy.delete(path); // nama dilepas lagi (ZIP gagal/batal dulu membuat ZIP berikutnya bernama "(1)" sampai app ditutup)
    }
    let uri = '';
    try { uri = (await Filesystem.getUri({ path, directory: Directory.Documents })).uri; } catch {}
    return { where: `Documents/${path}`, uri };
  }
  if (window.showSaveFilePicker) {
    let handle;
    try { handle = await window.showSaveFilePicker({ suggestedName: zipName, types: [{ description: 'Arsip ZIP', accept: { 'application/zip': ['.zip'] } }] }); }
    catch { throw new Error('CANCELLED'); }
    const w = await handle.createWritable();
    try { await fill((b) => w.write(b)); await w.close(); }
    catch (e) { await w.abort?.(); throw e; }
    return { where: 'folder pilihanmu' };
  }
  // Browser tanpa File System Access (Firefox, Safari): ZIP dirakit di memori, jadi dibatasi.
  if (total > 1.5 * 1024 * 1024 * 1024) throw new Error('Terlalu besar untuk diunduh sekaligus di browser ini. Pakai Chrome atau Edge, atau unduh per file');
  const parts = [];
  await fill((b) => { parts.push(b.slice()); });
  const url = URL.createObjectURL(new Blob(parts, { type: 'application/zip' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: zipName });
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  return { where: 'folder Unduhan' };
}
