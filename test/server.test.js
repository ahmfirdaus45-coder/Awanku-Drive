import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { classify, splitLinks, shortLink, nameFromUrl, takeBatch } from '../server/links.js';
import { caption, parseMeta, pieces, fileMeta, clipName, PART_SIZE } from '../server/meta.js';
import { Drive, jobText, parseJob, JOB_TAG } from '../server/drive.js';
import { walk, safeName } from '../server/sources.js';

test('format pesan server sama persis dengan aplikasi (core.js)', async () => {
  const core = await fs.readFile(new URL('../src/worker/core.js', import.meta.url), 'utf8');
  const mine = await fs.readFile(new URL('../server/meta.js', import.meta.url), 'utf8');
  const line = (src, start) => src.split('\n').find((l) => l.startsWith(start))?.trim();
  for (const s of ['const caption =', 'const short =', "const TAG = '#awkdrive'"]) {
    const a = line(core, s), b = line(mine.replace("export const TAG = '#awkdrive'", "const TAG = '#awkdrive'").replace(/^export /gm, ''), s);
    assert.ok(a, `core.js punya ${s}`);
    assert.equal(b, a, s);
  }
  assert.match(core, /PART_SIZE = 1950 \* 1024 \* 1024/);
  assert.equal(PART_SIZE, 1950 * 1024 * 1024);
});

test('caption bisa dibaca balik dan nama panjang dipotong', () => {
  const m = fileMeta({ id: 'x1', i: 0, count: 1, name: 'a.mkv', parent: 'root', mime: 'video/x-matroska', size: 10, cr: 5 });
  assert.deepEqual(parseMeta(caption(m)), m);
  assert.equal(clipName('x'.repeat(300) + '.mp4').length, 200);
  assert.ok(clipName('x'.repeat(300) + '.mp4').endsWith('….mp4'));
});

test('pecahan file besar sama dengan aplikasi', () => {
  const p = pieces(PART_SIZE * 2 + 5, 'film.mkv');
  assert.equal(p.length, 3);
  assert.deepEqual(p.map((x) => x.name), ['film.mkv.part001', 'film.mkv.part002', 'film.mkv.part003']);
  assert.equal(p[2].end - p[2].start, 5);
  assert.equal(pieces(100, 'a.txt')[0].name, 'a.txt');
});

test('jenis link dikenali', () => {
  assert.equal(classify('https://drive.google.com/drive/folders/1AbCdEfGhIjKlMn?usp=sharing').kind, 'gdrive-folder');
  assert.equal(classify('https://drive.google.com/drive/u/0/folders/1AbCdEfGhIjKlMn').kind, 'gdrive-folder');
  const f = classify('https://drive.google.com/file/d/1AbCdEfGhIjKlMn/view?usp=drive_link');
  assert.equal(f.kind, 'gdrive');
  assert.equal(f.url, 'https://drive.google.com/uc?id=1AbCdEfGhIjKlMn');
  assert.equal(classify('https://drive.google.com/open?id=1AbCdEfGhIjKlMn').kind, 'gdrive');
  assert.equal(classify('https://mega.nz/file/abcd1234#key-key-key-key').kind, 'mega');
  assert.equal(classify('https://mega.nz/folder/abcd1234#key-key-key-key').label, 'Mega (folder)');
  assert.equal(classify('https://mega.nz/file/abcd'), null); // tanpa kunci
  const db = classify('https://www.dropbox.com/scl/fi/xyz/film.mp4?rlkey=abc&dl=0');
  assert.equal(db.kind, 'direct');
  assert.match(db.url, /dl=1/);
  assert.equal(classify('https://pixeldrain.com/u/AbC123').url, 'https://pixeldrain.com/api/file/AbC123?download');
  assert.equal(classify('https://contoh.com/a/b.zip').kind, 'direct');
  assert.equal(classify('ftp://contoh.com/a'), null);
  assert.equal(classify('bukan link'), null);
});

test('tempelan dipecah jadi link unik', () => {
  const t = 'Ini dia:\nhttps://a.com/1.mp4\n\nhttps://a.com/1.mp4 (https://b.com/2.zip), teks';
  assert.deepEqual(splitLinks(t), ['https://a.com/1.mp4', 'https://b.com/2.zip']);
  assert.equal(splitLinks(Array.from({ length: 30 }, (_, i) => `https://a.com/${i}`).join('\n')).length, 20);
  assert.equal(shortLink('https://www.contoh.com/path/file.mp4?token=rahasia'), 'contoh.com/path/file.mp4');
  assert.equal(nameFromUrl('https://a.com/x/Film%20Bagus.mkv?x=1'), 'Film Bagus.mkv');
  assert.equal(safeName('a/b'), 'a_b');
  const jp = safeName('進撃の巨人'.repeat(18) + '.mkv');
  assert.ok(Buffer.byteLength(jp) <= 240 && jp.endsWith('.mkv'));
  assert.equal(safeName('..'), '_');
  assert.equal(safeName('a'.repeat(300) + '.mp4').length, 240);
});

