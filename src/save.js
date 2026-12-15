// Menyimpan file dari Telegram ke perangkat.
import { Capacitor, registerPlugin } from '@capacitor/core';
import { Filesystem, Directory } from '@capacitor/filesystem';
import { iterFile } from './tg.js';

export const native = Capacitor.isNativePlatform();
const Opener = native ? registerPlugin('Opener') : null;

const safeName = (n) => n.replace(/[\\/:*?"<>|]/g, '_');

/** Simpan item ke perangkat. onProg(0..1). Mengembalikan { where: teks lokasi, uri: lokasi file di Android }. */
export async function saveItem(item, onProg, signal) {
  let done = 0;
  if (native) {
    try { await Filesystem.requestPermissions(); } catch {}
    const path = `AwankuDrive/${safeName(item.n)}`;
    let first = true;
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
    let uri = '';
    try { uri = (await Filesystem.getUri({ path, directory: Directory.Documents })).uri; } catch {}
    return { where: `Documents/AwankuDrive/${safeName(item.n)}`, uri };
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
    return { where: 'folder pilihanmu' };
  }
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
