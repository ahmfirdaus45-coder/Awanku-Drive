// Drive Awanku di Telegram, versi Node (dipakai runner GitHub Actions).
// Membaca isi channel, membuat folder, dan mengunggah file dengan format yang sama dengan aplikasi.
import { samar } from './samar.js';
import fs from 'node:fs/promises';
import tg from 'telegram';
import Helpers from 'telegram/Helpers.js';
import bigIntMod from 'big-integer';
import { caption, clipName, parseMeta, rid, fileMeta, folderMeta, pieces, PART_SIZE, UP_PART } from './meta.js';

const { Api } = tg;
const bigInt = bigIntMod;
const { generateRandomLong } = Helpers;
import { JOB_TAG, parseJob, jobText } from '../src/jobs.js';
import { SUB_TAG, parseSub, subText } from '../src/substatus.js';
import { hasKnownExt, stripKnownExt } from '../src/mime.js';
export { JOB_TAG, parseJob, jobText };
const CH_TITLE = 'Awanku Drive';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** "Episode 1" dan "Episode 1.mkv" dianggap file yang sama (nama sudah huruf kecil). */
export function sameName(a, b) {
  if (a == null || b == null) return false;
  if (a === b) return true;
  return (!hasKnownExt(a) && stripKnownExt(b) === a) || (!hasKnownExt(b) && stripKnownExt(a) === b);
}
// GramJS menyamakan FLOOD_PREMIUM_WAIT (akun gratis dibatasi) dengan FLOOD_WAIT biasa; ditandai supaya ketahuan di log
export function markPremiumWait(map = tg.errors?.rpcErrorRe) {
  for (const [re, Cls] of map || []) if (/PREMIUM_WAIT/.test(re.source)) map.set(re, class extends Cls { premium = true; });
}
markPremiumWait();
export const THUMB_TAG = '#awkthumb';
const realThumb = (doc) => (doc?.thumbs || []).some((t) => !(t instanceof Api.PhotoStrippedSize) && !(t instanceof Api.PhotoPathSize));

const FATAL = /^(FILE_PARTS_INVALID|FILE_PART_SIZE_INVALID|FILE_PART_TOO_BIG|FILE_PART_EMPTY|FILE_PART_INVALID|AUTH_KEY_UNREGISTERED|AUTH_KEY_DUPLICATED|USER_DEACTIVATED|SESSION_REVOKED|CHANNEL_INVALID|CHAT_WRITE_FORBIDDEN|CHANNEL_PRIVATE|RANDOM_ID_DUPLICATE|MESSAGE_ID_INVALID|MESSAGE_NOT_MODIFIED)/;

/** Jalankan fungsi Telegram dengan percobaan ulang. FLOOD_WAIT ditunggu sesuai permintaan Telegram. */
/**
 * Ulangi panggilan Telegram yang gagal sementara. Tiap percobaan dibatasi `timeout` ms: sambungan yang
 * diam (tidak ada jawaban sama sekali) dianggap gagal, dicatat, dan `heal` (sambung ulang) dipanggil.
 */
export async function retry(fn, { signal, tries = 40, log = () => {}, timeout = 0, heal = null, what = '', maxFlood = Infinity, onFlood = null } = {}) {
  for (let a = 0; ; a++) {
    if (signal?.aborted) throw new Error('CANCELLED');
    let timer;
    try {
      const p = fn();
      if (!timeout) return await p;
      p.catch(() => {});
      return await Promise.race([p, new Promise((_, rej) => { timer = setTimeout(() => rej(Object.assign(new Error('TIMEOUT'), { errorMessage: 'TIMEOUT', timeout: true })), timeout); })]);
    } catch (e) {
      if (signal?.aborted) throw new Error('CANCELLED');
      if (e.seconds) { // FLOOD_WAIT_X / SLOWMODE_WAIT_X
        onFlood?.(e.seconds, !!e.premium);
        if (e.seconds > maxFlood) throw e; // pemanggil memilih melewati, bukan menunggu lama
        log(`Telegram minta jeda ${e.seconds} detik${what ? ` (${what})` : ''}`);
        await sleep(e.seconds * 1000 + 1000);
        continue;
      }
      const badReq = e.code >= 400 && e.code < 500 && e.code !== 420;
      // Kesalahan program (bukan jawaban Telegram/jaringan) tidak akan sembuh dengan diulang
      const bug = e instanceof TypeError || /^Required object|is not a function|Cannot read prop/.test(e.message || '');
      if (bug || badReq || FATAL.test(e.errorMessage || '') || /FILE_PART_\d+_MISSING/.test(e.errorMessage || '') || a >= tries) throw e;
      log(`Coba lagi${what ? ` ${what}` : ''} (${a + 1}): ${e.errorMessage || e.message}`);
      if (e.timeout && heal && a % 2 === 1) await heal().catch((h) => log('Sambung ulang gagal:', h.message));
      await sleep(Math.min(30000, 1000 * 2 ** Math.min(a, 5)));
    } finally {
      clearTimeout(timer);
    }
  }
}