test('catatan pemindahan: dibaca balik, tidak terbaca sebagai item Drive, muat 4096 karakter', () => {
  const j = { k: 'j', jid: 'j1', st: 'jalan', n: 'Anime', links: ['https://a.com/x'], er: Array.from({ length: 80 }, (_, i) => ({ n: `file ${i} `.repeat(5), e: 'Gagal '.repeat(15) })) };
  const t = jobText(j);
  assert.ok(t.length <= 4000);
  assert.ok(t.includes(JOB_TAG));
  assert.equal(parseJob(t).jid, 'j1');
  assert.equal(parseMeta(t), null);
  assert.equal(parseJob('#awkjob {"k":"d","jid":"x"}'), null);
});

test('folder hasil unduhan dibaca rekursif', async () => {
  const d = await fs.mkdtemp(path.join(os.tmpdir(), 'awk-'));
  await fs.mkdir(path.join(d, 'A', 'B'), { recursive: true });
  await fs.writeFile(path.join(d, 'A', 'B', 'x.txt'), 'x');
  await fs.writeFile(path.join(d, 'y.txt'), 'y');
  await fs.writeFile(path.join(d, 'y.txt.aria2'), 'ctl');
  const w = await walk(d);
  assert.deepEqual(w.map((f) => [...f.rel, f.name].join('/')), ['A/B/x.txt', 'y.txt']);
  await fs.rm(d, { recursive: true, force: true });
});

// Klien Telegram tiruan untuk menguji unggahan tanpa jaringan
function fakeClient() {
  const msgs = [];
  let id = 100;
  const calls = { parts: new Map(), sent: [] };
  return {
    msgs, calls,
    async invoke(req) {
      const k = req.className;
      if (k === 'upload.SaveBigFilePart' || k === 'upload.SaveFilePart') {
        const key = String(req.fileId);
        if (!calls.parts.has(key)) calls.parts.set(key, { total: req.fileTotalParts, got: new Map() });
        calls.parts.get(key).got.set(req.filePart, req.bytes.length);
        return true;
      }
      if (k === 'messages.SendMedia') {
        const m = { id: ++id, message: req.message, media: { document: { size: [...calls.parts.get(String(req.media.file.id)).got.values()].reduce((a, b) => a + b, 0) } } };
        msgs.unshift(m);
        calls.sent.push(req);
        return { updates: [{ message: m }] };
      }
      if (k === 'messages.SendMessage') {
        const m = { id: ++id, message: req.message };
        msgs.unshift(m);
        return { updates: [{ message: m }] };
      }
      throw new Error('tak didukung ' + k);
    },
    async getMessages(_p, { ids } = {}) { return ids ? ids.map((i) => msgs.find((m) => m.id === i)) : msgs.slice(0, 1); },
    async *iterMessages() { for (const m of msgs) yield m; },
  };
}

test('unggah dari server: bagian 512 KB, caption & pecahan sesuai, terbaca sebagai file utuh', async () => {
  const d = await fs.mkdtemp(path.join(os.tmpdir(), 'awk-'));
  const f = path.join(d, 'video.mp4');
  const size = 25 * 1024 * 1024 + 123;
  await fs.writeFile(f, Buffer.alloc(size, 7));
  const c = fakeClient();
  const drive = new Drive(c, { log: () => {} });
  drive.usePeer('1', '2');
  const folder = await drive.ensureFolder('Anime', 'root');
  assert.equal((await drive.ensureFolder('anime', 'root')).id, folder.id, 'folder yang sama dipakai lagi');
  const seen = [];
  const it = await drive.uploadFile(f, { name: 'video.mp4', parent: folder.id, mime: 'video/mp4', partSize: 10 * 1024 * 1024, onProg: (b) => seen.push(b) });
  assert.equal(it.parts.length, 3);
  assert.equal(seen.at(-1), size);
  const metas = c.calls.sent.map((s) => parseMeta(s.message));
  assert.deepEqual(metas.map((m) => m.i), [0, 1, 2]);
  assert.equal(metas[0].c, 3);
  assert.equal(metas[0].p, folder.id);
  assert.equal(metas[0].s, size);
  assert.equal(c.calls.sent[0].media.attributes[0].fileName, 'video.mp4.part001');
  for (const p of c.calls.parts.values()) {
    assert.equal(p.got.size, p.total ?? p.got.size, 'semua bagian terkirim');
    for (const [i, n] of p.got) if (i < p.got.size - 1) assert.equal(n, 512 * 1024);
  }
  // Muat ulang dari "channel": file utuh, dan dikenali sebagai sudah ada
  const again = new Drive(c, { log: () => {} });
  again.usePeer('1', '2');
  await again.load();
  assert.equal(again.files.get(it.id).broken, false);
  assert.ok(again.existing(folder.id, 'VIDEO.mp4', size));
  assert.equal(again.existing(folder.id, 'video.mp4', size + 1), null);
  assert.ok(again.childFolder('root', 'Anime'));
  await fs.rm(d, { recursive: true, force: true });
});

