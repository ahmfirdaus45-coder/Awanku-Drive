import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sameLink, diskBook } from '../server/slot.js';
import { Drive } from '../server/drive.js';
process.env.AWK_TES = '1';
const { runPool } = await import('../server/transfer.js');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const J = (jid, t, link = jid) => ({ jid, t, msgId: t, st: 'antre', n: jid, links: [`https://x/${link}`] });
const mk = (list) => ({ list, jobs: async () => list.map((x) => ({ ...x })), recentJobs: async () => list.map((x) => ({ ...x })), taggedJobs: async () => list.map((x) => ({ ...x })), saveJob: async () => {} });

test('pemindahan berjalan bersamaan, paling banyak sejumlah batasnya, slot tidak bentrok', async () => {
  const list = ['a', 'b', 'c', 'd', 'e'].map((x, i) => J(x, i + 1));
  const now = new Set(); let max = 0; const order = [];
  await runPool({ drive: mk(list), bg: null, par: 3, poll: 5, warm: 0, run: async (_, d, slot) => {
    assert.ok(!now.has(slot)); now.add(slot); max = Math.max(max, now.size); order.push(d.jid);
    await sleep(20); now.delete(slot); d.st = 'selesai'; list.find((x) => x.jid === d.jid).st = 'selesai'; return 'selesai';
  } });
  assert.equal(max, 3); assert.deepEqual(order, ['a', 'b', 'c', 'd', 'e']);
});

test('link baru langsung diambil walau pemindahan besar masih jalan', async () => {
  const list = [J('besar', 1)]; const log = []; let lepas;
  const besar = new Promise((r) => { lepas = r; });
  setTimeout(() => list.push(J('baru', 2)), 30);
  await runPool({ drive: mk(list), bg: null, par: 2, poll: 5, warm: 0, run: async (_, d) => {
    log.push('mulai ' + d.jid);
    if (d.jid === 'besar') await besar; else lepas();
    log.push('selesai ' + d.jid); d.st = 'selesai'; list.find((x) => x.jid === d.jid).st = 'selesai'; return 'selesai';
  } });
  assert.deepEqual(log, ['mulai besar', 'mulai baru', 'selesai baru', 'selesai besar']);
});

test('catatan dengan link yang sama bergiliran', async () => {
  const list = [J('a', 1, 'sama'), J('b', 2, 'sama')]; let n = 0, max = 0;
  await runPool({ drive: mk(list), bg: null, par: 3, poll: 5, warm: 0, run: async (_, d) => { max = Math.max(max, ++n); await sleep(15); n--; d.st = 'selesai'; list.find((x) => x.jid === d.jid).st = 'selesai'; return 'selesai'; } });
  assert.equal(max, 1); assert.ok(list.every((x) => x.st === 'selesai'));
  assert.equal(sameLink({ links: ['a'] }, { links: ['b'] }), false);
});

test('galat satu pemindahan menunggu yang lain selesai; waktu habis minta disambung', async () => {
  const list = [J('a', 1), J('b', 2)]; let ok = false;
  const go = (bad) => runPool({ drive: mk(list), bg: null, par: 2, poll: 5, warm: 0, run: async (_, d) => { if (d.jid === 'a') return bad(); await sleep(25); ok = true; return 'selesai'; } });
  await assert.rejects(go(() => { throw new Error('x'); }), /x/); assert.ok(ok);
  assert.equal(await go(() => 'waktu'), true);
});

test('catatan disk: sisa unduhan pemindahan lain dikurangkan', async () => {
  const b = diskBook(); b.hold('0/a', 0, 100); b.got('0/a', 30);
  assert.equal(await b.free(200, 1), 130); assert.equal(await b.free(200, 0), 200); assert.ok(b.busy(1)); assert.ok(!b.busy(0));
  b.clear(0); assert.ok(!b.busy(1));
});

