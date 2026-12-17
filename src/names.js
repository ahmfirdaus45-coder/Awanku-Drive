// Nama file/folder unik di dalam satu folder, seperti Dropbox dan OneDrive: "foto.jpg" -> "foto (1).jpg".

/** Pisahkan nama dan ekstensi. Folder tidak punya ekstensi; ".bashrc" juga tidak. */
export function splitExt(name, isDir = false) {
  const dot = isDir ? -1 : name.lastIndexOf('.');
  return dot > 0 && name.length - dot <= 12 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
}

/**
 * Kembalikan nama yang belum ada di `used` (Set berisi nama huruf kecil), lalu catat di `used`.
 * Kalau nama sudah berakhiran " (n)", nomor dilanjutkan, bukan ditumpuk.
 */
export function uniqueName(used, name, isDir = false) {
  if (!used.has(name.toLowerCase())) { used.add(name.toLowerCase()); return name; }
  const [b, ext] = splitExt(name, isDir);
  const m = /^(.*) \((\d+)\)$/.exec(b);
  const base = m ? m[1] : b;
  let i = m ? Number(m[2]) + 1 : 1;
  let cand = `${base} (${i})${ext}`;
  while (used.has(cand.toLowerCase())) cand = `${base} (${++i})${ext}`;
  used.add(cand.toLowerCase());
  return cand;
}

/** Nama salinan seperti di Windows/OneDrive: "laporan - Salinan.pdf", diberi nomor bila sudah ada. */
export function copyName(used, name) {
  const [base, ext] = splitExt(name);
  return uniqueName(used, `${base} - Salinan${ext}`);
}
