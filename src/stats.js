// Ringkasan penyimpanan: dipakai halaman Penyimpanan dan detail folder.
import { group } from './ui.js';

/**
 * Hitung pemakaian dari daftar item. alive(it) menentukan item yang tidak di sampah.
 * Hasil: { used, files, trash, trashFiles, groups: [[grup, byte, jumlah]] urut terbesar, biggest: item[] }
 */
export function summarize(list, alive, top = 5) {
  const g = new Map();
  let used = 0, files = 0, trash = 0, trashFiles = 0;
  const live = [];
  for (const it of list) {
    if (it.k !== 'file') continue;
    const s = it.s || 0;
    used += s; files++;
    if (!alive(it)) { trash += s; trashFiles++; continue; }
    live.push(it);
    const k = group(it);
    const c = g.get(k) || [k, 0, 0];
    c[1] += s; c[2]++;
    g.set(k, c);
  }
  const groups = [...g.values()].sort((a, b) => b[1] - a[1] || b[2] - a[2]);
  const biggest = live.sort((a, b) => (b.s || 0) - (a.s || 0)).slice(0, top);
  return { used, files, trash, trashFiles, groups, biggest };
}

/** Isi folder: jumlah folder, file, dan total ukuran (item di sampah tidak dihitung). */
export function folderStats(descendants) {
  let folders = 0, files = 0, bytes = 0;
  for (const x of descendants) {
    if (x.t) continue;
    if (x.k === 'folder') folders++;
    else { files++; bytes += x.s || 0; }
  }
  return { folders, files, bytes };
}

/** Nama dasar untuk mencari duplikat: "foto (1).jpg", "foto - Salinan.jpg", "Copy of foto.jpg" -> "foto.jpg". */
export function dupeName(n) {
  let s = String(n || '').toLowerCase().trim();
  const dot = s.lastIndexOf('.');
  let ext = dot > 0 && s.length - dot <= 12 ? s.slice(dot) : '';
  let b = ext ? s.slice(0, dot) : s;
  b = b.replace(/^(copy of|salinan dari)\s+/, '');
  for (let i = 0; i < 3; i++) b = b.replace(/\s*\(\d+\)$/, '').replace(/\s*-\s*(salinan|copy)(\s*\(\d+\))?$/, '').trim();
  return b + ext;
}

/**
 * File duplikat (nama dasar dan ukuran sama), seperti "Bersihkan ruang" di Google One.
 * Hasil: [{ size, items, keep, extra }] urut dari yang paling banyak membuang ruang.
 * keep: item yang disarankan disimpan (berbintang, lalu yang namanya tanpa nomor, lalu yang paling lama).
 */
export function findDupes(list, alive) {
  const m = new Map();
  for (const it of list) {
    if (it.k !== 'file' || it.vh || it.broken || !(it.s > 0) || !alive(it)) continue;
    const k = `${it.s}|${dupeName(it.n)}`;
    const a = m.get(k);
    if (a) a.push(it); else m.set(k, [it]);
  }
  const out = [];
  for (const items of m.values()) {
    if (items.length < 2) continue;
    const score = (x) => (x.st ? 0 : 1) * 4 + (dupeName(x.n) === String(x.n || '').toLowerCase() ? 0 : 1) * 2;
    items.sort((a, b) => score(a) - score(b) || (a.c || a.e || 0) - (b.c || b.e || 0));
    out.push({ size: items[0].s, items, keep: items[0], extra: items.slice(1) });
  }
  return out.sort((a, b) => b.size * b.extra.length - a.size * a.extra.length);
}
