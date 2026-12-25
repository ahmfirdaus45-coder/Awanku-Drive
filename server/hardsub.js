// Subtitel yang "nempel" di gambar (hardsub) dibaca jadi file subtitel terpisah, supaya bisa ditampilkan di posisi
// tetap saat gambar di-zoom (permintaan Iyos 25 Des: hardsub Indonesia di Anime/Movie kepotong waktu layar
// dibesarkan). Tidak diterjemahkan.
//   1. video diunduh utuh dari Telegram ke disk server;
//   2. ffmpeg mengambil bagian bawah layar 3 kali per detik (abu-abu, diperkecil);
//   3. tiap gambar dicari tulisannya (piksel terang yang dekat garis tepi gelap, ciri huruf subtitel); gambar
//      berurutan dengan tulisan yang sama jadi satu baris subtitel, lengkap dengan waktu mulai dan selesainya;
//   4. satu gambar per baris dibaca Gemini (OCR, 40 gambar per permintaan), lalu disusun jadi SRT.
// Hasilnya "<nama video>.hardsub.srt". Pemutar menampilkannya hanya saat layar di-zoom ("Isi layar"), karena saat
// tidak di-zoom tulisan aslinya sudah terlihat di gambar.
import { spawn } from 'node:child_process';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { pngGray, buildSrt, OCR_BATCH } from './imgsub.js';

export const FPS = 3;
const OUT_W = 640;
const BAND = 0.32; // bagian bawah layar yang dibaca

const baseOf = (n) => { const i = n.lastIndexOf('.'); return i > 0 ? n.slice(0, i) : n; };
/** Nama file hasil: "Ep 01.mkv" -> "Ep 01.hardsub.srt". */
export const hardsubName = (videoName) => `${baseOf(videoName)}.hardsub.srt`;
export const isHardsubName = (n) => /\.hardsub\.(srt|vtt|ass|ssa)$/i.test(n || '');

/**
 * Piksel tulisan subtitel di satu gambar abu-abu (w*h): terang (>= 185) dengan piksel gelap (<= 70) di dekatnya
 * (garis tepi huruf). Hasil { n, idx (Int32Array nomor piksel), y0, y1, mask (Uint8Array w*h) }.
 */
export function textMask(g, w, h) {
  const mask = new Uint8Array(w * h);
  const rows = new Int32Array(h);
  const idx = [];
  const d = 2;
  for (let y = d; y < h - d; y++) {
    for (let x = d; x < w - d; x++) {
      const i = y * w + x;
      if (g[i] < 185) continue;
      if (g[i - d] > 70 && g[i + d] > 70 && g[i - d * w] > 70 && g[i + d * w] > 70) continue;
      mask[i] = 1;
      idx.push(i);
      rows[y]++;
    }
  }
  // Barisan piksel yang rapat berisi huruf; ambil kelompok terbesar (celah sampai 6 piksel masih satu kelompok,
  // jadi subtitel dua baris tetap utuh). Bintik terang di latar tidak ikut memperlebar potongan gambar.
  const dense = Math.max(3, Math.round(w * 0.004));
  let best = null, run = null, gap = 0;
  for (let y = 0; y <= h; y++) {
    if (y < h && rows[y] >= dense) {
      if (!run) run = { y0: y, y1: y, n: 0 };
      run.y1 = y; run.n += rows[y]; gap = 0;
    } else if (run && ++gap > 6) {
      if (!best || run.n > best.n) best = run;
      run = null;
    }
  }
  if (run && (!best || run.n > best.n)) best = run;
  return { n: idx.length, idx: Int32Array.from(idx), y0: best ? best.y0 : h, y1: best ? best.y1 : -1, mask };
}

/** Seberapa mirip tulisan dua gambar (0..1), dengan kelonggaran geser 1 piksel. */
export function similar(a, b, w) {
  if (!a.n && !b.n) return 1;
  if (!a.n || !b.n) return 0;
  const hit = (idx, mask) => {
    let c = 0;
    for (const i of idx) {
      if (mask[i] || mask[i - 1] || mask[i + 1] || mask[i - w] || mask[i + w]) c++;
    }
    return c;
  };
  return (hit(a.idx, b.mask) + hit(b.idx, a.mask)) / (a.n + b.n);
}

/**
 * Pemisah baris subtitel: push(i, g) per gambar (nomor urut, piksel), end() di akhir. Hasil lewat onLine({ a, b, g, y0, y1 })
 * (waktu dalam ms). Gambar tanpa tulisan menutup baris; tulisan yang berubah membuka baris baru. Baris yang cuma
 * muncul di satu gambar dibuang (kilasan papan nama, dsb.).
 */