export class Drive {
  constructor(client, { log = console.log } = {}) {
    this.client = client;
    this.log = log;
    this.peer = null;
    this.input = null;
    this.folders = new Map(); // id -> { id, n, p, t }
    this.files = new Map(); // id -> { id, n, p, s, t, c, parts: [{i, msgId, size}] }
    this.healing = null;
    this.ups = []; // sambungan tambahan khusus unggah bagian file (lebih cepat dari satu sambungan)
    this.upCap = Infinity; // batas bagian yang dikirim bersamaan; turun kalau Telegram minta jeda
    this.upCapAt = 0;
    this.floodAt = 0;
    this.tune = null; // terisi selama Telegram membatasi akun ini
  }

  /**
   * Telegram minta jeda saat mengunggah: kirim lebih sedikit bagian sekaligus. Kalau jedanya karena terlalu banyak
   * sekaligus, ini langsung menyembuhkan (32 bagian kena jeda terus ~1 MB/dtk, 16 tanpa jeda ~17 MB/dtk).
   * Kalau sudah dikurangi pun tetap diminta jeda, akunnya yang sedang dibatasi: mengurangi terus cuma memperlambat
   * (2 bagian per 18 detik = 57 KB/dtk), jadi jumlahnya dicari dari kecepatan yang terukur (upTune).
   * Lama jedanya sendiri selalu ditunggu penuh.
   */
  upFlood(inFlight, now = Date.now(), premium = false) {
    this.floodAt = now;
    if (premium && !this.saidPremium) { this.saidPremium = true; this.log('Telegram membatasi kecepatan unggah akun ini (FLOOD_PREMIUM_WAIT)'); }
    if (this.tune || now - this.upCapAt < 5000) return; // satu kali turun untuk satu gelombang jeda
    const cap = Math.max(4, Math.floor(Math.min(inFlight, this.upCap) / 2));
    this.upCapAt = now;
    if (cap < this.upCap) { this.upCap = cap; this.log(`Telegram minta jeda: unggahan dikurangi jadi ${cap} bagian sekaligus`); return; }
    this.tune = { t: now, bytes: 0, best: 0, bestCap: this.upCap, holdTill: 0 };
    this.log('Unggahan sedang dibatasi Telegram: mencari jumlah bagian yang paling cepat');
  }

  /** Bagian yang sudah sampai, untuk mengukur kecepatan selama dibatasi. */
  upSent(bytes) { if (this.tune) this.tune.bytes += bytes; }

  /** Selama dibatasi: tiap 90 detik ukur, gandakan selama masih lebih cepat, lalu tetap di yang tercepat (dicoba lagi tiap 15 menit). */
  upTune(max, now = Date.now()) {
    const t = this.tune;
    if (!t) return;
    if (now - this.floodAt > 60000) { // sudah tidak dibatasi: kembali ke cara biasa
      this.tune = null; this.saidPremium = false; this.upCapAt = now;
      this.log('Unggahan tidak dibatasi lagi');
      return;
    }
    if (now - t.t < 90000) return;
    const rate = t.bytes / ((now - t.t) / 1000);
    t.t = now; t.bytes = 0;
    if (now < t.holdTill) return;
    const top = Math.min(max, 16);
    const kb = (r) => `${Math.round(r / 1024)} KB/dtk`;
    if (t.holdTill) { t.holdTill = 0; t.best = 0; } // waktunya mencoba lagi dari angka sekarang
    if (rate > t.best * 1.15 || !t.best) {
      t.best = rate; t.bestCap = this.upCap;
      if (this.upCap < top) { this.upCap = Math.min(top, this.upCap * 2); this.log(`Dibatasi: ${t.bestCap} bagian ${kb(rate)}, coba ${this.upCap}`); return; }
    }
    this.log(`Dibatasi: ${this.upCap} bagian ${kb(rate)}, dipakai ${t.bestCap} bagian (${kb(t.best)})`);
    this.upCap = t.bestCap;
    t.holdTill = now + 15 * 60000;
  }

  /** Setelah 1 menit tanpa jeda, tambah lagi pelan-pelan. */
  upRelax(max, now = Date.now()) {
    if (this.tune) { this.upTune(max, now); return; }
    if (this.upCap < max && now - this.upCapAt > 60000) {
      this.upCap = Math.min(max, this.upCap + 2);
      this.upCapAt = now;
      if (this.upCap % 8 === 0 || this.upCap === max) this.log(`Unggahan lancar: dinaikkan jadi ${this.upCap} bagian sekaligus`);
    }
  }

  /** Sambungan khusus antrean (login yang sama): cek pemindahan baru tidak ikut antre di belakang pembacaan video. */
  get ctl() { return this.ctlClient || this.client; }
  useControl(client) { this.ctlClient = client; this.spareCtl = null; } // null: sambungan utama

