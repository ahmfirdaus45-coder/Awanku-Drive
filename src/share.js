// File dari menu "Bagikan" Android, dibaca per potongan lewat plugin native ShareIn.
import { Capacitor, registerPlugin } from '@capacitor/core';
import { guessMime } from './tg.js';

const native = Capacitor.isNativePlatform();
const ShareIn = native ? registerPlugin('ShareIn') : null;

let q = Promise.resolve();
const serial = (fn) => { const p = q.then(fn, fn); q = p.catch(() => {}); return p; };

function b64ToBuf(b64) {
  const s = atob(b64);
  const u = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
  return u.buffer;
}

class Slice {
  constructor(f, a, b) { this.f = f; this.a = a; this.size = Math.max(0, b - a); this.type = f.type; }
  slice(x = 0, y = this.size) { return new Slice(this.f, this.a + x, this.a + Math.min(y, this.size)); }
  async arrayBuffer() {
    const parts = [];
    for (let o = 0; o < this.size; o += 2 * 1024 * 1024) {
      const len = Math.min(2 * 1024 * 1024, this.size - o);
      const r = await serial(() => ShareIn.read({ id: this.f.id, offset: this.a + o, length: len }));
      parts.push(new Uint8Array(b64ToBuf(r.data)));
    }
    if (parts.length === 1) return parts[0].buffer;
    return new Blob(parts).arrayBuffer();
  }
}

/** Objek mirip File: punya name, size, type, slice(). */
export class SharedFile {
  constructor(info) {
    this.id = info.id;
    this.name = info.name || 'file';
    this.size = Number(info.size);
    this.type = info.type && info.type !== '*/*' ? info.type : guessMime(this.name);
    this.shared = true;
  }
  slice(a = 0, b = this.size) { return new Slice(this, a, Math.min(b, this.size)); }
  arrayBuffer() { return this.slice().arrayBuffer(); }
}

/** Panggil cb(list SharedFile) untuk file yang dibagikan sekarang maupun nanti. */
export async function onShared(cb) {
  if (!ShareIn) return;
  const handle = (res) => {
    const files = (res?.files || []).map((f) => new SharedFile(f));
    if (files.length) cb(files);
  };
  ShareIn.addListener('shared', handle);
  try { handle(await ShareIn.getShared()); } catch {}
}

export function clearShared(files) {
  if (!ShareIn) return;
  ShareIn.clear({ ids: files.map((f) => f.id) }).catch(() => {});
}
