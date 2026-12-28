/**
 * Tombol kembali (Android / browser): tutup lapisan paling atas dulu, baru naik folder.
 * Saat aplikasi terkunci: hanya tutup dialog "Lupa PIN?"; selain itu jangan sentuh apa pun di balik layar kunci
 * ('lock' = biarkan aplikasi ke latar, layar kunci tetap tampil).
 * Urutan: dialog/menu → pemutar musik layar penuh → pratinjau → halaman Pengaturan → daftar transfer → riwayat pencarian → mode pilih → pencarian → filter jenis
 * → folder induk → tab Drive Saya → keluar.
 */
export function backStep(s) {
  if (s.lock) return s.ask ? 'ask' : 'lock';
  if (s.ov) return 'ov';
  if (s.mus) return 'mus';
  // Pratinjau bisa dibuka dari Pengaturan (File offline) dan tampil di atasnya, jadi ditutup duluan
  if (s.pv) return 'pv';
  if (s.set) return 'set';
  if (s.jobs) return 'jobs';
  if (s.qh) return 'qh';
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