  /**
   * Cek antrean dengan batas waktu. Telegram yang diam (atau minta jeda) tidak boleh membuat server berhenti melihat
   * pemindahan baru: dua kali gagal berturut-turut, sambungannya diganti ke sambungan utama lalu dicoba balik.
   */
  async peek(fn, ms = 20000) {
    let timer;
    const c = this.ctl;
    try {
      const p = fn(c);
      p.catch(() => {});
      const v = await Promise.race([p, new Promise((_, no) => { timer = setTimeout(() => no(new Error('cek antrean tidak dijawab Telegram')), ms); })]);
      this.peekBad = 0;
      return v;
    } catch (e) {
      this.peekBad = (this.peekBad || 0) + 1;
      this.log(`Cek antrean gagal (${this.peekBad}): ${e.errorMessage || e.message}${e.seconds ? ` ${e.seconds} detik` : ''}`);
      if (this.peekBad >= 2 && this.spareCtl !== undefined) { [this.ctlClient, this.spareCtl] = [this.spareCtl, this.ctlClient]; this.peekBad = 0; this.log('Cek antrean pindah sambungan'); }
      throw e;
    } finally { clearTimeout(timer); }
  }

  /** Mulai dari `start` bagian sekaligus, lalu naik pelan-pelan selama Telegram tidak minta jeda. */
  upRamp(start, now = Date.now()) {
    this.upCap = start;
    this.upCapAt = now;
  }

  /** Pakai sambungan Telegram tambahan untuk mengirim bagian file bersamaan. */
  useUploaders(clients) {
    this.ups = clients.map((c) => ({ c, bad: 0 }));
  }

  /** Sambungan untuk pekerja unggah ke-w: bergiliran di semua sambungan yang masih sehat. */
  upClient(w) {
    const all = [{ c: this.client, main: true }, ...this.ups.filter((u) => u.bad < 3)];
    return all[w % all.length];
  }

  /** Sambung ulang ke Telegram (sekali untuk semua pemanggil yang menunggu). */
  heal() {
    this.healing ||= (async () => {
      this.log('Sambungan Telegram macet, menyambung ulang…');
      await this.client.disconnect().catch(() => {});
      await this.client.connect();
      this.log('Tersambung lagi');
    })().finally(() => { this.healing = null; });
    return this.healing;
  }

  /** Opsi retry untuk panggilan Telegram: dibatasi waktu, dicatat ke log, sambung ulang kalau macet. */
  rt(what, timeout = 60000, extra = {}) {
    return { log: this.log, heal: () => this.heal(), timeout, what, ...extra };
  }

  usePeer(id, hash) {
    this.peer = new Api.InputPeerChannel({ channelId: bigInt(id), accessHash: bigInt(hash) });
    this.input = new Api.InputChannel({ channelId: bigInt(id), accessHash: bigInt(hash) });
  }

  /** Buka channel penyimpanan: pakai id:hash dari aplikasi kalau ada, kalau gagal cari menurut judul. */
  async open(saved) {
    if (saved && /^\d+:-?\d+$/.test(saved)) {
      const [id, hash] = saved.split(':');
      this.usePeer(id, hash);
      try {
        await retry(() => this.client.invoke(new Api.channels.GetChannels({ id: [this.input] })));
        return;
      } catch (e) {
        if (/AUTH_KEY|SESSION_REVOKED|USER_DEACTIVATED/.test(e.errorMessage || '')) throw e;
      }
    }
    for await (const d of this.client.iterDialogs({})) {
      const c = d.entity;
      if (c instanceof Api.Channel && c.broadcast && c.creator && c.title === CH_TITLE) {
        return this.usePeer(c.id.toString(), c.accessHash.toString());
      }
    }
    throw new Error('Channel "Awanku Drive" tidak ditemukan. Buka aplikasi sekali supaya channel dibuat.');
  }

  /**
   * Akun pengunggah kedua: cari channel yang sama (id sama, access hash milik akun ini) di daftar chat akun ini.
   * Harus admin yang boleh mengirim postingan; kalau bukan, dilempar galat supaya server tetap pakai akun utama.
   */
  async openAs(channelId) {
    const want = String(channelId);
    for await (const d of this.client.iterDialogs({})) {
      const c = d.entity;
      if (!(c instanceof Api.Channel) || c.id.toString() !== want) continue;
      if (!c.creator && !c.adminRights?.postMessages) throw new Error('akun kedua belum jadi admin yang boleh mengirim postingan di channel');
      return this.usePeer(want, c.accessHash.toString());
    }
    throw new Error('akun kedua belum bergabung di channel Awanku Drive');
  }

  /** Pesan bernomor lo+1..hi, terbaru dulu, lewat `client`. */
  async span(client, peer, lo, hi) {
    const out = [];
    for await (const m of client.iterMessages(peer, { minId: lo, maxId: hi + 1, waitTime: 0.05 })) out.push(m);
    return out;
  }

