// Arsip (.zip, .rar, .7z, .tar.*, termasuk yang dipecah jadi beberapa bagian) dibongkar di disk server, lalu hanya
// isinya yang diunggah. Arsipnya sendiri tidak pernah masuk Drive, jadi tidak ada yang perlu dihapus belakangan.
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { walk } from './sources.js';

export const MAX_FILES = 1000; // lebih dari ini (kode program, dsb.) disimpan sebagai arsip saja
const GB = 1024 ** 3;
const SPARE = GB / 2;
const ONE = /\.(?:zip|rar|7z|tar|tgz|tbz2?|txz|tar\.(?:gz|bz2|xz))$/i;
const JUNK = /^(?:__macosx|\.ds_store|thumbs\.db|desktop\.ini|\._.*)$/i;

/** Arsip satu file yang isinya dikeluarkan (docx, apk, cbz, epub, dsb. tidak termasuk). */
export const isArchive = (n) => ONE.test(String(n || ''));

/**
 * Bagian dari arsip yang dipecah? -> { id, i } (id sama untuk semua bagian, i = urutan) atau null.
 * `names`: nama lain di kumpulan yang sama; dipakai untuk film.rar + film.r00 dan film.zip + film.z01.
 */
export function volume(name, names = []) {
  const n = String(name || '').toLowerCase();
  let m = /^(.*)\.part(\d+)\.rar$/.exec(n);
  if (m) return { id: `${m[1]}.part.rar`, i: Number(m[2]) };
  m = /^(.*\.(?:7z|zip|rar))\.(\d{3})$/.exec(n);
  if (m) return { id: m[1] + '.000', i: Number(m[2]) };
  m = /^(.*)\.([rz])(\d{2})$/.exec(n);
  if (m) return { id: `${m[1]}.${m[2]}00`, i: Number(m[3]) + 1 };
  m = /^(.*)\.(rar|zip)$/.exec(n);
  if (m && names.some((x) => { const v = /^(.*)\.([rz])\d{2}$/.exec(String(x || '').toLowerCase()); return v && v[1] === m[1] && v[2] === m[2][0]; })) return { id: `${m[1]}.${m[2][0]}00`, i: 0 };
  return null;
}

/** Nama folder dari nama arsip: "Film.part01.rar" -> "Film". */
export const archiveTitle = (n) => String(n || '').replace(/\.\d{3}$/, '').replace(ONE, '').replace(/\.part\d+$/i, '').replace(/\.[rz]\d{2}$/i, '').trim() || 'Arsip';

/** Tanda pendek arsip yang sudah selesai (disimpan di catatan pemindahan supaya tidak diunduh ulang). */
export const mark = (key) => crypto.createHash('sha256').update(String(key)).digest('base64url').slice(0, 7);

export class ArchiveError extends Error {
  constructor(msg, why) { super(msg); this.why = why; }
}

/** Jalankan alat arsip tanpa rahasia server di lingkungannya. Keluaran lengkap (maks 32 MB) dikembalikan. */
function tool(cmd, args, { signal, cwd } = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'], env: { PATH: process.env.PATH, HOME: '/tmp', LC_ALL: 'C.UTF-8' } });
    const buf = [];
    let n = 0;
    const add = (d) => { if (n < 32 * 1024 * 1024) { buf.push(d); n += d.length; } };
    p.stdout.on('data', add);
    p.stderr.on('data', add);
    const kill = () => p.kill('SIGKILL');
    signal?.addEventListener('abort', kill, { once: true });
    const off = () => signal?.removeEventListener('abort', kill);
    p.on('error', (e) => { off(); reject(e.code === 'ENOENT' ? new ArchiveError(`Alat pembuka arsip (${cmd}) belum terpasang di server`, 'alat') : e); });
    p.on('close', (code) => { off(); resolve({ code, out: Buffer.concat(buf).toString('utf8') }); });
  });
}

