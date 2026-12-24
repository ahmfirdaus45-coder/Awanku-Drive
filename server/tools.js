// Alat unduh (aria2, gdown, megatools, ffmpeg, pembuka arsip) dipasang di latar belakang oleh workflow sementara
// server sudah login dan membaca Drive. Sebelum alatnya dipakai, tunggu file penanda `busy` hilang.
import fs from 'node:fs';

const BUSY = process.env.AWK_TOOLS || '/tmp/awk-tools';

/** Menunggu pemasangan alat selesai. Langsung selesai kalau tidak ada penandanya (mis. di komputer sendiri). */
export async function toolsReady({ busy = BUSY, max = 6 * 60 * 1000, step = 250 } = {}) {
  const t = Date.now();
  while (fs.existsSync(busy) && Date.now() - t < max) await new Promise((r) => setTimeout(r, step));
  if (fs.existsSync(`${busy}.gagal`)) throw new Error('Alat unduh gagal dipasang di server, dicoba lagi otomatis');
}