  /**
   * Semua pesan channel, terbaru dulu. Telegram menahan sekitar 24 detik setelah 30 permintaan riwayat per akun
   * (100 pesan per permintaan), jadi separuh yang lama dibaca akun pengunggah kedua (`second`: { client, peer }) kalau ada.
   * Kalau akun kedua gagal atau jumlahnya kurang dari total di Telegram, akun utama membaca sendiri.
   */
  async allMessages(second = null) {
    const newest = await this.client.getMessages(this.peer, { limit: 1 });
    if (!newest[0]) return [];
    const top = newest[0].id;
    if (second && top > 600) {
      const mid = Math.round(top * 0.55), half = Math.round(mid / 2), up = Math.round((mid + top) / 2);
      const mine = [this.span(this.client, this.peer, up, top), this.span(this.client, this.peer, mid, up)];
      const theirs = [this.span(second.client, second.peer, half, mid), this.span(second.client, second.peer, 0, half)];
      const [a, b] = await Promise.all([
        Promise.all(mine),
        Promise.all(theirs).catch((e) => { this.log('Akun kedua gagal ikut membaca Drive:', e.errorMessage || e.message); return null; }),
      ]);
      if (b) {
        const old = b.flat();
        for (const m of old) m.viaSecond = true;
        const all = [...a.flat(), ...old];
        if (all.length >= (newest.total || 0)) return all;
        this.log(`Bacaan dua akun kurang lengkap (${all.length} dari ${newest.total} pesan), dibaca ulang lewat akun utama`);
      } else return [...a.flat(), ...await this.span(this.client, this.peer, 0, mid)];
    }
    return this.span(this.client, this.peer, 0, top);
  }

  /** Data unduhan (accessHash) hanya berlaku untuk akun yang membacanya: ambil ulang kalau dibaca akun kedua. */
  async ownDoc(f) {
    if (f.foreign) {
      const [m] = await this.client.getMessages(this.peer, { ids: [f.parts[0].msgId] });
      if (!m?.media?.document) throw new Error('file tidak ditemukan di Telegram');
      f.doc = m.media.document;
      f.foreign = false;
    }
    return f.doc;
  }

  /** Baca seluruh isi Drive (folder & file) untuk mencari folder tujuan dan file yang sudah ada. */
  async load(second = null) {
    this.folders.clear();
    this.files.clear();
    const all = await this.allMessages(second);
    this.topId = all.reduce((a, m) => Math.max(a, m.id || 0), 0);
    for (const m of all) {
      const meta = parseMeta(m.message);
      if (!meta?.id) continue;
      if (meta.k === 'd') {
        if (!this.folders.has(meta.id)) this.folders.set(meta.id, { id: meta.id, n: meta.n, p: meta.p || 'root', t: !!meta.t, msgId: m.id });
      } else if (meta.k === 'f' && m.media?.document) {
        let f = this.files.get(meta.id);
        if (!f) this.files.set(meta.id, (f = { id: meta.id, parts: [] }));
        const i = meta.i || 0;
        if (!f.parts.some((p) => p.i === i)) f.parts.push({ i, msgId: m.id, size: Number(m.media.document.size) });
        else f.parts.find((p) => p.i === i).dup = (f.parts.find((p) => p.i === i).dup || []).concat(m.id);
        if (i === 0) Object.assign(f, { n: meta.n, p: meta.p || 'root', s: meta.s || 0, t: !!meta.t, c: meta.c || 1, m: meta.m || '', meta, doc: m.media.document, foreign: !!m.viaSecond, thumb: realThumb(m.media.document) || !!meta.tm });
      }
    }
    for (const f of this.files.values()) {
      f.parts.sort((a, b) => a.i - b.i);
      f.broken = f.n == null || f.parts.length !== (f.c || 1) || f.parts.some((p, i) => p.i !== i);
    }
    const rusak = [...this.files.values()].filter((f) => f.broken).length;
    this.log(`Isi Drive: ${this.folders.size} folder, ${this.files.size} file${rusak ? `, ${rusak} belum utuh` : ''}`);
  }

  /**
   * Baca pesan yang masuk sesudah load(): folder dan file baru dari aplikasi. Run server bisa hidup berjam-jam
   * (menerjemahkan subtitle sambil menunggu antrean), jadi folder yang baru dibuat di HP belum ada di daftarnya.
   * Hasil: jumlah folder baru yang dikenali.
   */
  async catchUp() {
    let found = 0, top = this.topId || 0;
    const ms = [];
    for await (const m of this.client.iterMessages(this.peer, { minId: this.topId || 0, limit: 3000 })) ms.push(m);
    // Lama ke baru, supaya urutan sama seperti saat memuat (pesan pertama untuk satu id yang dipakai)
    for (const m of ms.reverse()) {
      top = Math.max(top, m.id);
      const meta = parseMeta(m.message);
      if (!meta?.id) continue;
      if (meta.k === 'd') {
        if (!this.folders.has(meta.id)) { this.folders.set(meta.id, { id: meta.id, n: meta.n, p: meta.p || 'root', t: !!meta.t, msgId: m.id }); found++; }
      } else if (meta.k === 'f' && m.media?.document) {
        // File besar terdiri dari beberapa pesan: semua bagiannya dikumpulkan. Dulu hanya bagian pertama yang dicatat,
        // jadi file utuh dari HP dikira sisa upload terputus (dan bisa ikut dibersihkan dropBroken).
        const i = meta.i || 0;
        let f = this.files.get(meta.id);
        if (f && !f.late) continue; // sudah dikenal sejak load(), atau diunggah server sendiri
        if (!f) this.files.set(meta.id, (f = { id: meta.id, parts: [], late: true }));
        if (f.parts.some((p) => p.i === i)) continue;
        f.parts.push({ i, msgId: m.id, size: Number(m.media.document.size) });
        f.parts.sort((a, b) => a.i - b.i);
        if (i === 0) Object.assign(f, { n: meta.n, p: meta.p || 'root', s: meta.s || 0, t: !!meta.t, c: meta.c || 1, m: meta.m || '', meta, doc: m.media.document, foreign: false, thumb: realThumb(m.media.document) || !!meta.tm });
        f.broken = f.n == null || f.parts.length !== (f.c || 1) || f.parts.some((p, k) => p.i !== k);
      }
    }
    this.topId = top;
    return found;
  }