test('server tetap menemukan catatan baru walau pencarian Telegram belum memuatnya', async () => {
  const job = (n) => jobText({ k: 'j', jid: 'j' + n, st: 'antre', n: 'Job ' + n, links: ['https://example.com/a.bin'], t: n });
  const msgs = [
    { id: 9, message: 'bukan catatan' },
    { id: 7, message: job(7) },
    { id: 5, message: job(5) },
  ];
  const client = {
    async getMessages(_p, { ids }) { return ids.map((i) => msgs.find((m) => m.id === i)); },
    async *iterMessages(_p, opts) {
      if (opts.search) { yield msgs[2]; return; } // pencarian cuma kenal catatan lama
      for (const m of msgs.slice(0, opts.limit)) yield m;
    },
  };
  const d = new Drive(client, { log: () => {} });
  d.peer = {};
  const all = await d.jobs(7);
  assert.deepEqual(all.map((j) => j.msgId).sort(), [5, 7]);
  assert.equal(all.find((j) => j.msgId === 7).jid, 'j7');
});

test('panggilan Telegram yang diam dibatasi waktu, dicatat, lalu disambung ulang', async () => {
  const { retry } = await import('../server/drive.js');
  let calls = 0, heals = 0;
  const logs = [];
  const v = await retry(() => { calls++; return calls < 3 ? new Promise(() => {}) : Promise.resolve('ok'); },
    { timeout: 30, heal: async () => { heals++; }, log: (m) => logs.push(m), what: 'bagian 1/1' });
  assert.equal(v, 'ok');
  assert.equal(calls, 3);
  assert.equal(heals, 1);
  assert.ok(logs.every((l) => /bagian 1\/1.*TIMEOUT/.test(l)));
});

test('unggah file dengan gambar kecil: thumb yang dikirim berupa InputFile', async () => {
  const { Api } = await import('telegram');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'awk-up-'));
  const f = path.join(dir, 'a.jpg'), t = path.join(dir, 't.jpg');
  await fs.writeFile(f, Buffer.alloc(700 * 1024, 1));
  await fs.writeFile(t, Buffer.alloc(3000, 2));
  const sent = [];
  const client = {
    async invoke(req) {
      if (req instanceof Api.messages.SendMedia) {
        // meniru gramJS: objek TL harus lengkap waktu dikirim
        if (req.media.thumb && !(req.media.thumb instanceof Api.InputFile)) throw new Error('Required object thumb of InputMediaUploadedDocument is undefined');
        sent.push(req);
        return { updates: [{ message: { id: 50, media: { document: {} } } }] };
      }
      return true;
    },
  };
  const d = new Drive(client, { log: () => {} });
  d.peer = {};
  const it = await d.uploadFile(f, { name: 'a.jpg', parent: 'root', mime: 'image/jpeg', thumb: { path: t, w: 10, h: 10 } });
  assert.equal(sent.length, 1);
  assert.ok(sent[0].media.thumb instanceof Api.InputFile);
  assert.equal(it.parts[0].msgId, 50);
  await fs.rm(dir, { recursive: true, force: true });
});