const LOCKED = /wrong password|incorrect password|password is incorrect|encrypted archive|enter password/i;
const kind = (abs) => (/\.(?:tar|tgz|tbz2?|txz|tar\.\w+)$/i.test(abs) ? 'tar' : /\.(?:rar|r\d{2})$/i.test(abs) ? 'rar' : '7z');

function check(r) {
  if (r.code === 0) return;
  if (LOCKED.test(r.out)) throw new ArchiveError('Arsip dikunci kata sandi', 'sandi');
  if (/cannot find volume|missing volume|unexpected end of (?:archive|data)/i.test(r.out)) throw new ArchiveError('Bagian arsip belum lengkap', 'kurang');
  throw new ArchiveError('Arsip rusak atau formatnya tidak didukung', 'rusak');
}

/** Isi arsip -> [{ name: 'sub/film.mkv', size }] tanpa mengeluarkannya. */
export async function list(abs, { signal } = {}) {
  const k = kind(abs);
  const out = [];
  let enc = false;
  if (k === 'tar') {
    const r = await tool('tar', ['--quoting-style=literal', '--numeric-owner', '-tvf', abs], { signal });
    check(r);
    for (const l of r.out.split('\n')) {
      const m = /^-\S+\s+\S+\s+(\d+)\s+\S+\s+\S+\s(.+)$/.exec(l);
      if (m) out.push({ name: m[2], size: Number(m[1]) });
    }
    return out;
  }
  const r = k === 'rar'
    ? await tool('unrar', ['lt', '-p-', '-c-', '-v', '--', abs], { signal })
    : await tool('7z', ['l', '-slt', '-p', '--', abs], { signal });
  if (k === 'rar') {
    check(r);
    const seen = new Set();
    for (const b of r.out.split(/\n\s*\n/)) {
      const g = (f) => new RegExp(`^\\s*${f}: (.*)$`, 'm').exec(b)?.[1];
      if (g('Type') !== 'File' || g('Name') == null) continue;
      if (/encrypted/.test(g('Flags') || '')) enc = true;
      if (seen.has(g('Name'))) continue; // file yang bersambung ke bagian berikutnya tercatat di tiap bagian
      seen.add(g('Name'));
      out.push({ name: g('Name'), size: Number(g('Size')) || 0 });
    }
  } else {
    check(r);
    for (const b of (r.out.split(/^-{10}$/m)[1] || '').split(/\n\s*\n/)) {
      const g = (f) => new RegExp(`^${f} = (.*)$`, 'm').exec(b)?.[1];
      if (g('Path') == null || g('Folder') === '+' || /^D/.test(g('Attributes') || '')) continue;
      if (g('Encrypted') === '+') enc = true;
      out.push({ name: g('Path'), size: Number(g('Size')) || 0 });
    }
  }
  if (enc) throw new ArchiveError('Arsip dikunci kata sandi', 'sandi');
  return out;
}

/** Keluarkan semua isi (atau satu file `only`) ke folder `dir`. */
async function extract(abs, dir, { signal, only = null } = {}) {
  await fs.mkdir(dir, { recursive: true });
  const one = only == null ? [] : [only];
  const k = kind(abs);
  check(await (k === 'tar' ? tool('tar', ['--no-same-owner', '--no-same-permissions', '--no-wildcards', '-C', dir, '-xf', abs, '--', ...one], { signal })
    : k === 'rar' ? tool('unrar', ['x', '-p-', '-o+', '-y', '-idq', '--', abs, ...one, dir + '/'], { signal })
      : tool('7z', ['x', '-p', '-y', '-aoa', '-bd', '-bb0', '-spd', `-o${dir}`, '--', abs, ...one], { signal })));
}

const useful = (f) => !JUNK.test(f.name) && !f.rel.some((x) => JUNK.test(x));