  /** Folder dengan id ini, dibaca ulang dari Telegram kalau belum dikenal atau statusnya mungkin sudah berubah. */
  async folderNow(id) {
    let f = this.folders.get(id);
    if (!f) { await this.catchUp().catch(() => 0); f = this.folders.get(id); }
    if (f?.msgId) {
      // Folder bisa dipindah, diganti nama, atau dibuang ke Sampah dari HP sesudah run ini memuat Drive
      try {
        const [m] = await this.client.getMessages(this.peer, { ids: [f.msgId] });
        const meta = parseMeta(m?.message);
        if (meta?.id === id) Object.assign(f, { n: meta.n, p: meta.p || 'root', t: !!meta.t });
      } catch {}
    }
    return f || null;
  }

  /** Ubah metadata bagian pertama file (nama, tipe, gambar kecil) tanpa mengunggah ulang. */
  async setMeta(f, patch) {
    // Tanda dari server (sudah dicek subtitlenya, dll) bukan perubahan oleh pemilik: tanggal Diubah dibiarkan, supaya
    // tab Terbaru tidak penuh video yang tidak disentuh
    const meta = { ...f.meta, ...patch, ...(patch.n != null || patch.p != null ? { e: Date.now() } : {}) };
    if (patch.n != null) meta.n = clipName(patch.n);
    try {
      await retry(() => this.client.invoke(new Api.messages.EditMessage({ peer: this.peer, id: f.parts[0].msgId, message: caption(meta) })), this.rt(`ubah ${f.n}`));
    } catch (e) {
      if (e.errorMessage !== 'MESSAGE_NOT_MODIFIED') throw e;
    }
    f.meta = meta;
    f.n = meta.n;
    f.m = meta.m || '';
    return f;
  }

  /** Simpan `bytes` byte awal file ke `path` (cukup untuk tanda ekstensi atau satu gambar video). */
  async headTo(f, path, bytes) {
    const doc = await this.ownDoc(f);
    const req = 512 * 1024;
    const fh = await fs.open(path, 'w');
    let got = 0;
    try {
      const it = this.client.iterDownload({
        file: new Api.InputDocumentFileLocation({ id: doc.id, accessHash: doc.accessHash, fileReference: doc.fileReference, thumbSize: '' }),
        offset: bigInt(0),
        requestSize: req,
        limit: Math.max(1, Math.ceil(Math.min(bytes, Number(doc.size)) / req)),
        fileSize: bigInt(doc.size),
        dcId: doc.dcId,
      });
      for await (const chunk of it) {
        await fh.write(chunk);
        got += chunk.length;
        if (got >= bytes) break;
      }
    } finally {
      await fh.close();
    }
    return got;
  }

  /** Pasang gambar kecil untuk file yang sudah ada: dikirim sebagai foto kecil terpisah, ditautkan lewat meta.tm. */
  async attachThumb(f, jpgPath) {
    const buf = await fs.readFile(jpgPath);
    const fh = await fs.open(jpgPath, 'r');
    let input;
    try { input = await this.uploadBytes(fh, 0, buf.length, 'thumb.jpg', { workers: 1 }); } finally { await fh.close(); }
    const r = await retry(() => this.client.invoke(new Api.messages.SendMedia({
      peer: this.peer,
      media: new Api.InputMediaUploadedPhoto({ file: input.file }),
      message: `🖼 ${String(f.n).slice(0, 80)}\n\n${THUMB_TAG} ${JSON.stringify({ f: f.id })}`,
      randomId: generateRandomLong(),
    })), this.rt(`gambar kecil ${f.n}`));
    const msgId = findMsgId(r);
    if (!msgId) throw new Error('Pesan gambar kecil tidak ditemukan');
    await this.setMeta(f, { tm: msgId });
    f.thumb = true;
    return msgId;
  }

  /** Folder anak bernama `name` di `parent` (yang tidak di sampah), atau null. */
  childFolder(parent, name) {
    const want = clipName(name).toLowerCase();
    for (const f of this.folders.values()) if (!f.t && f.p === parent && f.n?.toLowerCase() === want) return f;
    return null;
  }

  /** File utuh bernama `name` di `parent` (ukuran sama kalau `size` diberi), atau null. */
  existing(parent, name, size) {
    const want = clipName(name).toLowerCase();
    for (const f of this.files.values()) {
      if (f.t || f.broken || f.p !== parent || !sameName(f.n?.toLowerCase(), want)) continue;
      if (size == null || size <= 0 || f.parts.reduce((a, p) => a + p.size, 0) === size || f.s === size) return f;
    }
    return null;
  }

