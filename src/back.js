/**
 * Tombol kembali (Android / browser): tutup lapisan paling atas dulu, baru naik folder.
 * Urutan: dialog/menu → halaman Pengaturan → pratinjau → daftar transfer → mode pilih → pencarian → filter jenis
 * → folder induk → tab Drive Saya → keluar.
 */
export function backStep(s) {
  if (s.ov) return 'ov';
  if (s.set) return 'set';
  if (s.pv) return 'pv';
  if (s.jobs) return 'jobs';
  if (s.sel) return 'sel';
  if (s.q) return 'q';
  if (s.type) return 'type';
  if (s.tab === 'home' && s.folder && s.folder !== 'root') return 'up';
  if (s.tab && s.tab !== 'home') return 'home';
  return 'exit';
}

/** "Tekan sekali lagi untuk keluar": true kalau tekanan kedua datang dalam `gap` ms. */
export function exitGate(gap = 2000) {
  let last = -Infinity;
  return (now) => {
    if (now - last <= gap) { last = -Infinity; return true; }
    last = now;
    return false;
  };
}
