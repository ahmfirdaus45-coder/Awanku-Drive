// Simpan thumbnail di IndexedDB supaya tidak diunduh ulang dari Telegram setiap kali aplikasi dibuka.
const DB = 'awanku-thumbs';
const STORE = 'thumbs';
const MAX = 2000; // batas jumlah thumbnail yang disimpan (sekitar 20-40 MB)
let dbp = null;

function db() {
  if (!dbp) {
    dbp = new Promise((res, rej) => {
      if (typeof indexedDB === 'undefined') return rej(new Error('no idb'));
      const r = indexedDB.open(DB, 1);
      r.onupgradeneeded = () => r.result.createObjectStore(STORE);
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    }).catch((e) => { dbp = null; throw e; });
  }
  return dbp;
}
function tx(mode, fn) {
  return db().then((d) => new Promise((res, rej) => {
    const t = d.transaction(STORE, mode);
    const out = fn(t.objectStore(STORE));
    t.oncomplete = () => res(out?.result);
    t.onerror = () => rej(t.error);
    t.onabort = () => rej(t.error);
  }));
}

export async function getThumb(id) {
  try { return (await tx('readonly', (s) => s.get(id))) || null; } catch { return null; }
}
let puts = 0;
export async function putThumb(id, buf) {
  try {
    await tx('readwrite', (s) => s.put(buf, id));
    if (++puts % 50 === 0) trim();
  } catch {}
}
async function trim() {
  try {
    const n = await tx('readonly', (s) => s.count());
    if (n <= MAX) return;
    await tx('readwrite', (s) => {
      let left = n - MAX;
      const c = s.openKeyCursor();
      c.onsuccess = () => { const cur = c.result; if (cur && left-- > 0) { s.delete(cur.key); cur.continue(); } };
    });
  } catch {}
}
export async function clearThumbs() {
  try { await tx('readwrite', (s) => s.clear()); } catch {}
}