test('bagian file dibagi ke beberapa sambungan; sambungan tambahan yang rusak tidak menggagalkan unggahan', async () => {
  const d = await fs.mkdtemp(path.join(os.tmpdir(), 'awk-'));
  const f = path.join(d, 'big.bin');
  const size = 12 * 1024 * 1024 + 5;
  await fs.writeFile(f, Buffer.alloc(size, 3));
  const c = fakeClient();
  const used = { main: 0, a: 0, b: 0 };
  const main = { ...c, invoke: (req) => { if (/Part$/.test(req.className)) used.main++; return c.invoke(req); } };
  const a = { invoke: (req) => { used.a++; return c.invoke(req); } };
  const bad = { invoke: async () => { used.b++; throw Object.assign(new Error('RPC_CALL_FAIL'), { errorMessage: 'RPC_CALL_FAIL', code: 500 }); } };
  const drive = new Drive(main, { log: () => {} });
  drive.usePeer('1', '2');
  drive.useUploaders([a, bad]);
  const it = await drive.uploadFile(f, { name: 'big.bin', parent: 'root', workers: 6 });
  assert.equal(it.parts.length, 1);
  const p = [...c.calls.parts.values()][0];
  assert.equal(p.got.size, Math.ceil(size / (512 * 1024)), 'semua bagian sampai');
  assert.ok(used.a > 0, 'sambungan tambahan dipakai');
  assert.ok(drive.ups[1].bad >= 3, 'sambungan rusak ditandai');
  await fs.rm(d, { recursive: true, force: true });
});

test('jeda Telegram yang terlalu lama bisa dilewati pemanggil', async () => {
  const { retry } = await import('../server/drive.js');
  let n = 0;
  await assert.rejects(retry(async () => { n++; throw Object.assign(new Error('FLOOD_WAIT_185'), { seconds: 185 }); }, { maxFlood: 20 }), /FLOOD_WAIT/);
  assert.equal(n, 1);
});

test('file lama dirapikan: nama diberi ekstensi dan gambar kecil ditautkan tanpa unggah ulang', async () => {
  const d = await fs.mkdtemp(path.join(os.tmpdir(), 'awk-'));
  const meta = { id: 'f1', k: 'f', i: 0, c: 1, n: 'Episode 1', p: 'root', m: 'application/octet-stream', s: 9, st: false, t: false, cr: 1, e: 1 };
  const head = Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x42, 0x82, 0x88, 0x6d, 0x61]);
  const msgs = [{ id: 10, message: caption(meta), media: { document: { id: 1, accessHash: 2, fileReference: Buffer.alloc(0), dcId: 4, size: 9, thumbs: [] } } }];
  const edits = [], sends = [];
  const client = {
    async getMessages(_p, { ids } = {}) { return ids ? ids.map((i) => msgs.find((m) => m.id === i)) : msgs.slice(0, 1); },
    async *iterMessages() { for (const m of msgs) yield m; },
    async *iterDownload({ limit }) { assert.equal(limit, 1); yield head; },
    async invoke(req) {
      if (req.className === 'messages.EditMessage') { edits.push(parseMeta(req.message)); return {}; }
      if (req.className === 'upload.SaveFilePart' || req.className === 'upload.SaveBigFilePart') return true;
      if (req.className === 'messages.SendMedia') { sends.push(req); return { updates: [{ message: { id: 55 } }] }; }
      throw new Error('tak didukung ' + req.className);
    },
  };
  const drive = new Drive(client, { log: () => {} });
  drive.usePeer('1', '2');
  await drive.load();
  const f = drive.files.get('f1');
  assert.equal(f.thumb, false);
  const p = path.join(d, 'kepala');
  assert.equal(await drive.headTo(f, p, 4096), 9);
  assert.deepEqual(await fs.readFile(p), head);
  await drive.setMeta(f, { n: 'Episode 1.mkv', m: 'video/x-matroska' });
  assert.equal(edits[0].n, 'Episode 1.mkv');
  assert.equal(edits[0].m, 'video/x-matroska');
  assert.equal(edits[0].s, 9, 'data lain tetap');
  const jpg = path.join(d, 't.jpg');
  await fs.writeFile(jpg, Buffer.alloc(3000, 1));
  assert.equal(await drive.attachThumb(f, jpg), 55);
  assert.equal(sends[0].media.className, 'InputMediaUploadedPhoto');
  assert.equal(edits.at(-1).tm, 55);
  assert.equal(edits.at(-1).n, 'Episode 1.mkv');
  assert.ok(f.thumb);
  // Run berikutnya: file sudah dianggap punya gambar kecil, dan nama lama tetap cocok
  assert.ok(drive.existing('root', 'Episode 1', 9));
  await fs.rm(d, { recursive: true, force: true });
});

