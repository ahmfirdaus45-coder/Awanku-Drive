// Arsip dari link: isinya masuk Drive, arsipnya tidak. Alat asli (7z, unrar, tar, aria2c); dilewati kalau tidak terpasang.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { isArchive, volume, archiveTitle, list, unpack, mark } from '../server/arsip.js';
import { clipName } from '../server/meta.js';
import { jobText, parseJob, newJob } from '../src/jobs.js';

const ada = (c) => spawnSync('sh', ['-c', `command -v ${c}`]).status === 0;
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'awk-arsip-'));
test.after(() => fs.rmSync(T, { recursive: true, force: true }));
const sh = (c, a, cwd) => { const r = spawnSync(c, a, { cwd, encoding: 'utf8', env: { ...process.env, LC_ALL: 'C.UTF-8' } }); assert.equal(r.status, 0, r.stdout + r.stderr); };

// Isi contoh
const SRC = path.join(T, 'src');
const isi = { 'Eps 01 - 天気の子.mkv': 300000, 'Eps 02.mkv': 200000, 'Extra/OP [1080p].mkv': 90000, '__MACOSX/x': 10, 'Extra/Thumbs.db': 5 };
for (const [n, s] of Object.entries(isi)) { const p = path.join(SRC, n); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, Buffer.from(Array.from({ length: s }, (_, i) => (i * 7 + s + (i >> 7)) % 251))); }
const GOOD = ['Eps 01 - 天気の子.mkv', 'Eps 02.mkv', 'Extra/OP [1080p].mkv'];
const A = path.join(T, 'a');
fs.mkdirSync(A);
if (ada('7z')) {
  sh('7z', ['a', path.join(A, 'Anime.zip'), '.'], SRC);
  sh('7z', ['a', path.join(A, 'Anime.7z'), '.'], SRC);
  sh('7z', ['a', '-prahasia', path.join(A, 'Kunci.zip'), 'Eps 02.mkv'], SRC);
  sh('7z', ['a', '-prahasia', '-mhe=on', path.join(A, 'Kunci.7z'), 'Eps 02.mkv'], SRC);
  sh('7z', ['a', '-mx0', '-v200k', path.join(A, 'Pecah.7z'), '.'], SRC);
  sh('7z', ['a', '-mx0', path.join(A, 'Satu.zip'), 'Eps 02.mkv'], SRC);
  sh('7z', ['a', '-mx0', path.join(A, 'Bungkus.zip'), 'Anime.zip', 'Satu.zip'], A);
}
sh('tar', ['-czf', path.join(A, 'Anime.tar.gz'), '-C', SRC, '.']);
if (ada('rar')) {
  sh('rar', ['a', '-r', '-idq', path.join(A, 'Anime.rar'), '.'], SRC);
  sh('rar', ['a', '-r', '-idq', '-m0', '-v200k', path.join(A, 'Film.rar'), '.'], SRC);
  sh('rar', ['a', '-idq', '-prahasia', path.join(A, 'Kunci.rar'), 'Eps 02.mkv'], SRC);
}
fs.writeFileSync(path.join(A, 'Rusak.zip'), 'PK\x03\x04 bukan arsip');

test('nama arsip, bagian, dan judul', () => {
  for (const n of ['a.zip', 'a.RAR', 'a.7z', 'a.tar.gz', 'a.tgz', 'a.tar.xz']) assert.ok(isArchive(n), n);
  for (const n of ['a.docx', 'a.apk', 'a.cbz', 'a.epub', 'a.mkv', 'a.gz', '', null]) assert.ok(!isArchive(n), String(n));
  assert.equal(volume('F.part2.rar').id, volume('f.PART01.rar').id);
  assert.deepEqual([volume('x.7z.001').i, volume('x.7z.010').i], [1, 10]);
  assert.equal(volume('x.rar'), null);
  assert.deepEqual([volume('x.rar', ['x.r00']).i, volume('x.r00').i, volume('x.rar', ['x.r00']).id === volume('x.r01').id], [0, 1, true]);
  assert.equal(volume('x.zip', ['x.z01']).id, volume('x.z01').id);
  assert.equal(volume('x.zip', ['x.r00']), null);
  for (const [n, t] of [['F.part01.rar', 'F'], ['F.7z.001', 'F'], ['F.S01.zip', 'F.S01'], ['F.tar.gz', 'F']]) assert.equal(archiveTitle(n), t);
});

