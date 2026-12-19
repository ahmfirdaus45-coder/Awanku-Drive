// Versi file: upload file bernama sama ke folder yang sama menyimpan file lama sebagai versi.
// Semua versi satu file berbagi id kelompok (vg). Versi lama disembunyikan (vh) dari daftar,
// tapi tetap ada di Telegram dan bisa dipulihkan atau dihapus.

export const groupOf = (it) => it.vg || it.id;
export const isOld = (it) => !!it?.vh;

/** Versi lama dari file `it` (terbaru dulu). */
export function versionsOf(items, it) {
  if (!it?.vg) return [];
  const out = [];
  for (const x of items.values ? items.values() : items) if (x.vh && x.id !== it.id && x.vg === it.vg) out.push(x);
  return out.sort((a, b) => (b.c || 0) - (a.c || 0));
}

/** File yang sedang tampil untuk kelompok versi `it` (bukan versi lama, tidak di sampah). */
export function currentOf(items, it) {
  if (!it) return null;
  if (!it.vh) return it;
  const g = groupOf(it);
  for (const x of items.values ? items.values() : items) if (!x.vh && !x.t && x.k === 'file' && groupOf(x) === g) return x;
  return null;
}

/** File yang namanya sama (huruf besar/kecil diabaikan) di folder tujuan: nama kecil -> item. */
export function sameNameFiles(list, inDest) {
  const m = new Map();
  for (const x of list) if (x.k === 'file' && !x.vh && !x.broken && inDest(x)) m.set(x.n.toLowerCase(), x);
  return m;
}

/** Perubahan saat `nu` (baru diunggah) menggantikan `cur` sebagai versi terbaru. */
export function replacePatches(cur, nu) {
  const vg = groupOf(cur);
  return { nu: { vg, ...(cur.st ? { st: true } : {}) }, cur: { vh: 1, vg, st: false } };
}

/** Perubahan saat versi lama `ver` dipulihkan menggantikan `cur`. */
export function restorePatches(cur, ver) {
  const vg = groupOf(cur);
  return { ver: { vh: 0, vg, p: cur.p, n: cur.n, t: false, ...(cur.st ? { st: true } : {}) }, cur: { vh: 1, vg, st: false } };
}

/**
 * Semua item yang ikut terhapus saat `list` dihapus permanen.
 * descOf(id) memberi isi folder. Versi lama ikut terhapus bersama filenya, tapi versi lama yang
 * tertinggal di folder yang dihapus sementara filenya masih hidup di tempat lain dibiarkan.
 * Item yang dipilih langsung (misalnya "Hapus versi ini") selalu ikut terhapus.
 */
export function purgeSet(items, list, descOf) {
  const seen = new Map();
  const picked = new Set(list.map((it) => it.id));
  for (const it of list) { seen.set(it.id, it); if (it.k === 'folder') for (const d of descOf(it.id)) seen.set(d.id, d); }
  for (const x of [...seen.values()]) if (x.k === 'file' && !x.vh) for (const v of versionsOf(items, x)) seen.set(v.id, v);
  for (const x of [...seen.values()]) {
    if (!x.vh || picked.has(x.id)) continue;
    const cur = currentOf(items, x);
    if (cur && !seen.has(cur.id)) seen.delete(x.id);
  }
  return [...seen.values()];
}