test('nama yang memuat tanda #awkdrive tetap terbaca', () => {
  const m = fileMeta({ id: 'x2', i: 0, count: 1, name: 'Catatan #awkdrive rahasia.txt', parent: 'root', mime: 'text/plain', size: 3, cr: 1 });
  assert.deepEqual(parseMeta(caption(m)), m);
  const d = { id: 'd1', k: 'd', n: 'Folder #awkdrive {x}', p: 'root' };
  assert.deepEqual(parseMeta(caption(d)), d);
  assert.equal(parseMeta('#awkdrive {"id":"lama","k":"d"}').id, 'lama');
});

test('file besar: bagian berikutnya diunggah sambil pesan bagian sebelumnya dikirim, urutan tetap', async () => {
  const d = await fs.mkdtemp(path.join(os.tmpdir(), 'awk-'));
  const f = path.join(d, 'film.mkv');
  const size = 31 * 1024 * 1024;
  await fs.writeFile(f, Buffer.alloc(size, 9));
  const c = fakeClient();
  const order = [];
  let release;
  const gate = new Promise((r) => { release = r; });
  const main = { ...c, invoke: async (req) => {
    if (req.className === 'messages.SendMedia') { order.push('kirim'); if (order.filter((x) => x === 'kirim').length === 1) await gate; }
    else if (/Part$/.test(req.className) && order.at(-1) !== 'bagian') order.push('bagian');
    return c.invoke(req);
  } };
  const drive = new Drive(main, { log: () => {} });
  drive.usePeer('1', '2');
  const up = drive.uploadFile(f, { name: 'film.mkv', parent: 'root', partSize: 15 * 1024 * 1024, workers: 4 });
  // Pesan pertama ditahan: bagian kedua tetap terunggah dulu
  while (order.filter((x) => x === 'bagian').length < 2) await new Promise((r) => setTimeout(r, 5));
  release();
  const it = await up;
  assert.equal(it.parts.length, 3);
  assert.deepEqual(c.calls.sent.map((s) => parseMeta(s.message).i), [0, 1, 2]);
  assert.deepEqual(it.parts.map((p) => p.i), [0, 1, 2]);
  await fs.rm(d, { recursive: true, force: true });
});

test('pesan bagian gagal: unggahan berhenti dan gagal, tidak menggantung', async () => {
  const d = await fs.mkdtemp(path.join(os.tmpdir(), 'awk-'));
  const f = path.join(d, 'film.mkv');
  await fs.writeFile(f, Buffer.alloc(31 * 1024 * 1024, 1));
  const c = fakeClient();
  const main = { ...c, invoke: async (req) => {
    if (req.className === 'messages.SendMedia') throw Object.assign(new Error('CHAT_WRITE_FORBIDDEN'), { errorMessage: 'CHAT_WRITE_FORBIDDEN', code: 403 });
    return c.invoke(req);
  } };
  const drive = new Drive(main, { log: () => {} });
  drive.usePeer('1', '2');
  await assert.rejects(drive.uploadFile(f, { name: 'film.mkv', parent: 'root', partSize: 10 * 1024 * 1024, workers: 4 }), /CHAT_WRITE_FORBIDDEN/);
  await fs.rm(d, { recursive: true, force: true });
});

test('teks kecepatan unggah', async () => {
  const { speedText } = await import('../server/drive.js');
  assert.equal(speedText(10 * 1048576, 2000), '5.0 MB/dtk');
});

test('sisa upload belum utuh dengan nama sama dihapus setelah versi utuh terkirim', async () => {
  const removed = [];
  const drive = new Drive({}, { log: () => {} });
  drive.removeItem = async (id) => { removed.push(id); drive.files.delete(id); };
  const old = { cr: Date.now() - 3 * 3600 * 1000 };
  drive.files.set('a', { id: 'a', n: 'Film.mkv', p: 'x', broken: true, parts: [], meta: old });
  drive.files.set('b', { id: 'b', n: 'film.mkv', p: 'x', broken: false, parts: [] });
  drive.files.set('c', { id: 'c', n: 'Film.mkv', p: 'y', broken: true, parts: [], meta: old });
  drive.files.set('d', { id: 'd', n: 'Lain.mkv', p: 'x', broken: true, parts: [], meta: old });
  drive.files.set('e', { id: 'e', n: 'Film.mkv', p: 'x', broken: true, parts: [], meta: { cr: Date.now() - 60000 } });
  assert.equal(await drive.dropBroken('x', 'film.mkv', 'b'), 1, 'yang baru (mungkin masih diunggah aplikasi) dibiarkan');
  assert.deepEqual(removed, ['a']);
  drive.files.set('a2', { id: 'a2', n: 'Lain.mkv', p: 'x', broken: false, parts: [] });
  assert.equal(await drive.sweepBroken(), 1);
  assert.deepEqual(removed, ['a', 'd']);
  assert.ok(drive.files.has('c'), 'folder lain tanpa versi utuh tidak disentuh');
});

