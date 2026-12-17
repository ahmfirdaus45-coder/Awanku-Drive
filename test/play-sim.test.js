// Simulasi jalur streaming: video asli (MKV dengan subtitel ASS, dan MP4 dengan indeks di akhir file)
// dipecah jadi beberapa "pesan Telegram", lalu disajikan per rentang byte (maks 1 MB, seperti
// service worker / pemutar bawaan) dan dibuka FFmpeg lewat HTTP, termasuk loncat ke tengah.
// Dilewati kalau FFmpeg tidak terpasang.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, execFileSync, spawnSync } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import http from 'node:http';
import { readSpan } from '../src/worker/span.js';

const has = (b) => spawnSync(b, ['-version']).status === 0;
const skip = !(has('ffmpeg') && has('ffprobe')) && 'FFmpeg tidak terpasang';
const CH = 64 * 1024;

function serve(buf, partSize) {
  const parts = [];
  for (let o = 0; o < buf.length; o += partSize) parts.push({ size: Math.min(partSize, buf.length - o), o });
  const getChunk = async (pi, off) => {
    assert.equal(off % CH, 0);
    const p = parts[pi];
    return new Uint8Array(buf.subarray(p.o + off, p.o + Math.min(p.size, off + CH)));
  };
  const stat = { bytes: 0, starts: [] };
  const srv = http.createServer(async (req, res) => {
    const size = buf.length;
    let s = 0;
    let e = size - 1;
    const m = /bytes=(\d*)-(\d*)/.exec(req.headers.range || '');
    if (m) { s = Number(m[1] || 0); if (m[2] !== '') e = Number(m[2]); }
    stat.starts.push(s);
    if (s >= size) { res.writeHead(416, { 'Content-Range': `bytes */${size}` }); return res.end(); }
    e = Math.min(e, size - 1);
    // dikirim per jendela 1 MB, sama seperti pemutar bawaan meminta data ke worker
    res.writeHead(206, { 'Content-Range': `bytes ${s}-${e}/${size}`, 'Content-Length': e - s + 1, 'Accept-Ranges': 'bytes' });
    res.on('error', () => {});
    for (let w = s; w <= e && !res.destroyed; w += 1024 * 1024) {
      const u = await readSpan(parts, w, Math.min(e, w + 1024 * 1024 - 1), getChunk, { prefetch: 2, chunk: CH });
      assert.equal(Buffer.compare(Buffer.from(u), buf.subarray(w, w + u.length)), 0, `isi salah di ${w}`);
      stat.bytes += u.length;
      if (!res.write(Buffer.from(u))) await new Promise((r) => { res.once('drain', r); res.once('close', r); });
    }
    res.end();
  });
  return new Promise((r) => srv.listen(0, '127.0.0.1', () => r({ srv, stat, parts, url: `http://127.0.0.1:${srv.address().port}/v` })));
}

const runSync = (bin, args) => execFileSync(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] }).toString();
// asinkron: server HTTP di proses yang sama harus tetap bisa menjawab
const run = async (bin, args) => (await promisify(execFile)(bin, args, { maxBuffer: 64 * 1024 * 1024, timeout: 120000 })).stdout.toString();

test('MKV (H.264 + AAC + subtitel ASS) dan MP4 bisa dibuka & di-seek lewat rentang byte', { skip }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'awk-sim-'));
  try {
    writeFileSync(join(dir, 's.ass'), `[Script Info]\nScriptType: v4.00+\n\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\nStyle: Default,Arial,40,&H00FFFFFF,&H000000FF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,2,0,2,10,10,10,1\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:01.00,0:00:05.00,Default,,0,0,0,,Halo dari subtitel\nDialogue: 0,0:00:20.00,0:00:25.00,Default,,0,0,0,,Bagian tengah\n`);
    const src = ['-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=24', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000'];
    runSync('ffmpeg', ['-y', '-v', 'error', ...src, '-i', join(dir, 's.ass'), '-map', '0', '-map', '1', '-map', '2',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '48', '-c:a', 'aac', '-c:s', 'ass', '-t', '40', join(dir, 'a.mkv')]);
    runSync('ffmpeg', ['-y', '-v', 'error', ...src, '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '48', '-c:a', 'aac', '-t', '40', join(dir, 'a.mp4')]);

    for (const [file, subs] of [['a.mkv', 1], ['a.mp4', 0]]) {
      const buf = readFileSync(join(dir, file));
      const partSize = Math.ceil(buf.length / 3 / CH) * CH + 4096; // 3 "pesan", batas tidak rata potongan
      const { srv, stat, parts, url } = await serve(buf, partSize);
      try {
        assert.ok(parts.length >= 3);
        const info = JSON.parse(await run('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', url]));
        const types = info.streams.map((s) => s.codec_type);
        assert.ok(types.includes('video') && types.includes('audio'), `${file}: ${types}`);
        assert.equal(types.filter((t) => t === 'subtitle').length, subs, file);
        assert.ok(Math.abs(Number(info.format.duration) - 40) < 1, `${file} durasi ${info.format.duration}`);

        // loncat ke detik 30 dan dekode beberapa frame + audio
        stat.starts = [];
        await run('ffmpeg', ['-v', 'error', '-ss', '30', '-i', url, '-t', '2', '-f', 'null', '-']);
        // pemutar langsung meminta rentang di sekitar detik 30 (bukan membaca dari awal sampai situ)
        const mid = stat.starts.filter((x) => x > buf.length * 0.6 && x < buf.length * 0.9);
        assert.ok(mid.length > 0, `${file}: tidak ada lompatan, rentang yang diminta ${stat.starts}`);

        // putar utuh dari awal: hasil dekode sama dengan membaca file aslinya
        const viaRange = await run('ffmpeg', ['-v', 'error', '-i', url, '-map', '0:v', '-f', 'framemd5', '-']);
        const direct = runSync('ffmpeg', ['-v', 'error', '-i', join(dir, file), '-map', '0:v', '-f', 'framemd5', '-']);
        assert.equal(viaRange, direct, `${file}: frame berbeda`);
      } finally {
        srv.close();
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