const bersihkan = (l) => l.map((x) => x.name.replace(/^\.\//, '')).filter((n) => GOOD.includes(n)).sort();
for (const f of ['Anime.zip', 'Anime.7z', 'Anime.tar.gz', 'Anime.rar', 'Film.part1.rar', 'Pecah.7z.001']) {
  const p = path.join(A, f);
  test(`daftar & bongkar ${f}: cukup ruang dan satu per satu`, { skip: !fs.existsSync(p) }, async () => {
    const l = await list(p);
    assert.deepEqual(bersihkan(l), [...GOOD].sort());
    assert.equal(l.find((x) => x.name.endsWith('Eps 02.mkv')).size, 200000);
    for (const sempit of [true, false]) {
      const out = path.join(T, 'o'); const got = {}; let langkah = 0;
      const salin = path.join(T, 'x'); fs.mkdirSync(salin, { recursive: true });
      const vols = fs.readdirSync(A).filter((n) => n === f || (volume(f) && volume(n)?.id === volume(f).id));
      for (const v of vols) fs.copyFileSync(path.join(A, v), path.join(salin, v));
      for await (const { info, files } of unpack(path.join(salin, f), out, { free: async () => 512 * 1024 * 1024 + (sempit ? 400000 : 1e9), volumes: vols.map((v) => path.join(salin, v)) })) {
        langkah++; assert.equal(info.n, 3);
        for (const x of files) got[[...x.rel, x.name].join('/')] = fs.readFileSync(x.abs);
      }
      assert.equal(langkah, sempit ? 3 : 1);
      assert.equal(fs.existsSync(path.join(salin, f)), sempit, 'arsip dihapus dari disk setelah semua keluar');
      assert.deepEqual(Object.keys(got).sort(), [...GOOD].sort());
      for (const n of GOOD) assert.ok(got[n].equals(fs.readFileSync(path.join(SRC, n))), n);
      fs.rmSync(out, { recursive: true, force: true }); fs.rmSync(salin, { recursive: true, force: true });
    }
  });
}
for (const f of ['Kunci.zip', 'Kunci.7z', 'Kunci.rar']) test(`${f} dikenali terkunci`, { skip: !fs.existsSync(path.join(A, f)) }, () => assert.rejects(list(path.join(A, f)), (e) => e.why === 'sandi'));

test('tanda arsip tidak membuat catatan melewati batas Telegram', () => {
  const j = newJob({ links: ['https://a.com/x.zip'], name: '' });
  j.ax = Array.from({ length: 900 }, (_, i) => `${mark(i)}:12`);
  const t = jobText(j);
  assert.ok(t.length <= 4000);
  assert.equal(parseJob(t).ax.at(-1), j.ax.at(-1));
});

// ---- pemindahan penuh dengan Drive tiruan ----
const lengkap = ada('7z') && ada('aria2c');
class DriveTiruan {
  constructor() { this.files = new Map(); this.folders = new Map(); this.n = 0; this.gagal = null; }
  async job() { return { st: 'jalan' }; }
  async saveJob(d) { parseJob(jobText(d)); }
  async ensureFolder(n, p) { for (const f of this.folders.values()) if (f.p === p && f.n.toLowerCase() === clipName(n).toLowerCase()) return f; const f = { id: 'd' + ++this.n, n, p }; this.folders.set(f.id, f); return f; }
  existing(p, n, s) { for (const f of this.files.values()) if (f.p === p && f.n.toLowerCase() === clipName(n).toLowerCase() && (!s || f.s === s)) return f; return null; }
  async uploadFile(abs, o) { if (this.gagal === o.name) { this.gagal = null; throw new Error('putus'); } this.files.set(o.itemId, { id: o.itemId, n: o.name, p: o.parent, s: fs.statSync(abs).size }); this.up = (this.up || 0) + 1; return this.files.get(o.itemId); }
  async removeItem(id) { this.files.delete(id); }
  async dropBroken() { return 0; }
  pohon() { const j = (p) => { const f = this.folders.get(p); return f ? j(f.p) + f.n + '/' : ''; }; return [...this.files.values()].map((f) => j(f.p) + f.n).sort(); }
}
test('pemindahan penuh', { skip: !lengkap }, async (t) => {
  process.env.AWK_TES = '1';
  process.env.AWK_WORK = path.join(T, 'kerja');
  fs.mkdirSync(process.env.AWK_WORK);
  const { processJob } = await import('../server/transfer.js');
  const ambil = [];
  const srv = http.createServer((q, r) => {
    const n = decodeURIComponent(q.url.slice(1)); if (q.method === 'GET') ambil.push(n);
    const p = path.join(A, n); if (!fs.existsSync(p)) { r.writeHead(404); return r.end(); }
    const b = fs.readFileSync(p); r.writeHead(200, { 'Content-Length': b.length }); r.end(q.method === 'HEAD' ? undefined : b);
  }).listen(0, '127.0.0.1');
  await new Promise((r) => srv.once('listening', r));
  const U = (n) => `http://127.0.0.1:${srv.address().port}/${encodeURIComponent(n)}`;
  const jalan = async (links, o = {}, drive = new DriveTiruan()) => { const d = { ...newJob({ links, name: o.name || '', parent: o.p || 'root' }), msgId: 1, ...o.d }; const r = await processJob(drive, d); return { r, d, drive }; };
  // Folder OneDrive tiruan
  const fetch0 = globalThis.fetch;
  let folder = [];
  globalThis.fetch = async (u, i) => {
    const js = (b) => ({ ok: true, status: 200, json: async () => b, text: async () => '' });
    u = String(u);
    if (u.includes('badger')) return js({ token: 't' });
    if (u.includes('/shares/')) return js({ id: 'R', name: 'Koleksi', folder: {}, parentReference: { driveId: 'D' } });
    if (u.includes('/children')) return js({ value: folder.map((n) => ({ id: n, name: n, size: fs.statSync(path.join(A, n)).size })) });
    const m = /items\/([^?]+)\?/.exec(u); if (m) return js({ id: m[1], name: m[1], '@content.downloadUrl': U(m[1]) });
    return fetch0(u, i);
  };
  try {
    await t.test('satu arsip ke folder tujuan: isi langsung di folder itu, arsip tidak ikut', async () => {
      const dr = new DriveTiruan(); dr.folders.set('F', { id: 'F', n: 'Tujuan', p: 'root' });
      const { r, d } = await jalan([U('Anime.zip')], { p: 'F' }, dr);
      assert.equal(r, 'selesai'); assert.deepEqual(dr.pohon(), GOOD.map((x) => 'Tujuan/' + x).sort());
      assert.deepEqual([d.fd, d.ft, d.nf], [3, 3, 0]);
      // Dijalankan ulang dengan catatan yang sama: tidak diunduh lagi
      ambil.length = 0; await processJob(dr, d); assert.equal(ambil.length, 0); assert.equal(dr.up, 3); assert.deepEqual([d.fd, d.ft], [3, 3]);
    });
    await t.test('ke Drive utama: dibuatkan folder; nama dari pengguna dipakai; satu video tanpa folder', async () => {
      assert.deepEqual((await jalan([U('Anime.7z')])).drive.pohon(), GOOD.map((x) => 'Anime/' + x).sort());
      assert.deepEqual((await jalan([U('Anime.7z')], { name: 'Tenki' })).drive.pohon(), GOOD.map((x) => 'Tenki/' + x).sort());
      assert.deepEqual((await jalan([U('Satu.zip')])).drive.pohon(), ['Eps 02.mkv']);
      assert.deepEqual((await jalan([U('Satu.zip')], { name: 'Film' })).drive.pohon(), ['Film.mkv']);
    });
    await t.test('bagian dari link terpisah digabung', async () => {
      const v = fs.readdirSync(A).filter((n) => n.startsWith('Pecah')).reverse();
      const { r, d, drive } = await jalan(v.map(U));
      assert.equal(r, 'selesai'); assert.deepEqual(drive.pohon(), GOOD.map((x) => 'Pecah/' + x).sort()); assert.deepEqual([d.fd, d.ft], [3, 3]);
      ambil.length = 0; await processJob(drive, d); assert.equal(ambil.length, 0); assert.deepEqual([d.fd, d.ft], [3, 3]);
    });
    await t.test('folder berisi arsip pecah, arsip biasa, dan arsip di dalam arsip', async () => {
      folder = [...fs.readdirSync(A).filter((n) => n.startsWith('Film.part')), 'Bungkus.zip'];
      const { r, d, drive } = await jalan(['https://1drv.ms/f/s!abc']);
      assert.equal(r, 'selesai', JSON.stringify(d.er));
      const film = folder.length > 1 ? GOOD.map((x) => 'Koleksi/' + x) : [];
      assert.deepEqual(drive.pohon(), [...film, ...GOOD.map((x) => 'Koleksi/Anime/' + x), ...(film.length ? [] : ['Koleksi/Eps 02.mkv'])].sort());
      assert.equal(d.fd, d.ft);
    });
    await t.test('dikunci sandi atau rusak: arsip disimpan apa adanya dengan catatan', async () => {
      for (const n of ['Kunci.zip', 'Rusak.zip']) {
        const { r, d, drive } = await jalan([U(n)]);
        assert.equal(r, 'selesai'); assert.deepEqual(drive.pohon(), [n]); assert.match(d.notes[0], /disimpan sebagai arsip/); assert.deepEqual([d.fd, d.ft], [1, 1]);
      }
    });
    await t.test('bagian kurang: potongan yang ada tetap disimpan', async () => {
      const { drive, d } = await jalan([U('Pecah.7z.001')]);
      assert.deepEqual(drive.pohon(), ['Pecah.7z.001']); assert.equal(d.notes.length, 1);
    });
    assert.deepEqual(fs.readdirSync(path.join(process.env.AWK_WORK)).flatMap((x) => fs.readdirSync(path.join(process.env.AWK_WORK, x))).filter((x) => !/^list$/.test(x)), [], 'disk kerja bersih');
  } finally { globalThis.fetch = fetch0; srv.close(); srv.closeAllConnections?.(); setTimeout(() => process.exit(process.exitCode || 0), 500).unref(); }
});