test('Telegram minta jeda saat unggah: bagian sekaligus dikurangi, unggahan tetap utuh', async () => {
  const d = await fs.mkdtemp(path.join(os.tmpdir(), 'awk-'));
  const f = path.join(d, 'v.mkv');
  const size = 12 * 1024 * 1024;
  await fs.writeFile(f, Buffer.alloc(size, 2));
  const c = fakeClient();
  let inflight = 0, peak = 0, floods = 0;
  const main = { ...c, invoke: async (req) => {
    if (!/Part$/.test(req.className)) return c.invoke(req);
    inflight++;
    try {
      await new Promise((r) => setTimeout(r, 5));
      if (inflight > 3) { floods++; throw Object.assign(new Error('FLOOD_WAIT_X'), { errorMessage: 'FLOOD_WAIT_X', seconds: 0.01 }); }
      peak = Math.max(peak, inflight);
      return c.invoke(req);
    } finally { inflight--; }
  } };
  const logs = [];
  const drive = new Drive(main, { log: (m) => logs.push(m) });
  drive.usePeer('1', '2');
  const it = await drive.uploadFile(f, { name: 'v.mkv', parent: 'root', workers: 8 });
  assert.equal(it.parts.length, 1);
  const p = [...c.calls.parts.values()][0];
  assert.equal(p.got.size, size / (512 * 1024), 'semua bagian sampai');
  assert.ok(floods > 0);
  assert.ok(drive.upCap <= 4, `batas turun (${drive.upCap})`);
  assert.ok(logs.some((m) => /dikurangi jadi/.test(m)));
  await fs.rm(d, { recursive: true, force: true });
});

test('akun kedua: mulai dari batas awal, naik pelan saat lancar, turun saat jeda', async () => {
  const logs = [];
  const drive = new Drive({}, { log: (m) => logs.push(m) });
  const t = 1_000_000;
  drive.upRamp(16, t);
  assert.equal(drive.upCap, 16);
  drive.upRelax(48, t + 60_000);
  assert.equal(drive.upCap, 16, 'belum 1 menit');
  drive.upRelax(48, t + 121_000);
  assert.equal(drive.upCap, 18);
  drive.upFlood(18, t + 130_000);
  assert.equal(drive.upCap, 9);
  assert.ok(logs.some((m) => /dikurangi jadi 9/.test(m)));
});

test('akun dibatasi Telegram: jumlah bagian dicari dari kecepatan, bukan dikurangi terus', async () => {
  const mk = () => { const logs = []; const d = new Drive({}, { log: (m) => logs.push(m) }); d.upCap = 18; return { d, logs }; };
  const run = (d, speed, from, mins) => { // jeda tiap 17 detik, kecepatan menurut jumlah bagian
    let t = from;
    for (let i = 0; i < mins * 60; i++) { t += 1000; if (i % 17 === 0) d.upFlood(d.upCap, t, true); d.upSent(speed(d.upCap)); d.upRelax(18, t); }
    return t;
  };
  const a = mk(); let t = run(a.d, (c) => c * 30_000, 1e6, 12);
  assert.equal(a.d.upCap, 16, 'makin banyak makin cepat: naik sampai batas atas');
  assert.ok(a.logs.some((m) => /FLOOD_PREMIUM_WAIT/.test(m)));
  const b = mk(); run(b.d, () => 60_000, 1e6, 12);
  assert.equal(b.d.upCap, 4, 'tidak membantu: tetap sedikit');
  for (let i = 0; i < 200; i++) { t += 1000; a.d.upRelax(18, t); }
  assert.equal(a.d.tune, null); assert.equal(a.d.upCap, 18, 'batas selesai: kembali penuh');
});

test('FLOOD_PREMIUM_WAIT dibedakan dari FLOOD_WAIT', async () => {
  const { RPCMessageToError } = (await import('telegram/errors/index.js')).default;
  const p = RPCMessageToError({ errorMessage: 'FLOOD_PREMIUM_WAIT_15', errorCode: 420 }, {});
  assert.equal(p.seconds, 15); assert.equal(p.premium, true);
  assert.ok(!RPCMessageToError({ errorMessage: 'FLOOD_WAIT_15', errorCode: 420 }, {}).premium);
});

