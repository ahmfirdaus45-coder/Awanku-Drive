import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { segmenter, textMask, similar, mergeLines, hardsubName, isHardsubName, linePng, readHardsub } from '../server/hardsub.js';
import { plan, planHardsub, translateAll } from '../server/subs.js';
import { findSubs } from '../src/subs.js';

// Gambar abu-abu tiruan: latar abu-abu bergerak, "huruf" putih bergaris tepi hitam di posisi menurut pola teks
const W = 200, H = 40;
function frame(pattern, t) {
  const g = new Uint8Array(W * H);
  for (let i = 0; i < g.length; i++) g[i] = 110 + ((i * 7 + t * 13) % 40);
  if (pattern) {
    for (let k = 0; k < pattern.length; k++) {
      if (pattern[k] === ' ') continue;
      const c = pattern.charCodeAt(k), x0 = 20 + k * 8 + (c % 3), y0 = 20 + (c % 5) * 2; // tiap huruf beda letak
      for (let y = y0 - 2; y < y0 + 10; y++) for (let x = x0 - 2; x < x0 + 6; x++) g[y * W + x] = 10; // garis tepi
      for (let y = y0; y < y0 + 8; y++) for (let x = x0; x < x0 + 4; x++) g[y * W + x] = 240; // huruf
    }
  }
  return g;
}

test('hardsub: nama file hasil dan pengenalnya', () => {
  assert.equal(hardsubName('Ep 01.mkv'), 'Ep 01.hardsub.srt');
  assert.ok(isHardsubName('Ep 01.hardsub.srt'));
  assert.ok(!isHardsubName('Ep 01.id.srt'));
});

test('hardsub: tulisan bergaris tepi dikenali, latar polos tidak', () => {
  assert.equal(textMask(frame('', 0), W, H).n, 0);
  const m = textMask(frame('abc def', 0), W, H);
  assert.ok(m.n > 100);
  assert.ok(m.y0 >= 18 && m.y1 <= 36, `baris ${m.y0}-${m.y1}`);
  assert.ok(similar(m, textMask(frame('abc def', 5), W, H), W) > 0.9, 'teks sama di latar berbeda tetap sama');
  assert.ok(similar(m, textMask(frame('xyz uvw', 5), W, H), W) < 0.8, 'teks lain dianggap beda');
});

test('hardsub: urutan gambar dipisah jadi baris dengan waktunya', () => {
  const lines = [];
  const seg = segmenter(W, H, (l) => lines.push(l), { fps: 3 });
  const plan = ['', '', 'halo kamu', 'halo kamu', 'halo kamu', 'apa kabar', 'apa kabar', '', 'kilas', '', 'dah', 'dah'];
  plan.forEach((p, i) => seg.push(i, frame(p, i)));
  seg.end();
  assert.deepEqual(lines.map((l) => [Math.round(l.a), Math.round(l.b)]), [[667, 1667], [1667, 2333], [3333, 4000]]);
  const png = linePng(lines[0], W, H);
  assert.equal(png.subarray(1, 4).toString(), 'PNG');
});

test('hardsub: baris berurutan yang sama digabung, yang kosong dibuang', () => {
  assert.deepEqual(mergeLines([{ a: 0, b: 1000, t: 'Halo' }, { a: 1000, b: 2000, t: ' Halo ' }, { a: 2000, b: 3000, t: '' }, { a: 3000, b: 4000, t: 'Dah' }]),
    [{ a: 0, b: 2000, t: 'Halo' }, { a: 3000, b: 4000, t: 'Dah' }]);
});

test('hardsub: sisa .hardsub.srt diabaikan, video pengganti tetap dicarikan subtitel', () => {
  const v = { id: 'v', n: 'Ep 01.mkv', k: 'file' };
  const L = findSubs(v, [v, { id: 'h', n: 'Ep 01.hardsub.srt', k: 'file', s: 10 }, { id: 'e', n: 'Ep 01.en.srt', k: 'file', s: 10 }]);
  assert.deepEqual(L.map((x) => x.item.id), ['e']);
  assert.equal(plan([{ id: 'v', n: 'Ep 01.mkv', p: 'A', s: 9 }, { id: 'h', n: 'Ep 01.hardsub.srt', p: 'A', s: 9 }]).length, 1);
});

test('hardsub: rencana hanya video tanpa subtitel teks/gambar di wilayahnya', () => {
  const f = (id, n, meta, p = 'A') => ({ id, n, p, s: 100, meta });
  const files = [
    f('1', 'a.mkv', { sb: 1, si: 1 }),
    f('2', 'b.mkv', { sb: 1 }), // subtitel gambar belum dicek
    f('3', 'c.mp4', { sb: 1 }),
    f('4', 'd.mkv', { sb: 1, si: 1, hs: 1 }), // sudah dicoba, tidak ada tulisan
    f('5', 'e.mkv', { sb: 2 }),
    f('6', 'g.mkv', { sb: 1, si: 1 }), { id: '7', n: 'g.hardsub.srt', p: 'A', s: 10 },
    f('8', 'h.mkv', { sb: 1, si: 1 }, 'B'),
  ];
  assert.deepEqual(planHardsub(files, (x) => x.p === 'A').map((x) => x.id), ['1', '3', '6']); // 6: sisa file lama, ditangani lewat exists()
});

const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0 && spawnSync('ffmpeg', ['-hide_banner', '-filters']).stdout?.toString().includes('drawtext');

