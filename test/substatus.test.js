import { test } from 'node:test';
import assert from 'node:assert/strict';
import { subText, parseSub, subView } from '../src/substatus.js';
import { parseJob } from '../src/jobs.js';
import { parseMeta } from '../server/meta.js';
import { translateAll, plan, countSubs } from '../server/subs.js';
import { Drive } from '../server/drive.js';

const now = 1e12;
const S = { st: 'jalan', tot: 10, i: 4, have: 7, vid: 20, done: 3, none: 1, failed: 0, upd: now - 5000, cur: { n: 'Ep "5" #awkdrive {x}.mkv', ph: 'terjemah', a: 1, b: 2 }, last: [{ n: 'Ep 4', ok: 1 }] };
test('kabar subtitle bolak-balik, tidak dikira file atau pemindahan, muat di satu pesan', () => {
  const t = subText({ ...S, last: Array.from({ length: 9 }, () => ({ n: 'x'.repeat(900), ok: 1 })) });
  assert.ok(t.length < 4000);
  assert.equal(parseSub(t).last.length, 5);
  assert.equal(parseSub(subText(S)).cur.n, S.cur.n);
  assert.equal(parseJob(t), null); assert.equal(parseMeta(t), null); assert.equal(parseSub('halo'), null);
});
test('tampilan: jalan, server mati, jatah habis, selesai', () => {
  const v = subView(S, now);
  assert.equal(v.pct, 0.45); assert.equal(v.count, '4 dari 10 video'); assert.match(v.line, /^Menerjemahkan Ep/); assert.ok(v.live);
  assert.equal(subView({ ...S, upd: now - 13 * 6e4 }, now).live, false);
  assert.match(subView({ ...S, st: 'tunggu', why: 'Gemini: jatah habis' }, now).line, /Jatah harian/);
  assert.equal(subView({ ...S, st: 'selesai', i: 10 }, now).label, 'Selesai');
  assert.equal(subView(null), null);
});
const F = (id, n, meta = {}) => ({ id, n, p: 'root', s: 50, parts: [{ msgId: 1, size: 50 }], doc: {}, meta });
test('server mengabari tiap langkah, dan video yang 3x tidak cocok tidak dicoba lagi', async () => {
  const srt = '1\n00:00:01,000 --> 00:00:02,000\nHello my friend, how are you doing today?\n';
  const files = new Map([F('v', 'A.mkv'), F('s', 'A.en.srt'), F('w', 'B.mkv', { tf: 3 }), F('x', 'B.en.srt')].map((f) => [f.id, f]));
  assert.deepEqual(plan([...files.values()]).map((j) => j.f.n), ['A.mkv']);
  const b = new TextEncoder().encode(srt); for (const f of files.values()) { f.s = b.length; f.parts[0].size = b.length; }
  const mark = [];
  const drive = { files, peer: 'x', client: { getMessages: async () => [], async *iterDownload() { yield b; }, invoke: async () => ({ bytes: b }) }, setMeta: async (f, p) => { mark.push(p); }, uploadFile: async () => {} };
  const seen = [];
  await translateAll(drive, { budget: 5000, gap: 0, log: () => {}, work: '/tmp/awk-test-status', translate: async () => { throw new Error('Gemini: jawaban tidak cocok'); }, onStatus: (s) => seen.push(s) });
  assert.equal(seen[0].tot, 1); assert.equal(seen.at(-1).st, 'selesai'); assert.ok(seen.some((s) => s.cur?.n === 'A.mkv'));
  if (seen.at(-1).failed) assert.deepEqual(mark, [{ tf: 1 }]);
  assert.equal(seen.at(-1).i, 1);
  assert.equal(countSubs([F('v', 'A.mkv'), F('s', 'A.id.srt'), F('z', 'C.mp4')]).have, 1);
});
test('penyimpan: satu pesan yang sama terus diperbarui; galat Telegram tidak menghentikan apa pun', async () => {
  const sent = [], edits = [];
  const d = Object.assign(Object.create(Drive.prototype), { peer: 'x', log() {}, client: { getMessages: async () => [], sendMessage: async (_, o) => (sent.push(o.message), { id: 9 }), invoke: async (q) => { edits.push(q.id); if (edits.length === 1) throw Object.assign(new Error('x'), { errorMessage: 'FLOOD_WAIT_3', seconds: 3 }); } } });
  const n = d.subNote({ every: 5 });
  n.push(S); await new Promise((r) => setTimeout(r, 40)); n.push(S); await new Promise((r) => setTimeout(r, 40));
  await n.flush({ ...S, st: 'selesai' });
  assert.equal(sent.length, 1); assert.deepEqual(edits, [9, 9]);
});
test('tanda dari server tidak mengubah tanggal Diubah; ganti nama mengubahnya', async () => {
  const f = { n: 'a.mkv', meta: { n: 'a.mkv', e: 5 }, parts: [{ msgId: 1 }] };
  const d = Object.assign(Object.create(Drive.prototype), { peer: 'x', client: { invoke: async () => {} }, rt: () => ({}) });
  await d.setMeta(f, { sb: 1 }); assert.equal(f.meta.e, 5);
  await d.setMeta(f, { n: 'b.mkv' }); assert.ok(f.meta.e > 5);
});
test('subtitle hasil sudah ada tapi tidak dikenali: ditandai tanpa membaca videonya', async () => {
  const { targetName } = await import('../src/subtr.js').then((m) => (m.targetName ? m : import('../src/autosub.js')));
  const v = F('v', 'A.mkv'), t = { ...F('s', targetName('A.mkv', 'ass')), p: 'root' };
  const files = new Map([['v', v]]);
  const asli = [...files.values()];
  let baca = 0; const mark = [];
  // muncul di folder setelah daftar kerja dibuat (atau tidak dikenali): plan() tidak melihatnya
  let n = 0; files.values = function () { return (n++ < 3 ? asli : [...asli, t])[Symbol.iterator](); };
  const drive = { files, peer: 'x', client: { getMessages: async () => { baca++; return []; }, async *iterDownload() { baca++; }, invoke: async () => { baca++; } }, setMeta: async (f, p) => { mark.push(p); }, uploadFile: async () => {} };
  await translateAll(drive, { budget: 5000, gap: 0, log: () => {}, work: '/tmp/awk-test-status2', translate: async () => { throw new Error('tidak boleh dipanggil'); } });
  assert.deepEqual(mark, [{ sb: 2 }]); assert.equal(baca, 0);
});