test('link OneDrive dikenali', async () => {
  assert.equal(classify('https://1drv.ms/f/s!AbcDEF123').kind, 'onedrive');
  assert.equal(classify('https://onedrive.live.com/?id=ABC&cid=DEF').kind, 'onedrive');
  const { oneShareId } = await import('../server/sources.js');
  assert.equal(oneShareId('https://1drv.ms/f/s!Ab'), 'u!aHR0cHM6Ly8xZHJ2Lm1zL2YvcyFBYg');
});

test('link SharePoint dikenali; halaman web tidak dianggap file', async () => {
  const c = classify('https://untirta-my.sharepoint.com/:v:/r/personal/x/Documents/a.mp4?csf=1&web=1&e=abc');
  assert.equal(c.kind, 'sharepoint');
  assert.ok(c.ms);
  const { notWebPage } = await import('../server/sources.js');
  const d = await fs.mkdtemp(path.join(os.tmpdir(), 'awk-'));
  const f = path.join(d, 'stream.aspx');
  await fs.writeFile(f, '\n<!DOCTYPE html><html><body>login</body></html>');
  await assert.rejects(notWebPage([{ abs: f, name: 'stream.aspx', rel: [] }], c), /perlu login/);
  const g = path.join(d, 'video.mp4');
  await fs.writeFile(g, Buffer.from([0, 0, 0, 0x20, 0x66, 0x74, 0x79, 0x70]));
  await notWebPage([{ abs: g, name: 'video.mp4', rel: [] }], c);
  await fs.rm(d, { recursive: true, force: true });
});

test('takeBatch: paling banyak 20 link, muat di catatan, sisanya tidak dibuang', async () => {
  const { jobText, newJob } = await import('../src/jobs.js');
  const many = Array.from({ length: 25 }, (_, i) => `https://drive.google.com/file/d/${i}/view`);
  const a = takeBatch(many);
  assert.equal(a.take.length, 20);
  assert.equal(a.rest.length, 5);
  const long = Array.from({ length: 20 }, (_, i) => `https://kampus-my.sharepoint.com/:v:/g/personal/x/${'E'.repeat(280)}${i}`);
  const b = takeBatch(long);
  assert.ok(b.take.length < 20 && b.take.length > 0);
  assert.equal(b.take.length + b.rest.length, 20);
  const j = newJob({ links: b.take, name: 'n', parent: 'root', where: 'Drive' });
  j.cur = { n: 'x'.repeat(200) };
  j.er = Array.from({ length: 30 }, () => 'galat panjang '.repeat(5));
  const kept = JSON.parse(jobText(j).split('#awkjob ')[1]).links;
  assert.equal(kept.length, b.take.length);
  assert.ok(jobText(j).length <= 4000);
});

test('Acefile, MediaFire, dan resourcekey Google Drive dikenali', () => {
  assert.deepEqual(classify('https://acefile.co/f/12345678/naruto-01-mkv'), { kind: 'acefile', url: 'https://acefile.co/f/12345678', label: 'Acefile' });
  assert.equal(classify('https://acefile.co/player/987654').kind, 'acefile');
  assert.equal(classify('https://acefile.co/'), null);
  assert.equal(classify('https://www.mediafire.com/file/abc123xyz/video.mp4/file').kind, 'mediafire');
  assert.equal(classify('https://www.mediafire.com/folder/abc123/Anime').kind, 'mediafire-folder');
  assert.equal(classify('https://download1234.mediafire.com/x/abc/video.mp4').kind, 'direct');
  assert.equal(classify('https://drive.google.com/file/d/1AbCdEfGhIjKlMn/view?resourcekey=0-AbC_d').url, 'https://drive.google.com/uc?id=1AbCdEfGhIjKlMn&resourcekey=0-AbC_d');
});

