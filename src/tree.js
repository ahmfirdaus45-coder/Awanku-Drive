// Pohon folder Awanku Drive. Semua fungsi di sini tahan terhadap data yang tidak rapi:
// folder yang induknya sudah tidak ada, atau siklus (A di dalam B, B di dalam A) yang bisa
// terjadi kalau dua perangkat memindahkan folder bersamaan.

/** Induk asli item (hanya kalau berupa folder lain yang ada), tanpa memeriksa siklus. */
function rawParent(items, it) {
  const p = it && it.p && it.p !== 'root' ? items.get(it.p) : null;
  return p && p.k === 'folder' && p.id !== it.id ? p : null;
}

/**
 * Peta id -> id induk yang dipakai untuk tampilan ('root' atau id folder).
 * Item yang induknya hilang ditaruh di root. Siklus diputus di satu titik (folder itu tampil di root).
 */
export function effectiveParents(items) {
  const eff = new Map();
  for (const start of items.values()) {
    if (eff.has(start.id)) continue;
    const stack = [];
    const onPath = new Set();
    let x = start;
    while (x && !eff.has(x.id)) {
      if (onPath.has(x.id)) { eff.set(x.id, 'root'); break; } // siklus: putus di sini
      onPath.add(x.id);
      stack.push(x);
      const p = rawParent(items, x);
      if (!p) { eff.set(x.id, 'root'); break; }
      x = p;
    }
    while (stack.length) {
      const y = stack.pop();
      if (!eff.has(y.id)) eff.set(y.id, rawParent(items, y).id);
    }
  }
  return eff;
}

/** Kumpulan alat bantu pohon untuk satu keadaan `items` (buat ulang setelah ada perubahan). */
export function makeTree(items) {
  const eff = effectiveParents(items);
  const kids = new Map();
  for (const [id, p] of eff) {
    if (!kids.has(p)) kids.set(p, []);
    kids.get(p).push(id);
  }
  const pid = (it) => (it ? eff.get(it.id) ?? 'root' : 'root');
  const par = (it) => { const p = pid(it); return p === 'root' ? null : items.get(p) || null; };
  /** Semua isi folder (anak, cucu, dst.). */
  const desc = (id) => {
    const out = [];
    const seen = new Set([id]);
    const q = [...(kids.get(id) || [])];
    while (q.length) {
      const k = q.shift();
      if (seen.has(k)) continue;
      seen.add(k);
      const it = items.get(k);
      if (!it) continue;
      out.push(it);
      if (it.k === 'folder') q.push(...(kids.get(k) || []));
    }
    return out;
  };
  /** Folder dari Drive Saya sampai item ini (termasuk item itu). */
  const path = (id) => {
    const o = [];
    let x = items.get(id);
    while (x && o.length < 256) { o.unshift(x); x = par(x); }
    return o;
  };
  /** Tidak ada di sampah, dan tidak ada foldernya yang di sampah. */
  const alive = (it) => {
    let x = it, n = 0;
    while (x && n++ < 256) { if (x.t) return false; x = par(x); }
    return true;
  };
  return { pid, par, desc, path, alive };
}