  async createFolder(name, parent) {
    const meta = folderMeta({ id: rid(), name, parent, cr: Date.now() });
    const randomId = generateRandomLong();
    const r = await retry(() => this.client.invoke(new Api.messages.SendMessage({ peer: this.peer, message: caption(meta), randomId })), this.rt('buat folder'));
    const msgId = findMsgId(r);
    const f = { id: meta.id, n: meta.n, p: parent, t: false, msgId };
    this.folders.set(f.id, f);
    return f;
  }

  /** Folder `name` di `parent`: pakai yang sudah ada, kalau belum ada dibuat. */
  async ensureFolder(name, parent) {
    const have = this.childFolder(parent, name);
    if (have) return have;
    // Dua pemindahan yang berjalan bersamaan bisa minta folder yang sama: dibuat sekali saja
    const k = `${parent}/${String(name).toLowerCase()}`;
    const making = (this.making ||= new Map());
    if (!making.has(k)) making.set(k, this.createFolder(name, parent).finally(() => making.delete(k)));
    return making.get(k);
  }

  /** Hapus sisa upload setengah jadi (file rusak) supaya tidak dobel. */
  /**
   * Hapus sisa upload yang belum utuh dengan nama yang sama di folder yang sama, kalau versi utuhnya sudah ada.
   * Sisa yang baru dibuat (< 2 jam) dibiarkan: bisa jadi upload dari aplikasi yang masih berjalan.
   */
  async dropBroken(parent, name, keepId, now = Date.now()) {
    const want = String(name).toLowerCase();
    let n = 0;
    for (const f of [...this.files.values()]) {
      if (f.id === keepId || !f.broken || f.t || f.p !== parent || !sameName(f.n?.toLowerCase(), want)) continue;
      if (!(f.meta?.cr && now - f.meta.cr > 2 * 3600 * 1000)) continue;
      await this.removeItem(f.id);
      n++;
    }
    return n;
  }

  /** Sapu semua sisa upload belum utuh yang sudah punya versi utuh dengan nama sama di folder yang sama. */
  async sweepBroken(now = Date.now()) {
    let n = 0;
    for (const f of [...this.files.values()]) {
      if (f.broken || f.t || !f.n) continue;
      n += await this.dropBroken(f.p, f.n, f.id, now);
    }
    return n;
  }

  async removeItem(id) {
    const f = this.files.get(id);
    if (!f) return;
    const ids = f.parts.flatMap((p) => [p.msgId, ...(p.dup || [])]);
    for (let i = 0; i < ids.length; i += 100) {
      await retry(() => this.client.invoke(new Api.channels.DeleteMessages({ channel: this.input, id: ids.slice(i, i + 100) }))).catch(() => {});
    }
    this.files.delete(id);
  }

  /**
   * Unggah file lokal ke folder `parent`. Hasil: item file.
   * opts: { name, mime, thumb: { path, w, h, dur, video }, workers, signal, onProg(bytesDone), itemId }
   */
  async uploadFile(path, opts) {
    const st = await fs.stat(path);
    const size = st.size;
    if (!(size > 0)) throw new Error('File kosong tidak bisa diunggah');
    const name = clipName(opts.name);
    const plan = pieces(size, name, opts.partSize || PART_SIZE);
    const id = opts.itemId || rid();
    const cr = Date.now();
    const fh = await fs.open(path, 'r');
    const item = { id, n: name, p: opts.parent, s: size, t: false, c: plan.length, parts: [] };
    this.files.set(id, item);
    let base = 0;
    // Pesan bagian sebelumnya dikirim sambil byte bagian berikutnya sudah mulai diunggah (file > 1,95 GB)
    let chain = Promise.resolve();
    let chainErr = null;
    const sendPiece = async (pc, input, len) => {
      const meta = fileMeta({ id, i: pc.i, count: plan.length, name, parent: opts.parent, mime: opts.mime, size, cr });
      const attributes = [new Api.DocumentAttributeFilename({ fileName: pc.name })];
      let thumb;
      if (pc.i === 0 && opts.thumb?.path) {
        try {
          const tb = await fs.readFile(opts.thumb.path);
          const th = await fs.open(opts.thumb.path, 'r');
          try { thumb = (await this.uploadBytes(th, 0, tb.length, 'thumb.jpg', { workers: 1, signal: opts.signal })).file; } finally { await th.close(); }
          if (opts.thumb.video) attributes.push(new Api.DocumentAttributeVideo({ duration: opts.thumb.dur || 0, w: opts.thumb.w || 0, h: opts.thumb.h || 0, supportsStreaming: true }));
          else if (opts.thumb.w) attributes.push(new Api.DocumentAttributeImageSize({ w: opts.thumb.w, h: opts.thumb.h }));
        } catch (e) {
          if (opts.signal?.aborted) throw e;
          thumb = undefined;
        }
      }
      const randomId = generateRandomLong();
      let msg;
      for (let a = 0; ; a++) {
        try {
          const r = await retry(() => this.client.invoke(new Api.messages.SendMedia({
            peer: this.peer,
            media: new Api.InputMediaUploadedDocument({
              file: input.file,
              mimeType: plan.length > 1 ? 'application/octet-stream' : (opts.mime || 'application/octet-stream'),
              attributes,
              thumb,
              forceFile: true,
            }),
            message: caption(meta),
            randomId,
          })), { signal: opts.signal, ...this.rt(`kirim ${name}`, 120000) });
          msg = (r.updates || []).map((u) => u.message).find((m) => m?.media?.document) || { id: findMsgId(r) };
          break;
        } catch (e) {
          if (e.errorMessage === 'RANDOM_ID_DUPLICATE') { msg = await this.findSent(id, pc.i); if (msg) break; }
          const miss = /FILE_PART_(\d+)_MISSING/.exec(e.errorMessage || '');
          // Gambar kecil ditolak: kirim file tanpa gambar kecil daripada gagal
          if (!miss && thumb && !opts.signal?.aborted) { this.log(`Gambar kecil ${samar(name)} ditolak (${e.errorMessage || e.message}), dikirim tanpa gambar kecil`); thumb = undefined; continue; }
          if (!miss || a > 50) throw e;
          await input.sendPart(Number(miss[1]));
        }
      }
      item.parts.push({ i: pc.i, msgId: msg.id, size: len });
    };
    try {
      for (const pc of plan) {
        if (chainErr) throw chainErr;
        const len = pc.end - pc.start;
        const t0 = Date.now();
        const input = await this.uploadBytes(fh, pc.start, len, pc.name, {
          workers: opts.workers || 6,
          signal: opts.signal,
          onProg: (b) => opts.onProg?.(base + b),
        });
        if (plan.length > 1) this.log(`Bagian ${pc.i + 1}/${plan.length} ${samar(name)} terkirim (${speedText(len, Date.now() - t0)})`);
        base += len;
        opts.onProg?.(base);
        chain = chain.then(() => (chainErr ? null : sendPiece(pc, input, len)));
        chain.catch((e) => { chainErr ||= e; });
      }
      await chain;
    } finally {
      await chain.catch(() => {});
      await fh.close();
    }
    item.broken = false;
    return item;
  }

