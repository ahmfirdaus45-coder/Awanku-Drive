// Cache lokal (IndexedDB): daftar isi Drive dan thumbnail, supaya aplikasi langsung tampil
// saat dibuka dan thumbnail tidak diunduh ulang dari Telegram setiap kali.
const DB = 'awanku';
const VER = 1;
let dbp = null;

function open() {
  if (!dbp) {
    dbp = new Promise((res, rej) => {
      if (typeof indexedDB === 'undefined') return rej(new Error('no idb'));
      const r = indexedDB.open(DB, VER);
      r.onupgradeneeded = () => {
        const db = r.result;
        if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
        if (!db.objectStoreNames.contains('thumbs')) db.createObjectStore('thumbs');
      };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    }).catch((e) => { dbp = null; throw e; });
  }
  return dbp;
}

async function tx(store, mode, fn) {
  const db = await open();
  return new Promise((res, rej) => {
    const t = db.transaction(store, mode);
    const out = fn(t.objectStore(store));
    t.oncomplete = () => res(out?.result);
    t.onerror = () => rej(t.error);
    t.onabort = () => rej(t.error);
  });
}

const key = () => {
  try { return 'index:' + (localStorage.getItem('awk_channel') || '').split(':')[0]; } catch { return 'index:'; }
};

/** Daftar item terakhir yang diketahui (array ringkasan), atau null. */
export async function loadIndex() {
  try { return (await tx('kv', 'readonly', (s) => s.get(key()))) || null; } catch { return null; }
}

let saveT = 0;
let pending = null;
/** Simpan daftar item (ditunda sebentar supaya banyak perubahan beruntun cukup ditulis sekali). */
export function saveIndex(list) {
  pending = list;
  if (saveT) return;
  saveT = setTimeout(() => {
    saveT = 0;
    const l = pending;
    pending = null;
    tx('kv', 'readwrite', (s) => s.put(l, key())).catch(() => {});
  }, 800);
}

export async function getThumb(id) {
  try { return (await tx('thumbs', 'readonly', (s) => s.get(id))) || null; } catch { return null; }
}
export function putThumb(id, buf) {
  tx('thumbs', 'readwrite', (s) => s.put(buf, id)).catch(() => {});
}
export function dropThumbs(ids) {
  tx('thumbs', 'readwrite', (s) => { ids.forEach((id) => s.delete(id)); }).catch(() => {});
}

/** Hapus semua cache (dipakai saat keluar akun). */
export async function clearAll() {
  try {
    await tx('kv', 'readwrite', (s) => s.clear());
    await tx('thumbs', 'readwrite', (s) => s.clear());
  } catch {}
}
