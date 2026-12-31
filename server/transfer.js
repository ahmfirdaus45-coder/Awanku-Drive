// Pemindahan dari link ke Awanku Drive, dijalankan di GitHub Actions (workflow "Pindah dari link").
//
// Antrean disimpan sebagai pesan catatan (#awkjob) di channel Drive milik pengguna sendiri.
// Aplikasi menambah catatan lalu "membangunkan" workflow; runner ini mengerjakan semua catatan yang
// antre satu per satu, menulis progres ke catatan itu, dan menyambung dirinya sendiri ke run baru
// sebelum batas 6 jam GitHub tercapai. File yang sudah ada (nama + ukuran sama) dilewati, jadi
// pemindahan yang terputus/gagal cukup dijalankan ulang.
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import tg from 'telegram';
import { StringSession } from 'telegram/sessions/index.js';
import { Drive, speedText } from './drive.js';
import { resolveLink, walk, run as sh, QuotaError, safeName, permanent, gMeta, gPublicInfo } from './sources.js';
import { toolsReady } from './tools.js';
import { shortLink, classify, brokenDriveName } from './links.js';
import { googleAuth } from './gauth.js';
import { clipName, freeName } from './meta.js';
import { slotAfter, retryShown, stillWaiting, EARLY, quotaBreaker, runQueue, sameLink, diskBook } from './slot.js';
import { guessMime, hasKnownExt, nameWithExt, SNIFF_BYTES } from '../src/mime.js';
import { samar, bersih } from './samar.js';
import { serveRange, thumbTimes } from './rangesrv.js';
import { isArchive, volume, archiveTitle, mark, unpack } from './arsip.js';
import { makeOffline } from './offline.js';
import { asmrAll, makeEar } from './asmr.js';
import { dlsiteAll } from './dlsite.js';
import { hardsubTitles } from '../src/hardlist.js';
import { telegramReader, telegramDownload, translateAll, makeTranslator, makeGemini, readText } from './subs.js';
import { categoryOf, exchangeKey, collect, wrapFor, store, unseal, listItems } from './claude.js';

const { TelegramClient } = tg;
const env = process.env;
const T0 = Date.now();
const MIN = 60 * 1000;
const IDLE_POLL = Number(env.AWK_IDLE_POLL || 10 * 1000);
const PARALLEL = Math.max(1, Math.min(5, Number(env.AWK_PARALLEL || 3))); // pemindahan yang berjalan bersamaan
const WARM = Number(env.AWK_WARM_MIN ?? 15) * MIN; // setelah ada pemindahan, server tetap menyala selama ini supaya link berikutnya langsung jalan
const SOFT = Number(env.AWK_SOFT_MIN || 320) * MIN; // jangan mulai file baru lewat dari ini
const HARD = Number(env.AWK_HARD_MIN || 345) * MIN; // hentikan transfer yang sedang jalan (job dibatasi 355 menit)
const WORK = env.AWK_WORK || '/tmp/awk';
const CLEANING = env.AWK_CLEANING || '/tmp/awk-cleaning'; // ada selama alat bawaan runner dihapus di latar belakang
const MAX_CHAIN = 60;
const SAVE_MS = Number(env.AWK_SAVE_MS || 20000); // 10 detik ternyata membuat Telegram minta jeda ~3 menit terus-menerus (28 Des)
// Jeda yang diminta Telegram untuk menyimpan catatan, berlaku untuk semua pemindahan. slow: jarak simpan dilipatgandakan.
const editRest = { until: 0, slow: 1, at: 0 };
const QUOTA_WAIT = 345 * MIN; // jeda sebelum file yang kena batas unduhan dicoba lagi (jadwal berkala tiap 6 jam)
const QUOTA_ROUNDS = 4;
// 16 bagian lewat 1+4 sambungan: tanpa jeda dari Telegram (~17 MB/dtk). 32 lewat 1+8 kena jeda terus (~1 MB/dtk).
const UP_WORKERS = Number(env.AWK_UP_WORKERS || 16);
const HELPER_WORKERS = Number(env.AWK_UP_WORKERS2 || 48); // batas atas untuk akun pengunggah kedua (naik bertahap) // bagian file yang dikirim bersamaan (dibagi ke semua sambungan)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Log repo publik terbuka untuk umum: nama file ditulis lewat samar(), sisanya disaring bersih()
/** Nama baru dari pengguna tanpa ekstensi: ekstensi file aslinya dipertahankan (mis. "Film" -> "Film.mkv"). */
function withExt(nm, orig) {
  if (/\.[a-z0-9]{2,5}$/i.test(nm)) return nm;
  const ext = /\.[a-z0-9]{2,5}$/i.exec(orig || '')?.[0];
  return ext ? nm + ext : nm;
}
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a.map((x) => bersih(x)));
const elapsed = () => Date.now() - T0;

// Dibatalkan dari GitHub: keluar segera supaya log tetap tersimpan (bukan dipaksa berhenti)
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { log(`Dihentikan (${sig})`); process.exit(130); });

const hard = new AbortController();
setTimeout(() => hard.abort(), Math.max(0, HARD - elapsed())).unref();