/** Arsip di dalam arsip ikut dikeluarkan (satu tingkat); yang gagal dibuka tetap diunggah apa adanya. */
async function inner(files, dir, o) {
  const out = [];
  const names = files.map((f) => f.name);
  const vols = new Map();
  for (const f of files) {
    const v = volume(f.name, names);
    if (v) { const id = `${f.rel.join('/')}/${v.id}`; if (!vols.has(id)) vols.set(id, []); vols.get(id).push({ ...f, i: v.i }); continue; }
    if (isArchive(f.name)) vols.set(`${f.rel.join('/')}/${f.name}`, [{ ...f, i: 0 }]); else out.push(f);
  }
  let n = 0;
  for (const g of vols.values()) {
    g.sort((a, b) => a.i - b.i);
    const d = path.join(dir, `.awk-dalam-${n++}`);
    try {
      const l = await list(g[0].abs, o);
      const need = l.reduce((a, x) => a + x.size, 0);
      if (!l.length || l.length > MAX_FILES || need + SPARE > await o.free()) throw new ArchiveError('tidak muat', 'ruang');
      await extract(g[0].abs, d, o);
      const got = (await walk(d)).filter(useful);
      if (!got.length) throw new ArchiveError('kosong', 'rusak');
      const loose = got.filter((x) => !x.rel.length).length > 1;
      out.push(...got.map((x) => ({ ...x, rel: [...g[0].rel, ...(loose ? [archiveTitle(g[0].name)] : []), ...x.rel] })));
      for (const x of g) await fs.rm(x.abs, { force: true });
    } catch (e) {
      if (o.signal?.aborted) throw e;
      await fs.rm(d, { recursive: true, force: true });
      out.push(...g);
    }
  }
  return out;
}

/**
 * Bongkar arsip `abs` ke folder `dir`, bertahap: tiap hasil berupa [{ abs, rel, name }] yang boleh dihapus setelah dipakai.
 * Ruang disk cukup: semua sekaligus, arsipnya langsung dihapus. Kurang: satu file, dipakai, dihapus, baru file berikutnya.
 */
export async function* unpack(abs, dir, { signal, free, volumes = [abs] } = {}) {
  const l = (await list(abs, { signal })).filter((x) => { const s = x.name.split(/[\\/]/); return useful({ name: s.pop(), rel: s }); });
  if (!l.length) throw new ArchiveError('Arsip kosong', 'rusak');
  if (l.length > MAX_FILES) throw new ArchiveError(`Arsip berisi ${l.length} file (terlalu banyak untuk dikeluarkan)`, 'banyak');
  const total = l.reduce((a, x) => a + x.size, 0);
  const info = { n: l.length, size: total, top: l.map((x) => ({ s: x.name.split(/[\\/]/), size: x.size })).filter((x) => x.s.length === 1).map((x) => ({ name: x.s[0], size: x.size })) };
  if (total + SPARE <= await free()) {
    await extract(abs, dir, { signal });
    const got = (await walk(dir)).filter(useful);
    // Arsip baru dihapus dari disk kalau semua isinya memang sudah keluar
    if (got.length < new Set(l.map((x) => x.name)).size) throw new ArchiveError('Sebagian isi arsip tidak bisa dikeluarkan', 'rusak');
    for (const v of volumes) await fs.rm(v, { force: true });
    const files = await inner(got, dir, { signal, free });
    yield { info: { ...info, n: files.length }, files };
    return;
  }
  if (Math.max(...l.map((x) => x.size)) + SPARE > await free()) throw new ArchiveError('Isi arsip lebih besar dari ruang disk server', 'ruang');
  for (const x of l) {
    await fs.rm(dir, { recursive: true, force: true });
    await extract(abs, dir, { signal, only: x.name });
    const files = (await walk(dir)).filter(useful);
    if (!files.length) throw new ArchiveError('Sebagian isi arsip tidak bisa dikeluarkan', 'rusak');
    yield { info, files };
  }
}