test('unpack membuka kode padat Acefile dan acefileDrive membaca ID Drive', async () => {
  const { acefileDrive, mediafireUrl, aria2Err } = await import('../server/sources.js');
  const { unpack } = await import('../server/links.js');
  const code = Buffer.from('1AbCdEfGhIjKlMnOpQ').toString('base64');
  const packed = `eval(function(p,a,c,k,e,d){return p}('0 1={"2":"${code}"};',3,3,'var|cfg|code'.split('|'),0,{}))`;
  assert.match(unpack(packed), /var cfg=\{"code":"/);
  const html = `<html><body><script>${packed}</script></body></html>`;
  const f1 = async () => ({ status: 200, url: 'x', text: async () => html });
  assert.equal(await acefileDrive('https://acefile.co/f/123', { f: f1 }), '1AbCdEfGhIjKlMnOpQ');
  // Tanpa kode di halaman: pakai resource_check
  const f2 = async (u) => (u.includes('resource_check') ? { status: 200, json: async () => ({ data: '1ZyXwVuTsRqPoNm' }) } : { status: 200, url: u, text: async () => '<html>kosong</html>' });
  assert.equal(await acefileDrive('https://acefile.co/f/123', { f: f2 }), '1ZyXwVuTsRqPoNm');
  // Halaman sudah 404 tapi file Drive-nya masih ada: tetap ketemu. Dua-duanya 404: dilaporkan terhapus
  const f4 = async (u) => (u.includes('resource_check') ? { status: 200, json: async () => ({ code: 200, data: '1ZyXwVuTsRqPoNm' }) } : { status: 404, url: u, text: async () => '404' });
  assert.equal(await acefileDrive('https://acefile.co/f/123', { f: f4 }), '1ZyXwVuTsRqPoNm');
  const f5 = async (u) => (u.includes('resource_check') ? { status: 200, json: async () => ({ code: 404 }) } : { status: 404, url: u, text: async () => '404' });
  await assert.rejects(acefileDrive('https://acefile.co/f/123', { f: f5 }), /terhapus|sudah dihapus/);
  const f3 = async (u) => (u.includes('resource_check') ? { status: 403, json: async () => { throw new Error('x'); } } : { status: 403, url: u, text: async () => 'Just a moment...' });
  await assert.rejects(acefileDrive('https://acefile.co/f/123', { f: f3 }), /anti-bot/);
  const mf = async (u) => ({ status: 200, url: u, text: async () => `<a class="input popsok" aria-label="Download file" href="https://download2399.mediafire.com/ab/cd/video.mp4" id="downloadButton">` });
  assert.equal(await mediafireUrl('https://www.mediafire.com/file/cd/video.mp4/file', { f: mf }), 'https://download2399.mediafire.com/ab/cd/video.mp4');
  const scr = Buffer.from('https://download9.mediafire.com/z/v.mkv').toString('base64');
  const mf2 = async (u) => ({ status: 200, url: u, text: async () => `<a href="javascript:void(0)" id="downloadButton" data-scrambled-url="${scr}">` });
  assert.equal(await mediafireUrl('https://www.mediafire.com/file/z/v.mkv/file', { f: mf2 }), 'https://download9.mediafire.com/z/v.mkv');
  assert.equal(aria2Err('12/23 [ERROR] CUID#7 - Download aborted. URI=https://a.b/c\nException: [AbstractCommand.cc:351] errorCode=1 URI=https://a.b/c\n  -> [SocketCore.cc:1019] errorCode=1 Failed to establish connection, cause: Connection refused\n\nIf there are any errors, then see the log file.'), 'server sumber menolak sambungan');
  assert.equal(aria2Err('x\n  -> [HttpSkipResponseCommand.cc:239] errorCode=24 Authorization failed.\nIf there are any errors, then see the log file.'), 'Authorization failed.');
});

test('catchUp dan folderNow mengenali folder yang dibuat di HP sesudah run memuat Drive', async () => {
  const { folderMeta } = await import('../server/meta.js');
  const msgs = [{ id: 10, message: caption(folderMeta({ id: 'lama', name: 'Anime', parent: 'root', cr: 1 })) }];
  const client = {
    async getMessages(_p, o) {
      if (o.ids) return o.ids.map((id) => msgs.find((m) => m.id === id));
      return [...msgs].sort((a, b) => b.id - a.id).slice(0, o.limit || 1);
    },
    async *iterMessages(_p, o = {}) { for (const m of [...msgs].sort((a, b) => b.id - a.id)) if (!o.minId || m.id > o.minId) yield m; },
  };
  const d = new Drive(client, { log: () => {} });
  d.peer = {};
  d.span = async (_c, _p, lo, hi) => msgs.filter((m) => m.id > lo && m.id <= hi);
  await d.load();
  assert.ok(d.folders.has('lama'));
  // Folder dibuat di HP sesudah run memuat Drive
  msgs.push({ id: 11, message: caption(folderMeta({ id: 'baru', name: 'Towa', parent: 'lama', cr: 2 })) });
  assert.equal(d.folders.has('baru'), false);
  const f = await d.folderNow('baru');
  assert.equal(f?.p, 'lama');
  // Dibuang ke Sampah dari HP: status dibaca ulang
  msgs[1].message = caption({ ...parseMeta(msgs[1].message), t: 1 });
  assert.equal((await d.folderNow('baru')).t, true);
  assert.equal(await d.folderNow('tidak-ada'), null);
});