export function segmenter(w, h, onLine, { fps = FPS, min = 0.0012, same = 0.8 } = {}) {
  let cur = null;
  const close = () => {
    if (cur && cur.end > cur.start) {
      const mid = cur.keep[Math.floor(cur.keep.length / 2)];
      onLine({ a: (cur.start * 1000) / fps, b: ((cur.end + 1) * 1000) / fps, g: mid.g, y0: mid.y0, y1: mid.y1 });
    }
    cur = null;
  };
  return {
    push(i, g) {
      const m = textMask(g, w, h);
      if (m.n < min * w * h || m.y1 < m.y0) { close(); return; } // tanpa tulisan, atau cuma bintik terang tersebar
      if (cur && i === cur.end + 1 && similar(cur.m, m, w) >= same) {
        cur.end = i;
        cur.m = m; // bandingkan dengan gambar terakhir: latar boleh berubah pelan-pelan
        if (cur.keep.length < 9 && (i - cur.start) % 2 === 0) cur.keep.push({ g, y0: m.y0, y1: m.y1 });
        return;
      }
      close();
      cur = { start: i, end: i, m, keep: [{ g, y0: m.y0, y1: m.y1 }] };
    },
    end() { close(); },
  };
}

/** Potong gambar satu baris ke bagian yang berisi tulisan (plus bingkai), jadi PNG. */
export function linePng(line, w, h) {
  const pad = 8;
  const ok = line.y1 >= line.y0;
  const y0 = ok ? Math.max(0, line.y0 - pad) : 0, y1 = ok ? Math.min(h - 1, line.y1 + pad) : h - 1;
  return pngGray(w, y1 - y0 + 1, line.g.subarray(y0 * w, (y1 + 1) * w));
}

/** Baris berurutan yang teksnya sama digabung; yang kosong dibuang. */
export function mergeLines(lines) {
  const out = [];
  for (const l of lines) {
    const t = String(l.t || '').replace(/\r\n?/g, '\n').split('\n').map((x) => x.trim()).filter(Boolean).join('\n');
    if (!t) continue;
    const last = out[out.length - 1];
    if (last && last.t === t && l.a - last.b < 1000) last.b = l.b;
    else out.push({ a: l.a, b: l.b, t });
  }
  return out;
}

const run = (cmd, args) => new Promise((res, rej) => {
  const p = spawn(cmd, args);
  let out = '', err = '';
  p.stdout.on('data', (c) => { out += c; });
  p.stderr.on('data', (c) => { err += c; });
  p.on('error', rej);
  p.on('close', (code) => (code === 0 ? res(out) : rej(new Error(`${cmd} gagal (${code}): ${err.slice(-200)}`))));
});

/** Ukuran gambar video (lebar, tinggi, rasio piksel). */
async function probe(file) {
  const o = await run('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height,sample_aspect_ratio', '-of', 'json', file]);
  const s = JSON.parse(o).streams?.[0];
  if (!s?.width) throw new Error('bukan video');
  const [sn, sd] = String(s.sample_aspect_ratio || '1:1').split(':').map(Number);
  return { w: s.width, h: s.height, sar: sn > 0 && sd > 0 ? sn / sd : 1 };
}

/** Ukuran gambar pita bawah yang dihasilkan bandFrames. */
export function bandSize({ w, h, sar = 1 }) {
  const bandH = Math.max(2, Math.round(h * BAND));
  const outH = Math.max(16, Math.round((bandH * OUT_W) / (w * sar) / 2) * 2);
  return { bandH, w: OUT_W, h: outH };
}

/** Jalankan ffmpeg dan serahkan tiap gambar pita bawah ke onFrame(i, g). */
async function bandFrames(file, info, onFrame, signal) {
  const { bandH, w, h } = bandSize(info);
  // Bingkai yang tidak jadi acuan (B-frame) tidak didekode: 2-3x lebih cepat, sisanya tetap jauh di atas 3 per detik
  const ff = spawn('ffmpeg', ['-v', 'error', '-threads', '0', '-skip_frame', 'noref', '-i', file, '-an', '-sn', '-dn',
    '-vf', `fps=${FPS},crop=iw:${bandH}:0:ih-${bandH},scale=${w}:${h},format=gray`,
    '-f', 'rawvideo', '-pix_fmt', 'gray', 'pipe:1']);
  const kill = () => ff.kill('SIGKILL');
  signal?.addEventListener('abort', kill, { once: true });
  let err = '';
  ff.stderr.on('data', (c) => { if (err.length < 2000) err += c; });
  // Tanpa penangan 'error' (mis. ffmpeg tidak ada), seluruh server ikut mati
  const closed = new Promise((r) => { ff.on('close', r); ff.on('error', (e) => { err += e.message; r(-1); }); });
  const size = w * h;
  let buf = Buffer.alloc(0), i = 0;
  try {
    for await (const c of ff.stdout) {
      buf = buf.length ? Buffer.concat([buf, c]) : c;
      while (buf.length >= size) {
        onFrame(i++, new Uint8Array(buf.subarray(0, size)));
        buf = buf.subarray(size);
      }
    }
    const code = await closed;
    if (signal?.aborted) throw new Error('CANCELLED');
    if (code !== 0 && !i) throw new Error(`ffmpeg gagal membaca video: ${err.slice(-200)}`);
  } finally {
    signal?.removeEventListener('abort', kill);
    kill();
  }
  return { w, h, frames: i };
}

