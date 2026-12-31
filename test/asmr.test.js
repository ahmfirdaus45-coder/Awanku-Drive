import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { planAsmr, asmrAll, lrcToSrt, trackKey } from '../server/asmr.js';
import { categoryOf } from '../server/claude.js';

const EN = '[00:01.00]Hello my friend, how are you doing today?\n[00:05.50]I know that you have the book.\n[00:09.00]\n[00:12.00]We will be there for you.\n';
const folders = new Map([['a', 'AniDrive', 'root'], ['k', 'ASMR', 'a'], ['w1', '【ASMR】Karya satu', 'k'], ['mp3', '01 mp3', 'w1'], ['wav', '02 wav', 'w1'], ['lrc', '05 LRC', 'w1'], ['se', '03 SEcut', 'w1'], ['sem', 'mp3', 'se'],
  ['w2', 'Karya dua', 'k'], ['d1', 'Disc 1', 'w2'], ['d2', 'Disc 2', 'w2'], ['m', 'Music', 'a']].map(([id, n, p]) => [id, { id, n, p }]));
const mk = (list) => {
  const files = new Map(list.map(([id, n, p, s = 1000, meta = {}, text = '']) => { const b = new TextEncoder().encode(text); return [id, { id, n, p, s: text ? b.length : s, text: b, parts: [{ msgId: 1, size: text ? b.length : s }], doc: { id }, meta }]; }));
  const up = [];
  const drive = { files, folders, peer: 'x', client: { getMessages: async () => [], async *iterDownload({ file }) { yield files.get(String(file.id)).text; } },
    setMeta: async (f, p) => { f.meta = { ...f.meta, ...p }; },
    uploadFile: async (file, o) => { up.push([o.name, o.parent, await readFile(file, 'utf8')]); files.set('u' + up.length, { id: 'u' + up.length, n: o.name, p: o.parent, s: 9, parts: [], meta: {} }); } };
  return { drive, files, up, inCat: categoryOf(drive, /asmr/i, null) };
};
const offline = async ({ lines }) => ({ t: lines.map((x) => 'ID ' + x) });
const opt = { budget: 3600e3, offline, log: () => {}, work: '/tmp/awk-test-asmr', fetchTo: async () => {} };

test('versi mp3/wav/tanpa efek dari trek yang sama dikerjakan sekali; Disc 1 dan 2 terpisah; di luar ASMR dilewati', () => {
  const { files, inCat } = mk([['1', '01_Awal.mp3', 'mp3', 100], ['2', '01 Awal.wav', 'wav', 900], ['3', '01_Awal.mp3', 'sem', 90], ['t', '01_Awal.mp3.vtt', 'lrc', 5],
    ['4', '01.mp3', 'd1', 50], ['5', '01.mp3', 'd2', 60], ['6', 'Lagu.mp3', 'm', 10]]);
  const p = planAsmr([...files.values()], folders, inCat);
  assert.deepEqual(p.map((x) => [x.f.id, x.texts.length]), [['3', 1], ['4', 0], ['5', 0]]);
});
test('yang sudah punya teks Indonesia tidak dibuat ulang; di Disc lain tetap dibuat', () => {
  const { files, inCat } = mk([['1', '01.mp3', 'mp3'], ['i', '01.id.srt', 'lrc'], ['4', '01.mp3', 'd1', 50], ['5', '01.mp3', 'd2', 60], ['j', '01.id.srt', 'd1']]);
  assert.deepEqual(planAsmr([...files.values()], folders, inCat).map((x) => x.f.id), ['5']);
  assert.equal(trackKey('01_Awal.id.srt'), trackKey('01 awal.mp3'));
});
test('teks Inggris diterjemahkan, tanpa teks didengarkan, lalu tidak diulang', async () => {
  const { drive, files, up, inCat } = mk([['1', '01.mp3', 'mp3'], ['t', '01.lrc', 'lrc', 0, {}, EN], ['2', '02.mp3', 'mp3'], ['3', '03.mp3', 'mp3']]);
  let n = 0;
  const ear = async () => (++n === 1 ? { lang: 'ja', dur: 60, seg: [{ a: 0, b: 900, t: 'Good evening.' }, { a: 1000, b: 2000, t: 'Come closer.' }] } : { lang: 'ja', dur: 60, seg: [] });
  const r = await asmrAll(drive, { ...opt, inCat, ear });
  assert.deepEqual([r.teks, r.suara, r.kosong, r.gagal, r.sisa], [1, 1, 1, 0, 0]);
  assert.deepEqual(up.map((x) => x.slice(0, 2)), [['01.id.srt', 'mp3'], ['02.id.srt', 'mp3']]);
  assert.match(up[0][2], /00:00:05,500 --> 00:00:09,000\r\nID I know/);
  assert.match(up[1][2], /ID Come closer/);
  assert.equal(files.get('3').meta.ax, 1);
  assert.equal((await asmrAll(drive, { ...opt, inCat, ear })).tot, 0);
});
test('gagal dua kali tidak dicoba lagi; alat gagal dipasang bukan salah treknya', async () => {
  const { drive, files, inCat } = mk([['2', '02.mp3', 'mp3']]);
  await asmrAll(drive, { ...opt, inCat, ear: async () => { throw Object.assign(new Error('pip'), { setup: true }); } });
  assert.equal(files.get('2').meta.af, undefined);
  for (let i = 0; i < 2; i++) await asmrAll(drive, { ...opt, inCat, ear: async () => { throw new Error('rusak'); } });
  assert.equal(planAsmr([...files.values()], folders, inCat).length, 0);
});
test('LRC jadi SRT: offset, tanda ganda, tanpa waktu', () => {
  assert.match(lrcToSrt('[offset:1000]\n[00:02.00][00:20.00]Hai'), /00:00:01,000 --> 00:00:13,000\nHai[\s\S]*00:00:19,000/);
  assert.equal(lrcToSrt('cuma teks'), '');
});

test('teks lama buatan server dibuat ulang sekali dan masuk Sampah; teks milik sendiri dibiarkan', async () => {
  const cr = Date.parse('2026-12-31T21:00:00+07:00'), lama = { cr }, buat = '\uFEFF1\r\n00:00:01,000 --> 00:00:02,000\r\nHalo\r\n';
  const { drive, files, up, inCat } = mk([['1', '01.mp3', 'mp3'], ['t', '01.lrc', 'lrc', 0, {}, EN], ['i', '01.id.srt', 'mp3', 0, lama, buat],
    ['2', '02.mp3', 'mp3'], ['t2', '02.lrc', 'lrc', 0, {}, EN], ['j', '02.id.srt', 'mp3', 0, lama, '1\n00:00:01,000 --> 00:00:02,000\nPunyaku\n'],
    ['3', '03.mp3', 'mp3'], ['k', '03.id.srt', 'mp3', 0, { cr: cr - 9e8 }, buat]]);
  for (const id of ['i', 'j', 'k']) files.get(id).m = 'text/plain';
  const o = { ...opt, inCat, ear: async () => { throw new Error('jangan'); } };
  const r = await asmrAll(drive, o);
  assert.deepEqual([r.teks, r.gagal, r.sisa, up.length], [1, 0, 0, 1]);
  assert.ok(files.get('i').t && files.get('i').meta.t);
  assert.ok(!files.get('j').t && !files.get('k').t);
  assert.equal((await asmrAll(drive, o)).tot, 0, 'tidak berulang');
});