  /** Kirim byte [start, start+len) file sebagai satu file Telegram (bagian 512 KB, beberapa sekaligus). */
  async uploadBytes(fh, start, len, name, { workers = 6, signal, onProg } = {}) {
    const total = Math.max(1, Math.ceil(len / UP_PART));
    const big = len > 10 * 1024 * 1024;
    const fileId = generateRandomLong();
    const partLen = (i) => Math.min(UP_PART, len - i * UP_PART);
    const sendPart = async (i, w = 0) => {
      const buf = Buffer.alloc(partLen(i));
      const { bytesRead } = await fh.read(buf, 0, buf.length, start + i * UP_PART);
      if (bytesRead !== buf.length) throw new Error('File sumber terbaca tidak lengkap');
      const req = () => (big
        ? new Api.upload.SaveBigFilePart({ fileId, filePart: i, fileTotalParts: total, bytes: buf })
        : new Api.upload.SaveFilePart({ fileId, filePart: i, bytes: buf }));
      const u = this.upClient(w);
      if (!u.main) {
        // Sambungan tambahan: dicoba sebentar saja, kalau bermasalah bagian ini dikirim lewat sambungan utama
        try {
          await retry(() => u.c.invoke(req()), { signal, tries: 0, timeout: 60000, maxFlood: 30, onFlood });
          u.bad = 0;
          return;
        } catch (e) {
          if (signal?.aborted) throw e;
          if (++u.bad === 3) this.log(`Satu sambungan unggah tambahan bermasalah (${e.errorMessage || e.message}), tidak dipakai lagi`);
        }
      }
      await retry(() => this.client.invoke(req()), { signal, ...this.rt(`bagian ${i + 1}/${total} ${name}`, 60000), onFlood });
    };
    let next = 0, sent = 0, lastT = 0, active = 0;
    const onFlood = (_, premium) => this.upFlood(active, Date.now(), premium);
    const want = Math.min(big ? workers : 1, total);
    const work = async (_, w) => {
      while (next < total) {
        if (signal?.aborted) throw new Error('CANCELLED');
        this.upRelax(want);
        if (active >= this.upCap) { await sleep(200); continue; }
        const i = next++;
        active++;
        try { await sendPart(i, w); } finally { active--; }
        sent += partLen(i);
        this.upSent(partLen(i));
        const now = Date.now();
        if (now - lastT > 1000 || sent === len) { lastT = now; onProg?.(sent); }
      }
    };
    await Promise.all(Array.from({ length: Math.min(big ? workers : 1, total) }, work));
    const file = big
      ? new Api.InputFileBig({ id: fileId, parts: total, name })
      : new Api.InputFile({ id: fileId, parts: total, name, md5Checksum: '' });
    return { file, sendPart };
  }

  async findSent(id, i) {
    for await (const m of this.client.iterMessages(this.peer, { limit: 50 })) {
      const meta = parseMeta(m.message);
      if (meta?.id === id && (meta.i || 0) === i && m.media?.document) return m;
    }
    return null;
  }

