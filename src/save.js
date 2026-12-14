// Menyimpan file dari Telegram ke perangkat.
import { Capacitor } from '@capacitor/core';
import { Filesystem, Directory } from '@capacitor/filesystem';
import { iterFile } from './tg.js';

const native = Capacitor.isNativePlatform();

function toB64(u8) {
  let s = '';
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
  return btoa(s);
}
const safeName = (n) => n.replace(/[\\/:*?"<>|]/g, '_');

/** Simpan item ke perangkat. onProg(0..1). Mengembalikan teks lokasi. */
export async function saveItem(item, onProg, signal) {
  let done = 0;
  if (native) {
    try { await Filesystem.requestPermissions(); } catch {}
    const path = `AwankuDrive/${safeName(item.n)}`;
    let first = true;
    for await (const b of iterFile(item, signal)) {
      const data = toB64(b);
      if (first) {
        await Filesystem.writeFile({ path, data, directory: Directory.Documents, recursive: true });
        first = false;
      } else {
        await Filesystem.appendFile({ path, data, directory: Directory.Documents });
      }
      done += b.length;
      onProg?.(done / item.s);
    }
    return `Documents/AwankuDrive/${safeName(item.n)}`;
  }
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
    return 'folder pilihanmu';
  }
  const parts = [];
  for await (const b of iterFile(item, signal)) { parts.push(b); done += b.length; onProg?.(done / item.s); }
  const url = URL.createObjectURL(new Blob(parts, { type: item.m || 'application/octet-stream' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: item.n });
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  return 'folder Unduhan';
}

/** Ambil seluruh isi file kecil sebagai Blob (untuk pratinjau gambar/PDF/teks). */
export async function blobOf(item, signal) {
  const parts = [];
  for await (const b of iterFile(item, signal)) parts.push(b);
  return new Blob(parts, { type: item.m || 'application/octet-stream' });
}
