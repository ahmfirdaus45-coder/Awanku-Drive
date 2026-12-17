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
