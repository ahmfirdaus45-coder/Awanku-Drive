// File dari menu "Bagikan" Android, dibaca per potongan lewat plugin native ShareIn.
import { Capacitor, registerPlugin } from '@capacitor/core';
import { guessMime } from './mime.js';

const native = Capacitor.isNativePlatform();
const ShareIn = native ? registerPlugin('ShareIn') : null;
const READ_STEP = 4 * 1024 * 1024;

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
    // Alamat file pilihan yang izin bacanya disimpan: bisa dibuka lagi setelah app dimatikan
    if (info.uri) this.uri = info.uri;
  }
  async arrayBuffer() {
    // Plugin membaca paling banyak 24 MB sekali panggil: baca per 4 MB supaya file besar tidak terpotong
    const u = new Uint8Array(this.size);
    let off = 0;
    while (off < this.size) {
      const s = atob(await readSharedB64({ id: this.id, offset: off, length: Math.min(READ_STEP, this.size - off) }));
      if (!s.length) throw new Error('Data file tidak lengkap');
      for (let i = 0; i < s.length; i++) u[off + i] = s.charCodeAt(i);
      off += s.length;
    }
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

/** Siapkan daftar info dari plugin jadi SharedFile; ukuran tak diketahui disalin dulu. */
async function toFiles(list) {
  const out = [];
  for (const info of list || []) {
    if (!info) { out.push(null); continue; }
    if (!(Number(info.size) >= 0)) {
      try { info.size = (await ShareIn.prepare({ id: info.id })).size; }
      catch (e) { console.error(e); out.push(null); continue; }
    }
    out.push(new SharedFile(info));
  }
  return out;
}

/**
 * Pemilih file Android (tombol Upload). Hasilnya bisa dibuka lagi kalau aplikasi dimatikan
 * di tengah upload. null kalau bukan aplikasi Android (pakai <input type=file> biasa).
 */
export async function pickNative(accept = '', multiple = true) {
  if (!ShareIn) return null;
  const r = await ShareIn.pick({ accept, multiple });
  return (await toFiles(r?.files)).filter(Boolean);
}

/**
 * Pemilih folder Android (Upload folder): {files: [{file, rel}], dirs: [rel], more}.
 * rel diawali nama folder yang dipilih, sama seperti webkitRelativePath di browser.
 */
export async function pickTreeNative() {
  if (!ShareIn) return null;
  const r = await ShareIn.pickTree();
  const infos = r?.files || [];
  const files = await toFiles(infos);
  return {
    files: files.map((f, i) => (f ? { file: f, rel: infos[i].rel || f.name } : null)).filter(Boolean),
    dirs: r?.dirs || [],
    more: !!r?.more,
  };
}

/** Buka lagi file dari alamatnya. Hasil sesuai urutan; null untuk file yang hilang. */
export async function reopenNative(uris) {
  if (!ShareIn || !uris.length) return uris.map(() => null);
  try {
    const r = await ShareIn.reopen({ uris });
    return await toFiles(r?.files);
  } catch (e) {
    console.error(e);
    return uris.map(() => null);
  }
}

/** Lepas izin baca file yang tidak akan dilanjutkan lagi. */
export function releaseUris(uris) {
  if (!ShareIn || !uris.length) return;
  ShareIn.release({ uris }).catch(() => {});
}

/** Gambar kecil foto/video dibuat di Android. null kalau tidak bisa. */
export async function nativeThumb(file, mime) {
  if (!ShareIn || !file?.shared) return null;
  try {
    const r = await ShareIn.thumb({ id: file.id, mime });
    if (!r?.data) return null;
    const s = atob(r.data);
    const u = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
    const t = { buf: u.buffer, w: r.w, h: r.h };
    if (r.dur) t.dur = r.dur;
    return t;
  } catch {
    return null;
  }
}