  // ---------- catatan pemindahan (#awkjob) ----------
  // Pesan teks biasa di channel yang sama. Aplikasi mengabaikannya di daftar Drive
  // (tidak ada tag #awkdrive), tapi membacanya untuk menampilkan antrean & progres.

  /**
   * Semua catatan pemindahan. Pencarian Telegram (#awkjob) kadang belum memuat pesan yang baru saja
   * dikirim, jadi catatan yang diminta (want) diambil langsung, dan pesan terbaru dibaca tanpa pencarian.
   */
  async jobs(want = 0) {
    const out = new Map();
    const add = (m) => {
      const j = m && parseJob(m.message);
      if (j && !out.has(m.id)) out.set(m.id, { ...j, msgId: m.id });
    };
    if (want) {
      try { const [m] = await retry(() => this.client.getMessages(this.peer, { ids: [want] }), this.rt('baca catatan')); add(m); } catch {}
    }
    for await (const m of this.client.iterMessages(this.peer, { limit: 300 })) add(m);
    try {
      for await (const m of this.client.iterMessages(this.peer, { search: JOB_TAG, limit: 200 })) add(m);
    } catch (e) { this.log?.(`Pencarian antrean gagal: ${e.errorMessage || e.message}`); }
    return [...out.values()];
  }

  /** Catatan pemindahan di pesan-pesan terbaru saja (satu permintaan ringan, untuk mengecek antrean berkala). */
  async recentJobs(limit = 20) {
    const out = [];
    const ms = await this.peek((c) => c.getMessages(this.peer, { limit }));
    for (const m of ms || []) { const j = m && parseJob(m.message); if (j) out.push({ ...j, msgId: m.id }); }
    return out;
  }

  /** Catatan pemindahan lama juga (dicari lewat tandanya), untuk mengenali yang ditekan "Coba lagi". */
  async taggedJobs() {
    const out = [];
    for (const m of await this.peek((c) => c.getMessages(this.peer, { search: JOB_TAG, limit: 100 }))) { const j = m && parseJob(m.message); if (j) out.push({ ...j, msgId: m.id }); }
    return out;
  }

  /**
   * Penyimpan kabar subtitle ke satu pesan di channel. push(s): simpan yang terbaru, paling sering tiap `every` ms,
   * tanpa menahan terjemahannya; flush(s): simpan kabar terakhir. Gagal menyimpan tidak pernah menghentikan apa pun.
   */
  subNote({ every = 30000 } = {}) {
    let id = 0, latest = null, busy = null, at = 0, timer = 0, end = false;
    const save = async () => {
      const text = subText({ ...latest, upd: Date.now() });
      at = Date.now();
      try {
        if (!id) {
          const old = await this.client.getMessages(this.peer, { search: SUB_TAG, limit: 5 });
          id = (old || []).find((m) => parseSub(m?.message))?.id || 0;
        }
        if (id) await this.client.invoke(new Api.messages.EditMessage({ peer: this.peer, id, message: text }));
        else id = (await this.client.sendMessage(this.peer, { message: text, linkPreview: false })).id;
      } catch (e) {
        if (e.errorMessage === 'MESSAGE_ID_INVALID') id = 0;
        if (e.seconds) at = Date.now() + e.seconds * 1000;
        else if (e.errorMessage !== 'MESSAGE_NOT_MODIFIED') this.log?.(`Kabar subtitle gagal disimpan: ${e.errorMessage || e.message}`);
      }
    };
    const run = () => { timer = 0; if (!busy) busy = save().finally(() => { busy = null; }); };
    return {
      push: (s) => { latest = s; if (!timer && !busy && !end) { timer = setTimeout(run, Math.max(0, at + every - Date.now())); timer.unref?.(); } },
      flush: async (s) => { end = true; latest = s; clearTimeout(timer); if (busy) await busy; await save(); },
    };
  }

  async job(msgId, o = {}) {
    const [m] = await retry(() => this.ctl.getMessages(this.peer, { ids: [msgId] }), { ...this.rt('baca catatan'), ...o });
    const j = m && parseJob(m.message);
    return j ? { ...j, msgId } : null;
  }

  async saveJob(job, { maxFlood } = {}) {
    const { msgId, ...data } = job;
    const text = jobText(data);
    try {
      await retry(() => this.ctl.invoke(new Api.messages.EditMessage({ peer: this.peer, id: msgId, message: text })), { tries: 6, ...this.rt('simpan progres'), maxFlood });
    } catch (e) {
      if (e.errorMessage !== 'MESSAGE_NOT_MODIFIED') throw e;
    }
  }
}

/** "12.3 MB/dtk" dari byte dan milidetik. */
export function speedText(bytes, ms) {
  return `${(bytes / 1048576 / Math.max(0.001, ms / 1000)).toFixed(1)} MB/dtk`;
}

export function findMsgId(updates) {
  const list = updates.updates || [];
  for (const u of list) if (u.message?.id) return u.message.id;
  for (const u of list) if (u instanceof Api.UpdateMessageID) return u.id;
  return updates.id;
}