// ---------- GitHub: sambung ke run berikutnya ----------
const GH = env.GITHUB_API_URL || 'https://api.github.com';
async function gh(p, init = {}) {
  const r = await fetch(`${GH}/repos/${env.GITHUB_REPOSITORY}${p}`, {
    ...init,
    headers: { Authorization: `Bearer ${env.GITHUB_TOKEN}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', ...(init.headers || {}) },
  });
  if (!r.ok && r.status !== 204) throw new Error(`GitHub ${r.status}`);
  return r.status === 204 ? null : r.json();
}
async function chain(reason) {
  const n = Number(env.AWK_LANJUT || 0) + 1;
  if (n > MAX_CHAIN) { log('Batas sambungan run tercapai, berhenti'); return false; }
  try {
    const runs = await gh(`/actions/workflows/transfer.yml/runs?per_page=20`);
    const waiting = (runs.workflow_runs || []).some((r) => String(r.id) !== env.GITHUB_RUN_ID && ['queued', 'pending', 'waiting', 'requested'].includes(r.status));
    if (!waiting) {
      await gh(`/actions/workflows/transfer.yml/dispatches`, {
        method: 'POST',
        body: JSON.stringify({ ref: env.GITHUB_REF_NAME || 'main', inputs: { channel: env.AWK_CHANNEL || '', lanjut: String(n) } }),
      });
    }
    log(`Disambung ke run berikutnya (${reason})`);
    return true;
  } catch (e) {
    log('Gagal menyambung run:', e.message);
    return false;
  }
}

// ---------- alat bantu ----------
async function freeBytes(dir) {
  try { const s = await fs.statfs(dir); return s.bavail * s.bsize; } catch { return Infinity; }
}

async function readHead(abs) {
  const fh = await fs.open(abs, 'r');
  try {
    const buf = Buffer.alloc(SNIFF_BYTES);
    const { bytesRead } = await fh.read(buf, 0, SNIFF_BYTES, 0);
    return new Uint8Array(buf.subarray(0, bytesRead));
  } finally { await fh.close(); }
}

async function makeThumb(abs, mime, dir, ats = null) {
  const video = mime.startsWith('video/');
  if (!video && !/^image\/(jpeg|png|webp|gif)$/.test(mime)) return null;
  const signal = AbortSignal.timeout(90 * 1000);
  try {
    const pr = await sh('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height:format=duration', '-of', 'json', abs], { signal, quiet: true });
    const j = JSON.parse(pr.out.slice(pr.out.indexOf('{')));
    const w = j.streams?.[0]?.width || 0, h = j.streams?.[0]?.height || 0;
    const dur = Math.round(Number(j.format?.duration) || 0);
    if (!w || !h) return null;
    const out = path.join(dir, 'awk-thumb.jpg');
    const vf = w >= h ? 'scale=320:-2' : 'scale=-2:320';
    // ats: titik waktu yang dicoba berurutan (dipakai saat hanya potongan awal file yang ada)
    for (const t of video ? ats || thumbTimes(dur) : [0]) {
      await fs.rm(out, { force: true });
      const r = await sh('ffmpeg', ['-y', '-v', 'error', ...(video && t ? ['-ss', String(t)] : []), '-i', abs, '-frames:v', '1', '-vf', vf, '-q:v', '6', out], { signal, quiet: true });
      const st = await fs.stat(out).catch(() => null);
      if (r.code !== 0 || !st || st.size < 600) continue; // gambar sangat kecil biasanya layar hitam polos
      if (st.size > 200 * 1024) return null;
      return { path: out, w, h, dur, video };
    }
    return null;
  } catch {
    return null;
  }
}

const fmtB = (b) => (b >= 1 << 30 ? `${(b / (1 << 30)).toFixed(2)} GB` : b >= 1 << 20 ? `${(b / (1 << 20)).toFixed(1)} MB` : `${Math.round(b / 1024)} KB`);

// ---------- satu pemindahan ----------
class Job {
  constructor(drive, data) {
    this.drive = drive;
    this.d = data;
    this.next = 0;
    this.saving = null;
    // Dibatalkan dari aplikasi: unduhan/unggahan yang sedang berjalan langsung diputus. Dulu pembatalan baru terbaca saat ada
    // kemajuan, jadi unduhan yang diam tetap memegang giliran dan link berikutnya ikut menunggu.
    this.stopper = new AbortController();
    this.signal = AbortSignal.any([hard.signal, this.stopper.signal]);
    this.up = 0; // byte yang sudah selesai diunggah di run ini
    this.hist = []; // [waktu, byte terunggah] beberapa menit terakhir, untuk kecepatan & sisa waktu yang stabil
  }
  cancel() { this.cancelled = true; this.stopper.abort(); }
  /** Tiap 15 detik cek pembatalan, juga saat tidak ada kemajuan yang disimpan. Hasil: fungsi untuk berhenti. */
  watch(every = 15000) {
    let busy = false;
    const t = setInterval(async () => {
      if (busy || this.cancelled) return;
      busy = true;
      try { const now = await this.drive.job(this.d.msgId, { maxFlood: 0, tries: 0, timeout: 20000 }); if (now?.st === 'batal' || now === null) this.cancel(); } catch {} finally { busy = false; }
    }, every);
    t.unref?.();
    return () => clearInterval(t);
  }
  /** Kecepatan unggah rata-rata ~3 menit terakhir (byte/dtk), disimpan sebagai `v` di catatan. */
  speed(now = Date.now()) {
    const p = this.up + (this.d.cur?.ph === 'unggah' ? this.d.cur.b || 0 : 0);
    this.hist.push([now, p]);
    while (this.hist.length > 2 && now - this.hist[1][0] >= 180 * 1000) this.hist.shift();
    const [t0, p0] = this.hist[0];
    if (now - t0 >= 20 * 1000) this.d.v = Math.max(0, Math.round((p - p0) / ((now - t0) / 1000)));
  }
  /**
   * Simpan progres ke catatan (paling sering tiap 10 detik kecuali `force`). Pembatalan dari aplikasi dihormati.
   * Kalau Telegram minta jeda lama, simpanan biasa dilewati sampai jedanya habis (pemindahan tidak ikut berhenti).
   */
  async save(force = false, maxWait = Infinity) {
    if (!force && Date.now() < this.next) return;
    // Telegram sedang minta jeda: simpanan di tengah jalan dilewati, hanya hasil akhir (maxWait tak terbatas) yang ditunggu
    if (Date.now() < editRest.until && (!force || editRest.until - Date.now() > maxWait * 1000)) { this.next = Math.max(this.next, editRest.until); return; }
    if (editRest.slow > 1 && Date.now() - editRest.at > 10 * MIN) { editRest.slow = 1; }
    if (this.saving) { await this.saving.catch(() => {}); if (!force) return; }
    this.next = Date.now() + SAVE_MS * editRest.slow * Math.max(1, beatJobs.size); // berjalan bersamaan: catatan bergantian disimpan, supaya Telegram tidak minta jeda
    const maxFlood = force ? maxWait : 20;
    this.saving = (async () => {
      const now = await this.drive.job(this.d.msgId, { maxFlood, tries: 3 }).catch((e) => { if (e.seconds) throw e; return undefined; }); // undefined = gagal baca, null = catatan dihapus
      if (now?.st === 'batal' || now === null) this.cancel();
      if (this.cancelled && this.d.st !== 'batal') { this.d.st = 'batal'; this.d.cur = null; }
      this.d.upd = Date.now();
      // Login Google di server dicabut/kedaluwarsa: tandai supaya aplikasi meminta Sambungkan ulang
      if (gauth?.dead()) this.d.gx = 1; else delete this.d.gx;
      this.speed(this.d.upd);
      await this.drive.saveJob(this.d, { maxFlood });
    })().finally(() => { this.saving = null; });
    await this.saving.catch((e) => {
      if (e.seconds) { editRest.until = Date.now() + e.seconds * 1000 + 1000; editRest.at = Date.now(); editRest.slow = Math.min(4, editRest.slow * 2); this.next = Date.now() + e.seconds * 1000 + 1000; log(`Progres disimpan lagi setelah jeda Telegram ${e.seconds} detik`); }
      else log('Catatan gagal disimpan:', e.message);
    });
  }
}

// Detak tiap menit di log: kelihatan apakah server masih bergerak dan sedang di tahap apa
const beatJobs = new Set(); // catatan yang sedang dikerjakan (bisa beberapa sekaligus)
// Login Google pemilik (izin baca Drive saja), dari secret AWK_GOOGLE_AUTH. Tanpa itu: kunci API / unduhan anonim.
const gauth = googleAuth(env.AWK_GOOGLE_AUTH || '', { log: (...a) => log(...a) });

setInterval(() => {
  for (const d of beatJobs) { const c = d.cur; if (c) log(`… ${c.ph === 'unduh' ? 'mengambil' : c.ph === 'unggah' ? 'mengunggah' : 'menunggu'}${c.ph === 'unduh' || c.ph === 'unggah' ? ` ${samar(c.n)}` : ''}${c.s ? ` ${fmtB(c.b || 0)}/${fmtB(c.s)}` : ''} · total ${d.fd || 0}/${d.ft || 0} file`); }
}, 60000).unref();

async function processJob(drive, d, slot = 0) {
  const job = new Job(drive, d);
  const off = job.watch();
  try { return await doJob(drive, d, slot, job); } finally { off(); }
}

async function doJob(drive, d, slot, job) {
  const W = path.join(WORK, `p${slot}`); // ruang kerja sendiri: pemindahan lain bisa berjalan bersamaan
  await fs.mkdir(W, { recursive: true });
  const dk = (k) => `${slot}/${k}`;
  const gkey = env.GDRIVE_API_KEY || '';
  d.st = 'jalan';
  d.rn = (d.rn || 0) + 1;
  d.t0 ||= Date.now();
  d.err = '';
  d.cur = { n: 'Server mulai, membaca isi link…', ph: 'baca' };
  await job.save(true, 15); // jeda Telegram untuk catatan tidak menahan pemindahannya

  if (job.cancelled) return 'batal';
  // Sisa upload setengah jadi dari run sebelumnya: buang supaya tidak dobel
  if (d.it && drive.files.get(d.it)?.broken) { log('Membersihkan upload yang terputus'); await drive.removeItem(d.it); }
  d.it = null;
  // Sisa arsip dari pemindahan sebelumnya di run yang sama
  for (const x of ['vol', 'isi']) await fs.rm(path.join(W, x), { recursive: true, force: true });

  // Folder tujuan dibaca ulang: run bisa sudah berjam-jam hidup, sedangkan foldernya baru dibuat atau diubah di HP.
  // Dulu folder yang tidak dikenal diam-diam diganti Drive Saya, jadi file "nyasar" ke akar.
  const baru = drive.catchUp ? await drive.catchUp().catch(() => 0) : 0;
  if (baru) log(`${baru} folder baru dari aplikasi dikenali`);
  let dest0 = 'root';
  if (d.p && d.p !== 'root') {
    const tf = drive.folderNow ? await drive.folderNow(d.p) : drive.folders.get(d.p);
    if (!tf) return failJob(job, d, `Folder tujuan "${d.where || 'yang dipilih'}" tidak ditemukan (mungkin sudah dihapus). Pilih folder lain lalu tempel ulang link-nya.`);
    if (tf.t || inTrash(drive, tf)) return failJob(job, d, `Folder tujuan "${d.where || tf.n}" ada di Sampah. Pulihkan foldernya atau pilih folder lain, lalu tempel ulang link-nya.`);
    dest0 = d.p;
  }
  const folderCache = new Map();
  const folderFor = async (base, rel) => {
    let cur = base;
    for (const seg of rel) {
      const k = `${cur}/${seg.toLowerCase()}`;
      if (!folderCache.has(k)) folderCache.set(k, (await drive.ensureFolder(seg, cur)).id);
      cur = folderCache.get(k);
    }
    return cur;
  };

  const links = d.links || [];
  const single = links.length === 1;
  let failures = [];
  // Dipakai lintas putaran: sumber yang sedang membatasi tidak dihujani permintaan lagi
  const breaker = quotaBreaker();
  for (let pass = 1; pass <= 3; pass++) {
    failures = [];
    const quota = [];
    let total = 0, totalB = 0, done = 0, doneB = 0, skipped = 0;
    d.pass = pass;
    // Rincian yang tampil di aplikasi selama berjalan: ditahan batas unduhan (nq) dan gagal (nx) di putaran ini
    d.nq = 0; d.nx = 0;
    const tally = () => { d.nq = quota.length; d.nx = failures.length; };
    // Unggah satu file dari disk ke folder `fid`. Hasil 'waktu' kalau run harus berhenti, 'gagal', atau ''.
    const put = async (f, fid, name, k, dir) => {
      let bad = '';
      const size = (await fs.stat(f.abs)).size;
      if (drive.existing(fid, name, size)) { done++; doneB += size; d.fd = done; d.bd = doneB; return ''; }
      const mime = guessMime(name);
      d.cur = { k, n: name, ph: 'unggah', b: 0, s: size };
      const thumb = await makeThumb(f.abs, mime, dir);
      log(`Mengunggah ${samar(name)} (${fmtB(size)})${thumb ? ' + gambar kecil' : ''}`);
      const itemId = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
      d.it = itemId;
      await job.save(true, 5); // jeda Telegram untuk catatan tidak menahan unggahan (dulu bisa ~3 menit per file)
      const t1 = Date.now();
      try {
        await uploadVia(drive, f.abs, {
          name, parent: fid, mime, thumb, itemId, workers: UP_WORKERS, signal: job.signal,
          onProg: (b) => { if (d.cur) { d.cur.b = b; d.cur.v = Math.round(b / Math.max(1, (Date.now() - t1) / 1000)); } job.save(); },
        });
        d.it = null;
        done++;
        doneB += size;
        job.up += size;
        log(`Selesai: ${samar(name)} (${fmtB(size)}, ${Math.round((Date.now() - t1) / 1000)} dtk, ${speedText(size, Date.now() - t1)})`);
        const gone = await drive.dropBroken(fid, name, itemId).catch(() => 0);
        if (gone) log(`Sisa upload ${samar(name)} yang belum utuh dihapus (${gone})`);
      } catch (err) {
        if (hard.signal.aborted) return 'waktu';
        if (/AUTH_KEY|SESSION_REVOKED|USER_DEACTIVATED/.test(err.errorMessage || '')) throw err;
        await drive.removeItem(itemId).catch(() => {});
        d.it = null;
        bad = 'gagal';
        failures.push({ n: name, e: err.errorMessage || err.message });
        tally();
        log('Gagal unggah:', samar(name), '-', err.errorMessage || err.message);
      }
      d.fd = done; d.bd = doneB;
      await job.save();
      return bad;
    };

    // ---- arsip: isinya yang diunggah, arsipnya tidak ----
    const unpacked = (e) => { const x = (d.ax || []).find((v) => v.startsWith(mark(e.key) + ':')); return x ? Number(x.slice(8)) || 0 : null; };
    const stash = new Map(); // bagian-bagian arsip yang dipecah, menunggu lengkap: id -> { fid, list: [{ abs, name, i, e }] }
    /**
     * Keluarkan isi arsip lalu unggah ke folder tempat arsip itu berada. `vols`: [{ abs, name, e }] urut (satu untuk arsip
     * biasa). Tidak bisa dibuka (dikunci sandi, rusak): arsipnya diunggah apa adanya supaya tidak ada yang hilang.
     */
    const openArchive = async (vols, fid0, k, dir, { named = '', wait = false } = {}) => {
      const name = vols[0].name;
      const title = archiveTitle(name);
      d.cur = { k, n: `Mengeluarkan isi ${name}`, ph: 'baca' };
      log(`Mengeluarkan isi ${samar(name)}${vols.length > 1 ? ` (${vols.length} bagian)` : ''}`);
      await job.save();
      const tick = setInterval(() => { job.save(); }, 15000);
      const out = path.join(W, 'isi', mark(k + name));
      let fid = null, n = 0, bad = false, cnt = 0;
      try {
        for await (const { info, files } of unpack(vols[0].abs, out, { signal: job.signal, free: () => disk.free(freeBytes(WORK), slot), volumes: vols.map((v) => v.abs) })) {
          if (fid == null) {
            cnt = info.n;
            total += cnt - vols.length;
            totalB += info.size - vols.reduce((a, v) => a + (v.e?.size || 0), 0);
            d.ft = Math.max(d.ft || 0, total); d.bt = Math.max(d.bt || 0, totalB);
            // Biasanya langsung di folder yang sama. Dibuatkan folder kalau banyak file lepas akan berserakan di Drive utama,
            // atau namanya bentrok dengan file lain yang sudah ada di sana.
            const clash = info.top.some((x) => drive.existing(fid0, x.name) && !drive.existing(fid0, x.name, x.size));
            const wrap = named && cnt > 1 ? named : clash || (fid0 === 'root' && info.top.length > 1) ? title : '';
            fid = wrap ? await folderFor(fid0, [clipName(wrap)]) : fid0;
          }
          for (const f of files) {
            if (job.cancelled) return '';
            if (elapsed() > SOFT) return 'waktu';
            const nm = named && cnt === 1 ? withExt(named, f.name) : f.name;
            const r = await put(f, await folderFor(fid, f.rel.map(clipName)), nm, k, dir);
            if (r === 'waktu') return r;
            if (r) bad = true;
            n++;
            await fs.rm(f.abs, { force: true });
          }
        }
        if (!bad) {
          // Tandai selesai supaya putaran/run berikutnya tidak mengunduh arsip ini lagi
          d.ax = [...(d.ax || []), ...vols.filter((v) => v.e?.key).map((v, i) => `${mark(v.e.key)}:${i ? 0 : n}`)];
          await job.save();
        }
        log(`Isi ${samar(name)} selesai: ${n} file`);
        return '';
      } catch (err) {
        if (hard.signal.aborted) return 'waktu';
        if (job.cancelled) return '';
        if (!err.why) throw err;
        log(`${samar(name)} tidak dikeluarkan isinya: ${err.message}`);
        if (wait && err.why !== 'sandi') {
          // Bagian lain gagal diunduh: jangan simpan potongannya, semua bagian dicoba lagi bersama
          failures.push({ n: name, e: 'Bagian arsip lain belum terunduh', ...(quota.length ? { q: 1 } : {}) });
          tally();
          return '';
        }
        let kept = 0;
        for (const v of vols) {
          if (!(await fs.stat(v.abs).catch(() => null))) continue; // arsip sudah dihapus: isinya sudah keluar semua
          const r = await put(v, fid0, v.name, k, dir);
          if (r === 'waktu') return r;
          kept++;
        }
        if (!kept) failures.push({ n: name, e: err.message });
        else {
          const note = `${name}: ${err.message.toLowerCase()}, jadi disimpan sebagai arsip`;
          if (!(d.notes || []).includes(note)) d.notes = [...(d.notes || []), note].slice(-5);
        }
        tally();
        return '';
      } finally {
        clearInterval(tick);
        await fs.rm(out, { recursive: true, force: true });
      }
    };
    const openStash = async (id) => {
      const g = stash.get(id);
      stash.delete(id);
      g.list.sort((x, y) => x.i - y.i);
      const r = await openArchive(g.list, g.fid, g.k, g.dir, { named: g.named, wait: quota.length > 0 || (failures.length > 0 && pass < 3) });
      await fs.rm(g.dir, { recursive: true, force: true });
      return r;
    };

    for (let li = 0; li < links.length; li++) {
      const link = links[li];
      if (job.cancelled) return 'batal';
      if (elapsed() > SOFT) return 'waktu';
      let src;
      try {
        src = await resolveLink(link, { gkey, gauth, tmp: path.join(W, 'meta'), signal: job.signal, log });
      } catch (e) {
        if (hard.signal.aborted) return 'waktu';
        failures.push({ n: shortLink(link), e: e.message });
        tally();
        // Alamat link tidak ditulis (log repo publik), cukup jenisnya
        { const c = classify(link); log(`Gagal membaca link ${c?.kind === 'direct' ? 'unduhan langsung' : c?.label || ''} -`, bersih(e.message)); }
        continue;
      }
      if (src.note && !d.notes?.includes(src.note)) d.notes = [...(d.notes || []), src.note];
      // Nama dari pengguna dipakai untuk folder utama (satu link) atau nama file (satu file)
      // Folder yang isinya cuma satu file (mis. link berbagi satu video): file langsung ke folder tujuan, tanpa folder baru
      const flat = src.folder && !src.bulk && src.entries.length === 1 && !src.entries[0].rel?.length;
      const title = single && src.folder && !flat && d.name ? d.name : src.title;
      if (single && src.folder && !flat) d.n = title;
      const base = src.folder && !src.bulk && !flat ? await folderFor(dest0, [clipName(title)]) : dest0;
      total += src.entries.length;
      totalB += src.entries.reduce((a, e) => a + (e.size || 0), 0);
      d.ft = Math.max(d.ft || 0, total);
      d.bt = Math.max(d.bt || 0, totalB);

      // Unduhan satu file di depan sementara file sekarang diunggah
      const dlDir = (k) => path.join(W, 'dl', String(k));
      const start = (e, k) => {
        const dir = dlDir(k);
        disk.hold(dk(k), slot, e.size || 0);
        const p = (async () => {
          await fs.rm(dir, { recursive: true, force: true });
          return e.fetch(dir, {
            signal: job.signal,
            onProg: (b) => { disk.got(dk(k), b); if (d.cur?.k === k) { d.cur.b = b; d.cur.ph = 'unduh'; d.cur.v = Math.round(b / Math.max(1, (Date.now() - (d.cur.t0 ||= Date.now())) / 1000)); job.save(); } },
          });
        })();
        p.then(() => disk.got(dk(k), Infinity), () => disk.drop(dk(k)));
        return p;
      };
      const knownDone = async (e) => {
        if (unpacked(e) != null) return true;
        if (!e.name) return false;
        const fid = await folderFor(base, e.rel.map(clipName));
        return !!drive.existing(fid, e.name, e.size);
      };

      let ahead = null; // { idx, p }
      for (let ei = 0; ei < src.entries.length; ei++) {
        const e = src.entries[ei];
        const k = `${li}-${ei}`;
        if (job.cancelled) return 'batal';
        if (elapsed() > SOFT) return 'waktu';
        if (e.skip) { skipped++; done++; d.fd = done; d.sk = skipped; continue; }
        if (unpacked(e) != null) { const n = unpacked(e); total += n - 1; done += n; doneB += e.size || 0; d.fd = done; d.bd = doneB; await job.save(); continue; }
        if (await knownDone(e)) { done++; doneB += e.size || 0; d.fd = done; d.bd = doneB; await job.save(); continue; }
        // Sumber masih membatasi unduhan: tahan tanpa meminta (hemat menit GitHub Actions)
        if (e.key && breaker.skip(e.key)) {
          if (ahead?.idx === ei) { await ahead.p.catch(() => {}); await fs.rm(dlDir(k), { recursive: true, force: true }); disk.drop(dk(k)); ahead = null; }
          quota.push(e); tally(); continue;
        }

        d.cur = { k, n: e.name || shortLink(link), ph: 'unduh', b: 0, s: e.size || 0 };
        log(`Mengambil ${samar(d.cur.n)}${e.size ? ` (${fmtB(e.size)})` : ''}`);
        await job.save();
        let files;
        const dir = dlDir(k);
        try {
          let free = await disk.free(freeBytes(WORK), slot);
          // Ruang disk masih dibersihkan di latar belakang saat run baru mulai: tunggu sebentar untuk file besar
          const was = d.cur;
          for (let w = 0; e.size && e.size > free - 512 * 1024 * 1024 && fsSync.existsSync(CLEANING) && w < 96; w++) {
            if (w === 0) { d.cur = { k, n: `Menyiapkan ruang disk untuk ${e.name || 'file besar'}…`, ph: 'baca' }; await job.save(); }
            await sleep(5000);
            free = await disk.free(freeBytes(WORK), slot);
          }
          // Disk sedang dipakai pemindahan lain: tunggu sampai lega, jangan digagalkan
          for (let w = 0; e.size && ahead?.idx !== ei && e.size > free - 512 * 1024 * 1024 && disk.busy(slot) && !job.cancelled && elapsed() <= SOFT; w++) {
            if (w === 0) { d.cur = { k, n: 'Menunggu ruang disk dari pemindahan lain…', ph: 'tunggu' }; await job.save(true, 5); }
            await sleep(5000);
            if (w % 6 === 5) await job.save();
            free = await disk.free(freeBytes(WORK), slot);
          }
          if (job.cancelled) return 'batal';
          if (elapsed() > SOFT) return 'waktu';
          d.cur = was;
          if (e.size && e.size > free - 512 * 1024 * 1024) throw new Error(`File ${fmtB(e.size)} lebih besar dari ruang disk server (${fmtB(free)})`);
          const p = ahead?.idx === ei ? ahead.p : start(e, k);
          ahead = null;
          // Mulai unduh file berikutnya kalau disk cukup
          const nx = src.entries[ei + 1];
          if (nx && !nx.skip && !src.bulk && !(nx.key && breaker.open(nx.key)) && nx.size != null && nx.size + (e.size || 0) * 2 + 2 * 1024 ** 3 < free && !(await knownDone(nx))) {
            ahead = { idx: ei + 1, p: start(nx, `${li}-${ei + 1}`) };
          }
          files = await p;
          if (!files.length) throw new Error('Tidak ada file yang terunduh');
          if (e.key) breaker.ok(e.key);
          if (src.bulk && files.length > 1) { total += files.length - 1; d.ft = Math.max(d.ft || 0, total); }
        } catch (err) {
          await fs.rm(dir, { recursive: true, force: true });
          if (hard.signal.aborted) return 'waktu';
          if (err instanceof QuotaError || err.quota) {
            quota.push(e);
            if (e.key) {
              const was = breaker.open(e.key);
              breaker.quota(e.key);
              if (!was && breaker.open(e.key)) log('Sumber sedang membatasi unduhan: file berikutnya ditahan dulu, sesekali dicoba');
            }
          } else failures.push({ n: e.name || shortLink(link), e: err.message });
          tally();
          d.fd = done; d.sk = skipped;
          job.save();
          log('Gagal:', samar(e.name || link), '-', err.message);
          continue;
        }

        // Nama lain di folder yang sama, untuk mengenali pasangan seperti film.rar + film.r00
        const near = (rel) => src.entries.filter((x) => x.name && x.rel.join('/') === rel.join('/')).map((x) => x.name).concat(files.map((f) => f.name));
        // Satu entri berisi banyak file (folder Mega): tanda selesai per arsip tidak bisa dipakai, seluruh entri dicek ulang
        const src1 = files.length === 1 ? e : null;
        for (const f of files) {
          if (job.cancelled) break;
          // Mega: satu file (walau dari link folder) langsung ke folder tujuan
          const rel = src.bulk ? (files.length === 1 ? [] : f.rel) : e.rel;
          const fid = await folderFor(base, rel.map(clipName));
          let name = files.length === 1 && e.name ? e.name : f.name;
          const lone = single && files.length === 1 && src.entries.length === 1;
          if (!hasKnownExt(name) && !volume(name)) {
            // Nama tanpa ekstensi (umum dari Google Drive): beri ekstensi dari isi file, misalnya .mkv atau .jpg
            const fixed = nameWithExt(name, await readHead(f.abs));
            if (fixed !== name) { log(`Ekstensi ditambahkan: ${samar(name)} -> ${samar(fixed)}`); name = fixed; }
          }
          const v = volume(name, near(e.rel));
          if (v || isArchive(name)) {
            // Alat arsip mengenali jenis dan urutan bagian dari nama file: samakan nama di disk
            const id = v ? `${fid}/${v.id}` : '';
            const at = v ? path.join(W, 'vol', mark(id)) : path.dirname(f.abs);
            await fs.mkdir(at, { recursive: true });
            const abs = path.join(at, safeName(name));
            if (abs !== f.abs) await fs.rename(f.abs, abs);
            if (v) {
              if (!stash.has(id)) stash.set(id, { fid, dir: at, k, id: `${e.rel.join('/')}/${v.id}`, list: [], named: single && src.entries.length === 1 ? d.name || '' : '' });
              stash.get(id).list.push({ abs, name, i: v.i, e: src1 });
              continue;
            }
            if (await openArchive([{ abs, name, e: src1 }], fid, k, dir, { named: lone ? d.name || '' : '' }) === 'waktu') return 'waktu';
            continue;
          }
          if (lone && d.name) name = withExt(d.name, name);
          if (await put(f, fid, name, k, dir) === 'waktu') return 'waktu';
        }
        // Semua bagian arsip dari folder ini sudah terunduh: keluarkan sekarang supaya disk cepat lega lagi.
        // Bagian yang datang dari link terpisah ditunggu sampai semua link selesai diunduh.
        if (src.entries.length > 1 || files.length > 1) {
          const rest = new Set(src.entries.slice(ei + 1).map((x) => { const w = volume(x.name, near(x.rel)); return w && `${x.rel.join('/')}/${w.id}`; }).filter(Boolean));
          for (const [id, g] of [...stash]) if (!rest.has(g.id) && !job.cancelled && await openStash(id) === 'waktu') return 'waktu';
        }
        await fs.rm(dir, { recursive: true, force: true });
        disk.drop(dk(k));
      }
      if (ahead) { await ahead.p.catch(() => {}); ahead = null; }
    }
    for (const id of [...stash.keys()]) if (!job.cancelled && await openStash(id) === 'waktu') return 'waktu';
    if (job.cancelled) return 'batal';
    d.ft = total; d.bt = Math.max(totalB, doneB); d.fd = done; d.bd = doneB; d.sk = skipped;
    // File yang kena batas unduhan: ditunggu lalu dicoba lagi di putaran berikutnya
    if (quota.length) failures.push(...quota.map((e) => ({ n: e.name || 'file', e: 'Batas unduhan sumber tercapai, coba lagi nanti', q: 1 })));
    // Batas unduhan tidak pulih dalam hitungan menit: putaran ulang di run ini hanya untuk file yang gagal karena hal lain
    // Akses ditutup, file dihapus, dll.: hasilnya pasti sama, jadi tidak ditunggu lalu diulang
    if (!failures.some((f) => !f.q && !permanent(f.e))) break;
    if (pass < 3) {
      const wait = pass === 1 ? MIN / 4 : MIN;
      if (elapsed() + wait > SOFT) return 'waktu';
      d.cur = { n: `Menunggu ${wait < MIN ? `${Math.round(wait / 1000)} detik` : `${Math.round(wait / MIN)} menit`} sebelum mencoba lagi ${failures.length} file`, ph: 'tunggu' };
      await job.save(true, 5);
      await sleep(wait);
    }
  }
  // Masih ada file yang tertahan batas unduhan: jangan selesai dulu, server mencobanya lagi otomatis beberapa jam lagi
  const held = failures.filter((f) => f.q).length;
  if (held && (d.qr || 0) < QUOTA_ROUNDS) {
    d.qr = (d.qr || 0) + 1;
    d.rr = Date.now() + QUOTA_WAIT;
    d.ra = retryShown(d.rr);
    d.qg = gauth && !gauth.dead() ? 1 : 0; // ditahan saat sudah pakai login Google (kalau 0, menyambungkan Google membuatnya langsung dicoba lagi)
    d.st = 'jalan';
    const jam = new Date(d.ra).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Jakarta' });
    d.nq = held; d.nx = failures.length - held;
    d.cur = { n: `${held} file menunggu batas unduhan Google pulih, dicoba lagi otomatis sekitar pukul ${jam} WIB`, ph: 'tunggu' };
    d.er = failures.filter((f) => !f.q).slice(0, 15).map((f) => ({ n: String(f.n).slice(0, 80), e: String(f.e).slice(0, 120) }));
    await job.save(true);
    log(`${held} file menunggu batas unduhan, dicoba lagi ${new Date(d.ra).toISOString()}`);
    return 'tunda';
  }
  d.ra = null;
  d.rr = null;
  d.cur = null;
  d.er = failures.slice(0, 15).map((f) => ({ n: String(f.n).slice(0, 80), e: String(f.e).slice(0, 120) }));
  d.nf = failures.length;
  d.st = failures.length && !d.fd ? 'gagal' : 'selesai';
  d.t1 = Date.now();
  await job.save(true);
  return d.st;
}

/** Pemindahan tidak bisa dimulai sama sekali (mis. folder tujuan hilang): tandai gagal dengan alasan yang jelas. */
async function failJob(job, d, msg) {
  log('Gagal:', bersih(msg.replace(/"[^"]*"/g, '"…"')));
  d.cur = null;
  d.er = [{ n: 'Folder tujuan', e: msg.slice(0, 200) }];
  d.nf = 1;
  d.st = 'gagal';
  d.t1 = Date.now();
  await job.save(true);
  return 'gagal';
}

/** Ada folder induk (sampai akar) yang sudah dibuang ke Sampah? */
function inTrash(drive, f) {
  const seen = new Set();
  for (let p = f.p; p && p !== 'root' && !seen.has(p); p = drive.folders.get(p)?.p) {
    seen.add(p);
    if (drive.folders.get(p)?.t) return true;
  }
  return false;
}

/**
 * Kerjakan antrean pemindahan selama run hidup. bg: pekerjaan latar (subtitle, perapian); server tetap mengambil pemindahan
 * baru selama itu berjalan. Hasil true kalau masih ada yang harus disambung ke run berikutnya.
 */
export async function runPool({ drive, bg, run = processJob, par = PARALLEL, poll = IDLE_POLL, warm = WARM, onState = null }) {
  const turn = runQueue();
  let bgDone = false, idleLogged = false, warmTill = 0;
  bg = Promise.resolve(bg).then(() => { bgDone = true; });
  // Beberapa pemindahan berjalan bersamaan (bawaan 3): satu pemindahan besar tidak lagi menahan link yang baru ditempel.
  const active = new Map(); // slot -> { d }
  let stop = false, crash = null, ended = () => {};
  let anyEnd = new Promise((ok) => { ended = ok; });
  const idle = () => !active.size && bgDone && Date.now() >= warmTill;
  const closing = () => stop || hard.signal.aborted || elapsed() > SOFT - 2 * MIN;
  const ready = (j) => turn.can(j) && !stillWaiting(j, Date.now(), !!gauth && !gauth.dead()) && ![...active.values()].some((x) => sameLink(x.d, j));
  const S = { antre: 0, jalan: 0, aktif: 0, cek: 0, gagal_cek: 0 };
  const tell = (list) => { if (list) { S.antre = list.filter((j) => j.st === 'antre').length; S.jalan = list.filter((j) => j.st === 'jalan').length; S.cek = Date.now(); } S.aktif = active.size; onState?.({ ...S }); };
  const work = async (d, slot) => {
    turn.start(d);
    beatJobs.add(d);
    try {
      if (gauth && !gauth.dead() && !d.qg && (d.rr || d.qr)) {
        // Ditahan waktu masih tanpa login Google: mulai lagi sekarang dengan jatah coba ulang yang baru
        d.qr = 0; d.rr = null; d.ra = null;
        log(`File yang tertahan di ${samar(d.n, 'pemindahan')} dicoba lagi sekarang pakai login Google`);
      }
      log(`Mulai ${samar(d.n, 'pemindahan')} (${(d.links || []).length} link${active.size > 1 ? `, ${active.size} pemindahan berjalan` : ''})`);
      const r = await run(drive, d, slot);
      turn.end(d);
      log(`Hasil ${samar(d.n, 'pemindahan')}: ${r}`);
      if (r === 'waktu') {
        stop = true;
        d.cur = { n: 'Melanjutkan di sesi server berikutnya…', ph: 'tunggu' };
        d.st = 'jalan';
        await drive.saveJob(d).catch(() => {});
      }
    } catch (e) { crash ||= e; stop = true; } finally {
      beatJobs.delete(d);
      disk.clear(slot);
      active.delete(slot);
      tell();
      warmTill = Date.now() + warm;
      ended();
    }
  };
  for (;;) {
    if (!stop && active.size < par && elapsed() <= SOFT) {
      const want = Number(env.AWK_NOTE || 0);
      const all = await drive.jobs(want);
      const queue = all.filter(ready).sort((a, b) => (a.msgId === want ? -1 : b.msgId === want ? 1 : (a.t || 0) - (b.t || 0)));
      for (const d of queue) {
        if (active.size >= par) break;
        if (!ready(d)) continue; // link yang sama baru saja dimulai lewat catatan lain
        let slot = 0;
        while (active.has(slot)) slot++;
        if (idleLogged) { log('Ada pemindahan baru di antrean'); idleLogged = false; }
        active.set(slot, { d });
        work(d, slot);
      }
      tell(all);
      if (!active.size && !idleLogged) {
        log(`Antrean kosong (${all.length} catatan terbaca${want ? `, catatan ${want} ${all.some((j) => j.msgId === want) ? 'sudah selesai/dibatalkan' : 'tidak ditemukan'}` : ''})`);
        if (!idle() && !closing()) log(`Server tetap menyala: antrean dicek tiap ${Math.round(poll / 1000)} detik supaya pemindahan baru langsung dikerjakan`);
        idleLogged = true;
      }
    }
    if (!active.size && (idle() || closing())) break;
    // Tunggu sampai ada yang selesai, atau (kalau masih ada tempat) ada pemindahan baru. Cek ringan (pesan terbaru saja)
    // tiap 10 detik; tiap 30 detik juga catatan lama: yang ditekan "Coba lagi" tidak pindah ke pesan terbaru.
    for (let n = 1; ; n++) {
      let done = false;
      await Promise.race([anyEnd.then(() => { done = true; }), sleep(poll), ...(bgDone || active.size ? [] : [bg])]);
      if (done) { anyEnd = new Promise((ok) => { ended = ok; }); break; }
      if (!active.size && (idle() || closing())) break;
      if (stop || active.size >= par || elapsed() > SOFT) continue;
      const fresh = await (n % 3 ? drive.recentJobs() : drive.taggedJobs()).catch(() => null);
      if (!fresh) { S.gagal_cek++; tell(); continue; }
      if (n % 3 === 0) tell(fresh);
      if (fresh.some((j) => j.st === 'antre' && ready(j))) break;
    }
  }
  if (crash) throw crash;
  return stop || elapsed() > SOFT;
}

// ---------- utama ----------
async function main() {
  await fs.mkdir(WORK, { recursive: true });
  const sess = env.AWK_TG_SESSION || '';
  if (!sess) fatal('Login server belum disambungkan. Buka aplikasi > Pindah dari link > Siapkan.');
  if (!env.TG_API_ID || !env.TG_API_HASH) fatal('Secret TG_API_ID / TG_API_HASH belum diisi.');
  // Alat gagal dipasang: run ini percuma dilanjutkan. Keluar supaya workflow menjalankan ulang; antrean tetap utuh.
  toolsReady().catch((e) => { console.log(`AWK_FATAL ${e.message}`); process.exit(1); });

  const ss = new StringSession(sess);
  // Sesi dibuat di aplikasi (WebSocket). Di runner dipakai TCP ke alamat IP pusat data yang sama.
  const DC = { 1: '149.154.175.53', 2: '149.154.167.51', 3: '149.154.175.100', 4: '149.154.167.91', 5: '91.108.56.130' };
  if (DC[ss.dcId]) ss.setDC(ss.dcId, DC[ss.dcId], 443);
  // Jeda singkat dari Telegram saat membaca isi Drive/antrean (ribuan pesan) ditunggu otomatis, bukan menghentikan server
  const client = new TelegramClient(ss, Number(env.TG_API_ID), env.TG_API_HASH, {
    connectionRetries: 10, retryDelay: 3000, autoReconnect: true, useWSS: false, floodSleepThreshold: 300,
    deviceModel: 'Awanku Drive Server', systemVersion: 'GitHub Actions', appVersion: '1.0',
  });
  client.setLogLevel('error');
  await client.connect();
  try {
    await client.getMe();
  } catch (e) {
    fatal(`Login server tidak berlaku (${e.errorMessage || e.message}). Sambungkan lagi dari aplikasi.`);
  }

  const drive = new Drive(client, { log });
  // Sambungan tambahan (login yang sama, mesin yang sama) supaya bagian file terkirim bersamaan: jauh lebih cepat
  const extra = [];
  const nUp = Math.max(0, Math.min(12, Number(env.AWK_UP_CONNS ?? 4)));
  await Promise.all(Array.from({ length: nUp }, async () => {
    const c = new TelegramClient(new StringSession(ss.save()), Number(env.TG_API_ID), env.TG_API_HASH, {
      connectionRetries: 3, retryDelay: 3000, autoReconnect: true, useWSS: false, floodSleepThreshold: 0,
      deviceModel: 'Awanku Drive Server', systemVersion: 'GitHub Actions', appVersion: '1.0',
    });
    c.setLogLevel('error');
    try {
      await Promise.race([c.connect(), sleep(30000).then(() => { throw new Error('waktu habis'); })]);
      extra.push(c);
    } catch (e) {
      log('Sambungan unggah tambahan gagal dibuka:', e.message);
      c.disconnect().catch(() => {});
    }
  }));
  drive.useUploaders(extra);
  // Satu sambungan lagi khusus antrean dan catatan pemindahan
  const ctl = new TelegramClient(new StringSession(ss.save()), Number(env.TG_API_ID), env.TG_API_HASH, {
    connectionRetries: 5, retryDelay: 3000, autoReconnect: true, useWSS: false, floodSleepThreshold: 0,
    deviceModel: 'Awanku Drive Server', systemVersion: 'GitHub Actions', appVersion: '1.0',
  });
  ctl.setLogLevel('error');
  await Promise.race([ctl.connect(), sleep(30000).then(() => { throw new Error('waktu habis'); })]).then(() => { drive.useControl(ctl); extra.push(ctl); }, (e) => { log('Sambungan antrean gagal dibuka, pakai sambungan utama:', e.message); ctl.disconnect().catch(() => {}); });
  log(`Unggah lewat ${extra.length + 1} sambungan Telegram`);
  // Cek login Google sekali di awal: kalau sudah dicabut/kedaluwarsa, ketahuan sebelum memilih antrean
  if (gauth) await gauth().catch((e) => log('Login Google belum bisa dicek:', e.message));
  log(gauth?.dead() ? 'Login Google tidak berlaku lagi, Google Drive diunduh tanpa login sampai disambungkan ulang dari aplikasi' : gauth ? 'Google Drive diunduh pakai login Google yang disambungkan' : env.GDRIVE_API_KEY ? 'Google Drive diunduh pakai kunci API (tanpa login Google)' : 'Google Drive diunduh tanpa login (lebih cepat kena batas Google)');
  await drive.open(env.AWK_CHANNEL || '');
  // Akun pengunggah kedua (opsional): batas kecepatan unggah Telegram dihitung per akun, jadi file diunggah
  // lewat akun ini, sedangkan folder, catatan antrean, dan perapian tetap lewat akun utama.
  helper = await openHelper(drive.peer.channelId.toString()).catch((e) => { log('Akun pengunggah kedua tidak dipakai:', e.errorMessage || e.message); return null; });
  await drive.load(helper && { client: helper.drive.client, peer: helper.drive.peer });
  const swept = await drive.sweepBroken().catch(() => 0);
  if (swept) log(`${swept} sisa upload belum utuh dihapus (versi utuhnya sudah ada)`);

  // File lama dirapikan bersamaan dengan pemindahan (ekstensi dari isi file dan gambar kecil),
  // jadi tidak perlu menunggu antrean ratusan GB habis dulu
  const tidying = TIDY_MAX > 0 && !hard.signal.aborted
    ? tidy(drive, Math.min(TIDY_MAX, SOFT - elapsed())).catch((e) => log('Merapikan file berhenti:', e.errorMessage || e.message))
    : Promise.resolve();

  // Subtitle asing semua video diterjemahkan ke Indonesia lebih dulu (tanpa menunggu videonya dibuka)
  const note = drive.subNote();
  let subLast = null;
  // Subtitle kategori Anime dan Movie dikerjakan Claude (lihat server/claude.js); sisanya Gemini gratis
  // Subtitle hanya untuk video di dalam folder AniDrive (permintaan Iyos 25 Des); cadangan di luar itu tidak disentuh
  const inScope = env.AWK_SUB_FOLDER === '' ? () => true : categoryOf(drive, new RegExp(`^\\s*(${env.AWK_SUB_FOLDER || 'anidrive'})\\s*$`, 'i'));
  const inClaudeKat = env.AWK_CLAUDE_KAT === '' ? () => false : categoryOf(drive, new RegExp(env.AWK_CLAUDE_KAT || 'anime|movie', 'i'));
  const inHentai = categoryOf(drive, /hentai/i, null);
  const inClaude = (f) => inScope(f) && inClaudeKat(f);
  // Kabar angka subtitle (tanpa nama file; repo publik) ke branch claude-subs, paling sering tiap 3 menit, supaya kemajuan
  // baca hardsub bisa dipantau dari luar runner selama run masih jalan
  // Angka pemakaian Gemini (tanpa isi): model yang dilewati, berapa permintaan/429, lama tiap baca gambar terakhir
  const gem = { mati: [], minta: 0, http: {}, tunggu_detik: 0, ocr_detik: [], model: '' };
  const gemFetch = async (url, o) => {
    if (String(url).includes(':generateContent')) gem.minta++;
    const r = await fetch(url, o);
    if (String(url).includes(':generateContent')) { gem.http[r.status] = (gem.http[r.status] || 0) + 1; gem.model = String(url).match(/models\/([^:]+):/)?.[1] || ''; }
    return r;
  };
  const gemStat = (t) => {
    const ocr = t.ocr;
    if (ocr) t.ocr = async (pngs) => { const a = Date.now(); try { return await ocr(pngs); } finally { gem.ocr_detik = [...gem.ocr_detik, Math.round((Date.now() - a) / 1000)].slice(-6); } };
    return t;
  };
  let subKabarAt = 0, subKabarKey = '';
  let hsVid = -1, hsAt = 0;
  const hsMulai = (s) => { if (s.i !== hsVid) { hsVid = s.i; hsAt = Date.now(); } return Math.round((Date.now() - hsAt) / 1000); }; // detik sejak video ini mulai
  const subKabar = (s) => {
    // Langkah hardsub (unduh / baca gambar / OCR) berganti jarang dan lama: tiap pergantian langsung dikabarkan
    const key = s.cur?.ph === 'hardsub' ? `${s.i}:${Math.floor((s.cur.a || 0) * 10)}` : ''; // unduhan: tiap 10%
    if (Date.now() - subKabarAt < 3 * 60 * 1000 && s.st === 'jalan' && (!key || key === subKabarKey)) return;
    subKabarAt = Date.now();
    subKabarKey = key;
    const body = { t: new Date().toISOString(), run: env.GITHUB_RUN_ID, st: s.st, i: s.i, tot: s.tot, done: s.done, none: s.none, failed: s.failed, punya: s.have, video: s.vid, fase: s.cur?.ph || '', langkah: s.cur?.a == null ? null : Math.round(s.cur.a * 100) / 100, mulai: s.cur?.ph === 'hardsub' ? hsMulai(s) : null, hardsub: s.hs, gemini: gem, why: bersih(String(s.why || '')).slice(0, 200) };
    pushBranchFile('subtitle.json', JSON.stringify(body), 'Kabar subtitle').catch((e) => log('Kabar subtitle gagal ditulis:', e.message));
  };
  const offline = makeOffline({ dir: path.join(WORK, 'terjemah'), signal: hard.signal, log });
  const dlLanes = () => [
    ...[drive.client, ...drive.ups.map((u) => u.c)].map((client) => ({ client, peer: drive.peer, acct: 'utama' })),
    ...(helper ? [helper.drive.client, ...helper.drive.ups.map((u) => u.c)].map((client) => ({ client, peer: helper.drive.peer, acct: 'kedua' })) : []),
  ];
  const subbing = SUB_MAX > 0 && !hard.signal.aborted && env.AWK_UJI !== 'true'
    ? translateAll(drive, {
      budget: Math.min(SUB_MAX, SOFT - elapsed()),
      // Kunci Gemini gratis (secret GEMINI_API_KEY) dipakai langsung dari GitHub; kalau tidak ada, lewat Vercel AI Gateway
      translate: env.GEMINI_API_KEY
        ? gemStat(makeGemini({
          key: env.GEMINI_API_KEY, model: env.AWK_GEMINI_MODEL || '',
          onModel: (m, why) => { log(`Gemini ${m} dilewati: ${why}`); gem.mati.push(`${m}: ${bersih(String(why)).slice(0, 60)}`); },
          fetchFn: gemFetch,
          wait: (ms) => { gem.tunggu_detik += Math.round(ms / 1000); return sleep(ms); },
        }))
        : makeTranslator({ base: (env.AWK_SERVER_URL || 'https://awanku-drive.vercel.app').replace(/\/+$/, '') }),
      log, signal: hard.signal, gap: TIDY_GAP, work: path.join(WORK, 'subtitle'),
      onStatus: (s) => { subLast = s; note.push(s); subKabar(s); },
      claudeOnly: inClaude,
      scope: inScope,
      // Baca hardsub dimatikan (Iyos 27 Des: videonya diganti saja). Variabel AWK_HARDSUB=1 menyalakannya lagi.
      hardsub: env.AWK_HARDSUB === '1' ? inClaude : () => false,
      // Hentai: yang gagal di Gemini diterjemahkan model terbuka di server ini (permintaan Iyos 27 Des)
      offline,
      offlineFor: (f) => inScope(f) && inHentai(f),
      // Video hardsub diunduh utuh: pakai semua sambungan akun utama dan akun kedua (batas kecepatan per akun)
      dlLanes,
      // Jatah gratis Gemini dihitung per permintaan: kirim lebih banyak baris sekaligus (Gemini kuat konteks panjang)
      batch: env.GEMINI_API_KEY ? 200 : undefined,
    }).then(async (r) => {
      delete r.status;
      if (subLast) await note.flush(subLast);
      console.log(`AWK_SUBS ${bersih(JSON.stringify(r))}`);
      log(`Subtitle selesai di run ini: ${r.done} dibuat, ${r.none} tanpa subtitle teks${r.spare ? ` (${r.spare} lewat penerjemah cadangan)` : ''}${r.failed ? `, ${r.failed} gagal` : ''}, ${r.left} tersisa${r.stopped ? ` (berhenti: ${r.stopped})` : ''}`);
      const im = r.img || {};
      if (im.done || im.none || im.failed || im.left) log(`Subtitle gambar: ${im.done} dibaca jadi subtitle Indonesia, ${im.none} tanpa subtitle gambar${im.failed ? `, ${im.failed} gagal` : ''}, ${im.left} tersisa (${im.ocr} permintaan baca gambar)`);
      // Sisa (juga yang berhenti karena jatah/kartu) dicoba lagi otomatis oleh jadwal berkala tiap 6 jam
      const hs = r.hs || {};
      if (hs.done || hs.none || hs.failed || hs.left) log(`Hardsub: ${hs.done} dibaca jadi subtitle, ${hs.none} tanpa tulisan terbaca${hs.failed ? `, ${hs.failed} gagal` : ''}, ${hs.left} tersisa (${hs.ocr} permintaan baca gambar)`);
      if (r.left > 0 || im.left > 0 || hs.left > 0) output('subpending', '1');
    }, async (e) => {
      log('Terjemahan subtitle berhenti:', e.errorMessage || e.message);
      if (subLast) await note.flush({ ...subLast, st: 'tunggu', cur: null });
    })
    : Promise.resolve();

  // Terjemahan subtitle & perapian bisa berjalan berjam-jam. Selama itu run ini tetap memegang giliran server,
  // jadi pemindahan baru dari aplikasi harus diambil di sini (dicek tiap menit), bukan menunggu run berikutnya.
  subbing.finally(() => { subDone = true; });
  // Teks Indonesia kategori ASMR (permintaan Iyos 31 Des), pakai model di mesin ini sehingga tidak menunggu jatah Gemini.
  // Kabarnya hanya angka, ke branch claude-subs.
  const inAsmr = categoryOf(drive, /asmr/i, null);
  let asAt = 0;
  const asmr = SUB_MAX > 0 && !hard.signal.aborted && env.AWK_UJI !== 'true' && env.AWK_ASMR !== '0'
    ? dlsiteAll(drive, { inCat: (f) => inScope(f) && inAsmr(f), offline, log, signal: hard.signal, work: path.join(WORK, 'dlsite') })
      .then((r) => { pushBranchFile('dlsite.json', JSON.stringify({ t: new Date().toISOString(), ...r }), 'Kabar DLsite').catch(() => {}); }, (e) => log('Info DLsite berhenti:', e.errorMessage || e.message))
      .then(() => asmrAll(drive, {
      budget: Math.min(SUB_MAX, SOFT - elapsed()), inCat: (f) => inScope(f) && inAsmr(f), offline, ear: makeEar({ signal: hard.signal, log }),
      fetchTo: (f, file) => telegramDownload(drive, f, file, { signal: hard.signal, lanes: dlLanes() }), log, signal: hard.signal, work: path.join(WORK, 'asmr'),
      onStatus: (s) => {
        if (Date.now() - asAt < 3 * MIN && s.fase && s.i) return;
        asAt = Date.now();
        pushBranchFile('asmr.json', JSON.stringify({ t: new Date().toISOString(), run: env.GITHUB_RUN_ID, ...s }), 'Kabar ASMR').catch((e) => log('Kabar ASMR gagal ditulis:', e.message));
      },
    })).then((r) => {
      log(`ASMR selesai di run ini: ${r.teks} dari teks asing, ${r.suara} dari suara (${r.menit} menit), ${r.kosong} tanpa suara orang, ${r.gagal} gagal, ${r.sisa} tersisa`);
      if (r.sisa > 0) output('subpending', '1');
    }, (e) => log('Teks ASMR berhenti:', e.errorMessage || e.message))
    : Promise.resolve();
  const bg = Promise.all([tidying, subbing, asmr, claudeOps(drive, inClaude, inScope).catch((e) => log('Pertukaran subtitle Claude gagal:', e.errorMessage || e.message))]);
  // Angka antrean (tanpa nama; repo publik) ke branch claude-subs, supaya antrean yang macet bisa dilihat selagi run hidup
  let akAt = 0, akKey = '';
  const sejak = new WeakMap(); // catatan -> kapan mulai dikerjakan
  const antreKabar = (x) => {
    const c = [...beatJobs].map((j) => ({ ph: j.cur?.ph || '', persen: j.cur?.s ? Math.round((j.cur.b || 0) / j.cur.s * 100) : null, file: `${j.fd || 0}/${j.ft || 0}`, menit: Math.round((Date.now() - (sejak.get(j) || (sejak.set(j, Date.now()), Date.now()))) / 60000) }));
    const key = `${x.antre}/${x.jalan}/${x.aktif}/${x.gagal_cek}`;
    if (Date.now() - akAt < (key === akKey ? 5 * MIN : MIN)) return;
    akAt = Date.now(); akKey = key;
    pushBranchFile('antrean.json', JSON.stringify({ t: new Date().toISOString(), run: env.GITHUB_RUN_ID, ...x, cek: x.cek ? new Date(x.cek).toISOString() : null, kerja: c }), 'Kabar antrean').catch((e) => log('Kabar antrean gagal ditulis:', e.message));
  };
  let chained = false;
  if (await runPool({ drive, bg, onState: antreKabar })) chained = await chain('batas waktu');
  await bg;
  // Pekerjaan yang belum selesai (mis. menunggu batas unduhan) dilanjutkan jadwal berkala tanpa perlu buka aplikasi
  if (!chained) {
    const left = await drive.jobs(0).then((l) => l.filter((j) => j.st === 'antre' || j.st === 'jalan'), () => []);
    if (left.length) {
      output('pending', '1');
      // Kapan jadwal berkala boleh mencoba lagi (detik epoch): yang paling cepat di antara catatan yang tersisa
      const end = Date.now();
      const due = Math.min(...left.map((j) => (gauth && !gauth.dead() && !j.qg) ? end : j.rr ?? (j.ra ? j.ra - 10 * MIN : end + QUOTA_WAIT)));
      output('retry', String(Math.round(due / 1000)));
      log(`${left.length} pemindahan belum selesai, dilanjutkan otomatis oleh jadwal berkala mulai ${new Date(slotAfter(due - EARLY)).toISOString()}`);
    }
  }
  await Promise.all(extra.map((c) => c.disconnect().catch(() => {})));
  if (helper) await Promise.all(helper.clients.map((c) => c.disconnect().catch(() => {})));
  await client.disconnect().catch(() => {});
}

const disk = diskBook();
let helper = null; // { drive, clients } akun pengunggah kedua

function tgClient(sess) {
  const c = new TelegramClient(sess, Number(env.TG_API_ID), env.TG_API_HASH, {
    connectionRetries: 5, retryDelay: 3000, autoReconnect: true, useWSS: false, floodSleepThreshold: 0,
    deviceModel: 'Awanku Drive Server', systemVersion: 'GitHub Actions', appVersion: '1.0',
  });
  c.setLogLevel('error');
  return c;
}

async function openHelper(channelId) {
  if (!env.AWK_TG_SESSION2) return null;
  const DC = { 1: '149.154.175.53', 2: '149.154.167.51', 3: '149.154.175.100', 4: '149.154.167.91', 5: '91.108.56.130' };
  const ss = new StringSession(env.AWK_TG_SESSION2);
  if (DC[ss.dcId]) ss.setDC(ss.dcId, DC[ss.dcId], 443);
  const main = tgClient(ss);
  await main.connect();
  const clients = [main];
  try {
    await main.getMe();
    const d2 = new Drive(main, { log });
    await d2.openAs(channelId);
    // Sesi tambahan dibuat SETELAH klien utama tersambung (kunci login baru terbaca saat connect)
    const extra = [];
    const n = Math.max(0, Math.min(12, Number(env.AWK_UP_CONNS2 ?? 8)));
    await Promise.all(Array.from({ length: n }, async () => {
      const c = tgClient(new StringSession(ss.save()));
      try { await Promise.race([c.connect(), sleep(30000).then(() => { throw new Error('waktu habis'); })]); extra.push(c); clients.push(c); }
      catch { c.disconnect().catch(() => {}); }
    }));
    d2.useUploaders(extra);
    // Akun kedua: mulai 16 bagian sekaligus (uji: 17 MB/dtk tanpa jeda), naik 2 tiap menit tanpa jeda
    // sampai HELPER_WORKERS, dan langsung dibagi dua begitu Telegram minta jeda.
    d2.upRamp(Math.min(16, HELPER_WORKERS));
    log(`File diunggah lewat akun pengunggah kedua (${extra.length + 1} sambungan)`);
    return { drive: d2, clients };
  } catch (e) {
    await Promise.all(clients.map((c) => c.disconnect().catch(() => {})));
    throw e;
  }
}

/**
 * Unggah satu file: lewat akun kedua kalau ada, hasilnya dicatat juga di Drive akun utama supaya dikenali
 * sebagai sudah ada. Kalau akun kedua ditolak Telegram (dicabut, bukan admin lagi), server kembali ke akun utama.
 */
async function uploadVia(drive, file, opts) {
  const h = helper;
  if (h) {
    try {
      const item = await h.drive.uploadFile(file, { ...opts, workers: Math.max(8, Math.ceil(HELPER_WORKERS / Math.max(1, beatJobs.size))) });
      drive.files.set(item.id, item);
      return item;
    } catch (e) {
      // Bagian yang sempat terkirim dicatat di Drive akun utama supaya bisa dibersihkan (pemilik channel boleh menghapusnya)
      const part = h.drive.files.get(opts.itemId);
      if (part) drive.files.set(opts.itemId, part);
      if (opts.signal?.aborted || !/^(AUTH_KEY|SESSION_REVOKED|USER_DEACTIVATED|CHAT_WRITE_FORBIDDEN|CHAT_ADMIN_REQUIRED|CHANNEL_PRIVATE|CHANNEL_INVALID|USER_BANNED)/.test(e.errorMessage || '')) throw e;
      log(`Akun pengunggah kedua ditolak Telegram (${e.errorMessage}), lanjut pakai akun utama`);
      await Promise.all(h.clients.map((c) => c.disconnect().catch(() => {})));
      if (helper === h) helper = null;
      await drive.removeItem(opts.itemId).catch(() => {});
    }
  }
  return drive.uploadFile(file, opts);
}

/**
 * Pertukaran subtitle dengan sesi Claude (input workflow "claude"):
 *   "ambil <kunci publik> [maks]"  : kumpulkan subtitle kategori Claude, simpan terenkripsi untuk artifact run;
 *   "simpan <kunci publik> [maks]" : unggah hasil Claude dari branch claude-subs, lalu kumpulkan kiriman berikutnya.
 */
let subDone = false;
async function claudeOps(drive, inCat, scope) {
  // Kabar langkah ke branch claude-subs (tanpa nama file), supaya sesi Claude tahu sampai mana tanpa menunggu log run
  const kabar = (st, extra = {}) => pushBranchFile('status.json', JSON.stringify({ t: new Date().toISOString(), run: env.GITHUB_RUN_ID, st, ...extra }), `Status kiriman: ${st}`).catch((e) => log('Status Claude gagal ditulis:', e.message));
  try { return await claudeWork(drive, inCat, scope, kabar); } catch (e) { await kabar('gagal', { why: bersih(e.errorMessage || e.message).slice(0, 300) }); throw e; }
}

async function claudeWork(drive, inCat, scope, kabar) {
  let [cmd, pub, max] = String(env.AWK_CLAUDE || '').trim().split(/\s+/);
  let req = '';
  // Tanpa input workflow: permintaan dibaca dari branch claude-subs (minta.json), jadi run mana pun (jadwal, dari
  // aplikasi, atau dari sesi lain) ikut melayani; yang sudah dilayani ditandai di kiriman.json
  if (!cmd) {
    const m = await readBranchFile('minta.json').catch(() => null);
    if (!m) return;
    const want = JSON.parse(m);
    const sent = await readBranchFile('kiriman.json').then((t) => JSON.parse(t).req, () => '');
    if (!want.id || want.id === sent) return;
    ({ mode: cmd, pub, max } = want);
    req = want.id;
  }
  // "judul": daftar judul hardsub untuk sesi Claude, terenkripsi seperti kiriman lain (nama tidak pernah tampak di GitHub)
  if (cmd === 'judul' && pub) {
    const L = hardsubTitles(listItems(drive));
    await pushBranchFile('kiriman.json', JSON.stringify({ ...wrapFor(pub, exchangeKey(env.AWK_TG_SESSION), { judul: L }), req }), 'Daftar judul untuk Claude');
    log(`Claude: daftar ${L.length} judul dikirim (terenkripsi)`);
    return;
  }
  if (!cmd || !['ambil', 'simpan'].includes(cmd) || !pub) return;
  await kabar('mulai', { cmd, req });
  const key = exchangeKey(env.AWK_TG_SESSION);
  if (cmd === 'simpan') {
    const results = unseal(await readBranchFile('hasil.enc'), key);
    const work = path.join(WORK, 'claude');
    await fs.mkdir(work, { recursive: true });
    await store(drive, results, {
      log,
      upload: async (f, name, ext, text) => {
        const file = path.join(work, 'sub.' + ext);
        await fs.writeFile(file, text);
        await uploadVia(drive, file, { name, parent: f.p, mime: 'text/plain' });
      },
    });
  }
  // Video yang belum dicek dibaca putaran subtitle biasa (yang sudah Indonesia langsung dikeluarkan, yang asing ditandai
  // antre Claude), jadi di sini cukup mengambil yang sudah antre dan subtitel gambar. Selama putaran itu masih jalan,
  // kiriman kosong ditunggu dan dicek lagi tiap 10 menit.
  let last = 0, got;
  for (let round = 0; ; round++) {
    got = await collect(drive, { inCat, scope, onProg: (p) => { if (Date.now() - last > 60000) { last = Date.now(); kabar('mengumpulkan', p); } }, reader: (f) => telegramReader(drive, f), readText: (f) => readText(drive, f), max: Number(max) || 20, log });
    if (got.jobs.length || subDone || round >= 30) break;
    await kabar('menunggu', { stats: got.stats });
    await new Promise((r) => setTimeout(r, 10 * 60 * 1000));
  }
  log(`Claude: ${got.jobs.length} video dikirim (${got.jobs.filter((j) => j.kind === 'image').length} subtitle gambar), ${got.left} menunggu kiriman berikutnya. Ringkasan: ${JSON.stringify(got.stats)}`);
  const body = JSON.stringify({ ...wrapFor(pub, key, got), req });
  await fs.writeFile(path.join(WORK, 'claude-ambil.json'), body);
  // Langsung ke branch claude-subs juga, supaya sesi Claude tidak menunggu run ini selesai (run bisa tetap menyala
  // berjam-jam melayani pemindahan); artifact di akhir run jadi cadangan
  await pushBranchFile('kiriman.json', body, `Kiriman subtitle untuk Claude (${got.jobs.length} video)`).catch((e) => log('Kiriman ke branch claude-subs gagal:', e.message));
}

/** Baca satu file di branch claude-subs. */
async function readBranchFile(name) {
  const r = await fetch(`https://api.github.com/repos/${env.GITHUB_REPOSITORY}/contents/${name}?ref=claude-subs`, {
    headers: { Accept: 'application/vnd.github.raw+json', Authorization: `Bearer ${env.GITHUB_TOKEN}`, 'X-GitHub-Api-Version': '2022-11-28' },
  });
  if (!r.ok) throw new Error(`${name} tidak terbaca (${r.status})`);
  return r.text();
}

/** Tulis satu file di branch claude-subs lewat API GitHub (token run, izin contents: write). */
// Satu per satu: dua tulisan bersamaan ke branch yang sama ditolak GitHub (409)
let pushing = Promise.resolve();
function pushBranchFile(name, text, message) {
  const p = pushing.then(() => putBranchFile(name, text, message)).catch((e) => (/\(409\)/.test(e.message) ? sleep(1500).then(() => putBranchFile(name, text, message)) : Promise.reject(e)));
  pushing = p.catch(() => {});
  return p;
}
async function putBranchFile(name, text, message) {
  const api = `https://api.github.com/repos/${env.GITHUB_REPOSITORY}`;
  const H = { Authorization: `Bearer ${env.GITHUB_TOKEN}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
  let r = await fetch(`${api}/git/ref/heads/claude-subs`, { headers: H });
  if (r.status === 404) {
    const main = await (await fetch(`${api}/git/ref/heads/main`, { headers: H })).json();
    r = await fetch(`${api}/git/refs`, { method: 'POST', headers: H, body: JSON.stringify({ ref: 'refs/heads/claude-subs', sha: main.object.sha }) });
    if (!r.ok) throw new Error(`branch tidak bisa dibuat (${r.status})`);
  }
  const cur = await fetch(`${api}/contents/${name}?ref=claude-subs`, { headers: H });
  const sha = cur.ok ? (await cur.json()).sha : undefined;
  r = await fetch(`${api}/contents/${name}`, { method: 'PUT', headers: H, body: JSON.stringify({ message, branch: 'claude-subs', content: Buffer.from(text).toString('base64'), ...(sha ? { sha } : {}) }) });
  if (!r.ok) throw new Error(`file tidak tersimpan (${r.status})`);
}

const TIDY_MAX = Number(env.AWK_TIDY_MIN || 45) * 60 * 1000;
const SUB_MAX = Number(env.AWK_SUB_MIN ?? 300) * 60 * 1000;
const TIDY_GAP = Number(env.AWK_TIDY_GAP ?? 2500);
const HEAD_VIDEO = 24 * 1024 * 1024;
const HEAD_IMAGE = 25 * 1024 * 1024;

/**
 * Rapikan file yang sudah ada di Drive, tanpa mengunggah ulang:
 * 1) nama tanpa ekstensi diberi ekstensi dari isi file ("Episode 1" jadi "Episode 1.mkv"), tipe ikut dibetulkan;
 * 2) video dan gambar tanpa gambar kecil dibuatkan dari potongan awal file.
 * Tanda tc/tt di meta mencegah file yang sudah dicoba diperiksa ulang di setiap run.
 */
async function tidy(drive, budget) {
  const t0 = Date.now();
  const dir = path.join(WORK, 'rapikan');
  await fs.mkdir(dir, { recursive: true });
  const live = [...drive.files.values()].filter((f) => !f.broken && f.doc && f.meta);
  let renamed = 0, thumbs = 0, failed = 0, restored = 0;
  const left = () => budget - (Date.now() - t0);

  // Nama rusak "download?id=..." dikembalikan ke nama aslinya di Google Drive (ID-nya masih ada di nama itu)
  for (const f of live) {
    if (left() <= 0 || hard.signal.aborted) break;
    const id = brokenDriveName(f.n);
    if (!id || f.meta.rn) continue;
    try {
      const real = (await gMeta(id, { key: env.GDRIVE_API_KEY || '', auth: gauth }, { signal: hard.signal }).catch(() => null))?.name
        || (await gPublicInfo(id, { signal: hard.signal }))?.name;
      if (real) {
        const name = freeName(real, (n) => !!drive.existing(f.p, n));
        await drive.setMeta(f, { n: name, m: guessMime(name) });
        restored++;
      } else await drive.setMeta(f, { rn: 1 }); // file aslinya sudah tidak ada: jangan ditanya lagi tiap run
      await sleep(TIDY_GAP);
    } catch (e) {
      failed++;
      log('Gagal mengembalikan nama', samar(f.n), '-', e.errorMessage || e.message);
    }
  }
  if (restored) log(`${restored} file dikembalikan ke nama aslinya`);

  for (const f of live) {
    if (left() <= 0 || hard.signal.aborted) break;
    if (hasKnownExt(f.n) || f.meta.tc) continue;
    try {
      const head = path.join(dir, 'kepala');
      await drive.headTo(f, head, SNIFF_BYTES);
      const fixed = nameWithExt(f.n, await readHead(head));
      if (fixed !== f.n) {
        log(`Ekstensi ditambahkan: ${samar(f.n)} -> ${samar(fixed)}`);
        await drive.setMeta(f, { n: fixed, m: guessMime(fixed) });
        renamed++;
      } else {
        await drive.setMeta(f, { tc: 1 });
      }
      await sleep(TIDY_GAP); // jarak antar-edit supaya catatan progres tetap bisa diperbarui tanpa kena batas Telegram
    } catch (e) {
      failed++;
      log('Gagal memeriksa jenis', samar(f.n), '-', e.errorMessage || e.message);
    }
  }

  for (const f of live) {
    if (left() <= 60 * 1000 || hard.signal.aborted) break;
    if (f.thumb || f.meta.tt >= 2 || (f.meta.tt && !(f.m || guessMime(f.n)).startsWith('video/') && !guessMime(f.n).startsWith('video/'))) continue; // tt 1 = gagal dengan cara lama (hanya awal file), dicoba sekali lagi
    const mime = f.m && f.m !== 'application/octet-stream' ? f.m : guessMime(f.n);
    const video = mime.startsWith('video/');
    if (!video && !/^image\/(jpeg|png|webp|gif)$/.test(mime)) continue;
    if (!video && f.s > HEAD_IMAGE) continue;
    const head = path.join(dir, `kepala.${(f.n.split('.').pop() || 'bin').toLowerCase()}`);
    try {
      if (!f.meta.tt) await drive.headTo(f, head, video ? HEAD_VIDEO : f.s);
      let th = f.meta.tt ? null : await makeThumb(head, mime, dir, [15, 4, 0]);
      if (!th && video) {
        // Info video ada di akhir file, atau pembukanya hitam: biarkan ffmpeg membaca bagian yang dia perlukan saja
        const srv = await serveRange(telegramReader(drive, f), f.s);
        try { th = await makeThumb(srv.url, mime, dir); } finally { await srv.close(); }
      }
      if (th) {
        await drive.attachThumb(f, th.path);
        thumbs++;
        log(`Gambar kecil dibuat: ${samar(f.n)}`);
      } else {
        await drive.setMeta(f, { tt: 2 });
        log(`Gambar kecil tidak bisa dibuat: ${samar(f.n)}`);
      }
      await sleep(TIDY_GAP);
    } catch (e) {
      failed++;
      log('Gagal membuat gambar kecil', samar(f.n), '-', e.errorMessage || e.message);
    } finally {
      await fs.rm(head, { force: true });
    }
  }
  await fs.rm(dir, { recursive: true, force: true });
  console.log(`AWK_TIDY ${JSON.stringify({ ekstensi: renamed, gambar: thumbs, gagal: failed })}`);
  log(`Merapikan selesai: ${renamed} file diberi ekstensi, ${thumbs} gambar kecil dibuat${failed ? `, ${failed} gagal` : ''}`);
}

/** Tulis keluaran langkah GitHub Actions (dibaca jadwal berkala untuk memutuskan perlu lanjut atau tidak). */
function output(k, v) {
  if (env.GITHUB_OUTPUT) fsSync.appendFileSync(env.GITHUB_OUTPUT, `${k}=${v}\n`);
}

function fatal(msg) {
  output('fatal', '1');
  console.log(`AWK_FATAL ${bersih(msg)}`);
  process.exit(2);
}

// Mode uji: hanya baca link & unduh (tanpa Telegram), untuk mengecek alat unduh di runner.
async function uji() {
  const { splitLinks } = await import('./links.js');
  for (const link of splitLinks(env.AWK_LINKS || '')) {
    const src = await resolveLink(link, { gkey: env.GDRIVE_API_KEY || '', tmp: path.join(WORK, 'meta'), log });
    log(`${samar(link, 'link')}: ${samar(src.title, 'folder')}, ${src.entries.length} entri${src.note ? ` (${src.note})` : ''}`);
    const e = src.entries.find((x) => !x.skip);
    if (!e) continue;
    const dir = path.join(WORK, 'uji');
    const t = Date.now();
    const files = await e.fetch(dir, { signal: hard.signal });
    for (const f of files) {
      const s = (await fs.stat(f.abs)).size;
      console.log(`AWK_OK ${JSON.stringify({ n: samar(f.name), s, dtk: Math.round((Date.now() - t) / 1000) })}`);
    }
    const th = files[0] && (await makeThumb(files[0].abs, guessMime(files[0].name), dir));
    log('Thumbnail:', th ? `${th.w}x${th.h}` : 'tidak ada');
    await fs.rm(dir, { recursive: true, force: true });
  }
}

export { processJob };

// AWK_TES: berkas ini diimpor oleh tes, jangan jalankan server
if (env.AWK_TES !== '1') (env.AWK_UJI === 'true' ? uji() : main()).then(
  () => process.exit(0),
  (e) => {
    if (/AUTH_KEY|SESSION_REVOKED|USER_DEACTIVATED/.test(e?.errorMessage || '')) output('fatal', '1');
    const msg = e?.seconds
      ? `Telegram minta jeda ${e.seconds} detik karena akun utama terlalu sering membaca isi Drive. Server dicoba lagi otomatis.`
      : String(e?.errorMessage || e?.message || e);
    console.log(`AWK_FATAL ${bersih(msg).slice(0, 300)}`);
    console.error(bersih(e?.stack || e));
    process.exit(1);
  },
);