/** Unduh file Drive utuh ke `file` (beberapa potongan sekaligus). read(off, len) -> Uint8Array. */
export async function download(read, size, file, { parallel = 6, piece = 4 * 1024 * 1024, signal } = {}) {
  const fh = await fsp.open(file, 'w');
  try {
    let next = 0;
    const work = async () => {
      while (next < size) {
        if (signal?.aborted) throw new Error('CANCELLED');
        const off = next;
        next += piece;
        const u = await read(off, Math.min(piece, size - off));
        await fh.write(u, 0, u.length, off);
      }
    };
    await Promise.all(Array.from({ length: parallel }, work));
  } finally { await fh.close(); }
}

/** Baris subtitel dari file video di disk (tanpa OCR). Hasil { w, h, lines, frames }. */
export async function hardsubLines(file, { signal } = {}) {
  const info = await probe(file);
  const { w, h } = bandSize(info);
  const lines = [];
  const seg = segmenter(w, h, (l) => lines.push(l));
  const r = await bandFrames(file, info, (i, g) => seg.push(i, g), signal);
  seg.end();
  return { w, h, lines, frames: r.frames };
}

/**
 * Baca hardsub satu video: unduh, cari baris-barisnya, OCR. ocr(pngs) -> { t: [...] }. Hasil
 * { text (SRT), lines, requests, found } ; text kosong kalau tidak ada tulisan subtitel yang terbaca.
 */
export async function readHardsub(read, size, { ocr, work, signal, batch = OCR_BATCH, onProg, fetchTo = null, onFound, ocrParallel = 3 } = {}) {
  await fsp.mkdir(work, { recursive: true });
  const file = path.join(work, 'hardsub-video');
  try {
    onProg?.(0, 3);
    if (fetchTo) await fetchTo(file); else await download(read, size, file, { signal });
    onProg?.(1, 3);
    const { w, h, lines, frames } = await hardsubLines(file, { signal });
    await fsp.rm(file, { force: true }).catch(() => {});
    onProg?.(2, 3);
    onFound?.(lines.length);
    // Subtitel normal 15-25 baris per menit. Jauh lebih banyak berarti yang terdeteksi kebanyakan latar (bukan tulisan):
    // jangan habiskan jatah Gemini untuk itu
    const minutes = frames / FPS / 60;
    if (minutes > 1 && lines.length > minutes * 45) throw new Error(`terlalu banyak baris terdeteksi (${lines.length} dalam ${Math.round(minutes)} menit)`);
    if (lines.length < 5) return { text: '', lines: 0, requests: 0, found: lines.length };
    const texts = new Array(lines.length).fill('');
    let requests = 0, doneN = 0, next = 0;
    // Beberapa permintaan sekaligus: satu permintaan 40 gambar bisa makan semenit lebih
    const worker = async () => {
      while (next < lines.length) {
        if (signal?.aborted) throw new Error('CANCELLED');
        const i = next;
        next += batch;
        const part = lines.slice(i, i + batch);
        const j = await ocr(part.map((l) => linePng(l, w, h)));
        requests++;
        (j?.t || []).forEach((t, k) => { texts[i + k] = t; });
        doneN += part.length;
        onProg?.(2 + (doneN / lines.length) * 0.99, 3);
      }
    };
    await Promise.all(Array.from({ length: Math.max(1, ocrParallel) }, worker));
    const merged = mergeLines(lines.map((l, k) => ({ a: l.a, b: l.b, t: texts[k] })));
    if (merged.length < 5) return { text: '', lines: 0, requests, found: lines.length };
    return { text: buildSrt(merged, merged.map((l) => l.t)), lines: merged.length, requests, found: lines.length };
  } finally {
    await fsp.rm(file, { force: true }).catch(() => {});
  }
}
