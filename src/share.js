// File dari menu "Bagikan" Android, dibaca per potongan lewat plugin native ShareIn.
import { Capacitor, registerPlugin } from '@capacitor/core';
import { guessMime } from './mime.js';

const native = Capacitor.isNativePlatform();
const ShareIn = native ? registerPlugin('ShareIn') : null;

/** Dipanggil worker (lewat thread utama): baca potongan file sebagai base64. */
export async function readSharedB64({ id, offset, length }) {
  if (!ShareIn) throw new Error('Tidak tersedia');
  const r = await ShareIn.read({ id, offset, length });
  return r.data;
}

/** Objek mirip File: punya name, size, type. */
export class SharedFile {
  constructor(info) {
    this.id = info.id;
    this.name = info.name || 'file';
    this.size = Number(info.size);
    this.type = info.type && info.type !== '*/*' ? info.type : guessMime(this.name);
    this.shared = true;
  }
  async arrayBuffer() {
    const s = atob(await readSharedB64({ id: this.id, offset: 0, length: this.size }));
    const u = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
    return u.buffer;
  }
}

/** Panggil cb(list SharedFile) untuk file yang dibagikan sekarang maupun nanti. */
export async function onShared(cb) {
  if (!ShareIn) return;
  const handle = async (res) => {
    const files = [];
    for (const info of res?.files || []) {
      // Ukuran tidak diketahui: minta disalin dulu supaya bisa diunggah utuh
      if (!(Number(info.size) >= 0)) {
        try { info.size = (await ShareIn.prepare({ id: info.id })).size; }
        catch (e) { console.error(e); continue; }
      }
      files.push(new SharedFile(info));
    }
    if (files.length) cb(files);
  };
  ShareIn.addListener('shared', handle);
  try { await handle(await ShareIn.getShared()); } catch {}
}

export function clearShared(files) {
  if (!ShareIn) return;
  ShareIn.clear({ ids: files.map((f) => f.id) }).catch(() => {});
}
