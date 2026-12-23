// Log GitHub Actions repo publik bisa dibaca siapa saja, jadi nama file, nama folder, dan alamat link tidak boleh
// tertulis di sana. Di log semuanya diganti nomor ("file 3 .mkv"); nama asli tetap tampil di aplikasi, karena
// catatan pemindahan disimpan di channel Telegram milik pengguna, bukan di GitHub.

const ids = new Map(); // nama asli -> samaran (nomor hanya berlaku di satu run)

/** Samaran untuk satu nama. Ekstensi tetap ditulis karena berguna untuk mencari masalah. */
export function samar(name, jenis = 'file') {
  const n = String(name ?? '').trim();
  if (!n) return jenis;
  if (!ids.has(n)) {
    const ext = jenis === 'file' ? (/\.[a-z0-9]{1,5}$/i.exec(n)?.[0] || '') : '';
    ids.set(n, `${jenis} ${ids.size + 1}${ext ? ` ${ext.toLowerCase()}` : ''}`);
  }
  return ids.get(n);
}

/** Teks bebas (mis. pesan galat alat unduh): nama yang sudah dikenal dan jalur di alamat web dibuang. */
export function bersih(text) {
  let s = String(text ?? '');
  for (const [n, v] of [...ids].sort((a, b) => b[0].length - a[0].length)) {
    if (n.length >= 4 && s.includes(n)) s = s.split(n).join(v);
  }
  // Jalur file kerja di runner memuat nama file asli
  s = s.replace(/(?:\/[\w.-]+)*\/awk\/[^\n"]*/g, '(file kerja)');
  return s.replace(/\b(https?:\/\/[^\s/"'<>)]+)\/[^\s"'<>)]*/gi, '$1/…');
}
