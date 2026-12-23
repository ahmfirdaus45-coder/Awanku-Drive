// Penjaga unduhan dari Telegram (tanpa dependensi, dites di Node).
//
// Library Telegram memutus sambungan unduh yang diam 30 detik, dan pemutar video memang sering diam lebih lama dari
// itu (cadangan video sudah penuh). Kalau sambungan lalu macet, permintaannya menggantung selamanya: tidak ada galat,
// "Coba lagi" menunggu permintaan mati yang sama, dan video besar berhenti di tengah. Di sini sambungan yang tidak
// mengirim data apa pun selama `ms` dianggap macet dan diganti baru.

/**
 * run(key, fn): jalankan fn(); gagal dengan { stalled: true } kalau selama `ms` tidak ada satu pun permintaan lain di
 * sambungan `key` yang selesai. Koneksi lambat yang masih mengalir tidak dianggap macet. Waktu dihitung per detak,
 * jadi HP yang tertidur tidak dihitung sebagai macet.
 */
export function stallGuard({ ms = 12000, tick = 1000 } = {}) {
  const done = new Map(); // key -> jumlah permintaan yang sudah selesai
  return async function run(key, fn) {
    let seen = done.get(key) || 0;
    let idle = 0;
    let timer;
    const stall = new Promise((_, rej) => {
      timer = setInterval(() => {
        const n = done.get(key) || 0;
        if (n !== seen) { seen = n; idle = 0; return; }
        idle += tick;
        if (idle >= ms) rej(Object.assign(new Error('Sambungan ke Telegram macet'), { stalled: true }));
      }, tick);
    });
    const work = fn();
    work.catch(() => {}); // jawaban yang datang setelah dianggap macet diabaikan
    try {
      const r = await Promise.race([work, stall]);
      done.set(key, (done.get(key) || 0) + 1);
      return r;
    } finally { clearInterval(timer); }
  };
}

/** Buang sambungan unduh `sender` (Promise di daftar klien) supaya permintaan berikutnya membuat yang baru. */
export function retireSender(client, dcId, promise) {
  const map = client._exportedSenderPromises;
  if (!promise || map.get(dcId) !== promise) return false; // sudah diganti permintaan lain
  map.delete(dcId);
  clearTimeout(client._exportedSenderReleaseTimeouts.get(dcId));
  client._exportedSenderReleaseTimeouts.delete(dcId);
  Promise.resolve(promise).then((s) => s?.disconnect?.()).catch(() => {});
  return true;
}