test('hardsub: video dengan tulisan menempel dibaca jadi SRT (ffmpeg)', { skip: !hasFfmpeg && 'ffmpeg/drawtext tidak ada' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hs-'));
  const file = path.join(dir, 'v.mp4');
  const dt = (t, a, b) => `drawtext=text='${t}':fontsize=40:fontcolor=white:borderw=3:bordercolor=black:x=(w-tw)/2:y=h-80:enable='between(t,${a},${b})'`;
  const r = spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=854x480:rate=24', '-t', '12',
    '-vf', [dt('Satu dua tiga', 1, 3), dt('Empat lima enam tujuh', 3, 5), dt('Ayo pulang', 6, 8), dt('Iya bentar', 8, 10), dt('Dadah semua', 10, 11.9)].join(','),
    '-c:v', 'libx264', '-preset', 'ultrafast', file]);
  if (r.status !== 0) return; // font tidak ada di mesin ini
  const buf = fs.readFileSync(file);
  const read = async (off, len) => new Uint8Array(buf.subarray(off, off + len));
  let calls = 0;
  const ocr = async (pngs) => { calls++; return { t: pngs.map((_, i) => `baris ${i + 1}`) }; };
  const out = await readHardsub(read, buf.length, { ocr, work: dir });
  assert.equal(out.found, 5);
  assert.equal(out.lines, 5);
  assert.equal(calls, 1);
  assert.match(out.text, /^1\n00:00:01,000 --> 00:00:03,0\d\d\nbaris 1\n/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('hardsub: translateAll mencoba video hardsub; video yang tidak bisa dibaca dicatat gagal, run tidak berhenti', async () => {
  const files = new Map([['v1', { id: 'v1', n: 'Ep 01.mkv', p: 'F', s: 100, meta: { sb: 1, si: 1 } }]]);
  const ups = [];
  const drive = {
    files,
    setMeta: async (f, m) => { f.meta = { ...f.meta, ...m }; },
    uploadFile: async (file, o) => { ups.push(o.name); },
  };
  const translate = async () => ({ t: [] });
  translate.ocr = async (p) => ({ t: p.map(() => 'x') });
  const r = await translateAll(drive, { budget: 60 * 60 * 1000, translate, log: () => {}, gap: 0, work: fs.mkdtempSync(path.join(os.tmpdir(), 'hs-')), hardsub: () => true });
  assert.equal(r.hs.done + r.hs.none + r.hs.failed, 1);
  assert.equal(r.stopped, '');
  assert.equal(ups.length, 0);
  // Tanpa wilayah hardsub: tidak disentuh
  files.get('v1').meta = { sb: 1, si: 1 };
  const r2 = await translateAll(drive, { budget: 60 * 60 * 1000, translate, log: () => {}, gap: 0, work: fs.mkdtempSync(path.join(os.tmpdir(), 'hs-')) });
  assert.equal(r2.hs.done + r2.hs.none + r2.hs.failed + r2.hs.left, 0);
});

test('hardsub: telegramDownload membagi potongan ke beberapa jalur dan menyusun file utuh', async () => {
  const { telegramDownload } = await import('../server/subs.js');
  const data = Buffer.from(Array.from({ length: 5 * 1024 * 1024 + 123 }, (_, i) => (i * 31) % 251));
  const sizes = [3 * 1024 * 1024, data.length - 3 * 1024 * 1024];
  const used = new Set();
  const mk = (name) => ({
    getMessages: async (_p, { ids }) => [{ media: { document: { id: ids[0], accessHash: 1, fileReference: Buffer.alloc(0), size: sizes[ids[0] - 1], dcId: 2 } } }],
    async *iterDownload({ file, offset, requestSize, limit }) {
      used.add(name);
      const part = Number(file.id) - 1;
      const start = part === 0 ? 0 : sizes[0];
      let pos = Number(offset);
      for (let k = 0; k < limit && pos < sizes[part]; k++) {
        const n = Math.min(requestSize, sizes[part] - pos);
        yield data.subarray(start + pos, start + pos + n);
        pos += n;
      }
    },
  });
  const f = { foreign: true, s: data.length, parts: [{ msgId: 1, size: sizes[0] }, { msgId: 2, size: sizes[1] }] };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hs-'));
  const out = path.join(dir, 'v');
  let last = 0;
  await telegramDownload({}, f, out, { lanes: [{ client: mk('a'), peer: 1, acct: 'x' }, { client: mk('b'), peer: 2, acct: 'y' }], piece: 1024 * 1024, onBytes: (b) => { last = b; } });
  assert.ok(fs.readFileSync(out).equals(data));
  assert.equal(last, data.length);
  assert.deepEqual([...used].sort(), ['a', 'b']);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('hardsub: OCR Gemini mendahulukan Flash Lite', async () => {
  const { makeGemini } = await import('../api/_gemini.js');
  const called = [];
  const fetchFn = async (url) => {
    if (url.includes('/models?')) return { ok: true, json: async () => ({ models: ['gemini-3.6-flash', 'gemini-3.6-flash-lite', 'gemini-3.5-flash-lite'].map((n) => ({ name: `models/${n}`, supportedGenerationMethods: ['generateContent'] })) }) };
    called.push(url.match(/models\/([^:]+):/)[1]);
    return { ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text: '{"t":["a","b"]}' }] } }] }) };
  };
  const g = makeGemini({ key: 'k', fetchFn });
  const r = await g.ocr([new Uint8Array(1), new Uint8Array(1)]);
  assert.deepEqual(r.t, ['a', 'b']);
  assert.equal(called[0], 'gemini-3.6-flash-lite');
});