test('folder yang diminta bersamaan dibuat sekali', async () => {
  const d = new Drive({}, {}); let n = 0;
  d.createFolder = async (name, p) => { n++; await sleep(5); const f = { id: 'f' + n, n: name, p }; d.folders.set(f.id, f); return f; };
  const [a, b] = await Promise.all([d.ensureFolder('Anime', 'root'), d.ensureFolder('anime', 'root')]);
  assert.equal(n, 1); assert.equal(a.id, b.id); assert.equal((await d.ensureFolder('Anime', 'root')).id, a.id);
});

test('dibatalkan saat unduhan diam: langsung diputus dan gilirannya lepas', async () => {
  const http = await import('node:http');
  const srv = http.createServer((q, r) => { r.writeHead(200, { 'Content-Length': 9e6 }); if (q.method === 'HEAD') return r.end(); r.write('x'); }).listen(0, '127.0.0.1');
  await new Promise((k) => srv.once('listening', k));
  const { processJob } = await import('../server/transfer.js');
  let st = 'jalan'; setTimeout(() => { st = 'batal'; }, 500);
  const drive = { files: new Map(), folders: new Map(), job: async () => ({ st }), saveJob: async () => {}, existing: () => null, removeItem: async () => {} };
  const si = globalThis.setInterval; globalThis.setInterval = (f, ms, ...a) => si(f, ms === 15000 ? 100 : ms, ...a);
  const t = Date.now();
  try { assert.equal(await processJob(drive, { jid: 'z', msgId: 1, p: 'root', n: 'z', links: [`http://127.0.0.1:${srv.address().port}/a.mkv`] }, 4), 'batal'); } finally { globalThis.setInterval = si; srv.closeAllConnections(); srv.close(); }
  assert.ok(Date.now() - t < 15000);
});

test('cek antrean: diam dianggap gagal, dua kali gagal pindah sambungan', async () => {
  const macet = { getMessages: () => new Promise(() => {}) }, sehat = { getMessages: async () => [] };
  const d = new Drive(sehat, { log: () => {} }); d.useControl(macet);
  const q = (c) => c.getMessages();
  await assert.rejects(d.peek(q, 20)); await assert.rejects(d.peek(q, 20));
  assert.deepEqual(await d.peek(q, 20), []); assert.equal(d.ctl, sehat);
});

test('Telegram minta jeda untuk catatan: file tetap dipindah, hasil akhir tetap disimpan', async () => {
  const http = await import('node:http');
  const srv = http.createServer((q, r) => { r.writeHead(200, { 'Content-Length': 5000 }); r.end(q.method === 'HEAD' ? '' : Buffer.alloc(5000, 7)); }).listen(0, '127.0.0.1');
  await new Promise((k) => srv.once('listening', k));
  const { processJob } = await import('../server/transfer.js');
  const files = new Map(); let ditolak = 0; const akhir = [];
  const drive = { files, folders: new Map(), job: async () => ({ st: 'jalan' }), removeItem: async () => {}, existing: (p, n, s) => [...files.values()].find((f) => f.n === n && (!s || f.s === s)),
    saveJob: async (d, { maxFlood }) => { if (maxFlood < 190) { ditolak++; throw Object.assign(new Error('FLOOD'), { seconds: 190 }); } akhir.push(d.st); },
    uploadFile: async (f, o) => { files.set(o.itemId, { n: o.name, s: 5000 }); } };
  const t = Date.now(); const B = `http://127.0.0.1:${srv.address().port}`;
  try { assert.equal(await processJob(drive, { jid: 'f', msgId: 1, p: 'root', n: 'f', links: [1, 2, 3].map((i) => `${B}/v${i}.mkv`) }, 5), 'selesai'); } finally { srv.closeAllConnections(); srv.close(); }
  assert.equal(files.size, 3); assert.deepEqual(akhir, ['selesai']);
  assert.equal(ditolak, 1); // sesudah jeda pertama diketahui, simpanan berikutnya dilewati
  assert.ok(Date.now() - t < 30000);
});
