// Sumber pemindahan: baca isi link (file atau folder) lalu unduh tiap file ke disk runner.
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { classify, nameFromUrl } from './links.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const GAPI = 'https://www.googleapis.com/drive/v3';
const GFOLDER = 'application/vnd.google-apps.folder';

/** Error yang menandakan batas unduhan sumber (coba lagi nanti, bukan gagal permanen). */
export class QuotaError extends Error {
  constructor(msg) { super(msg); this.quota = true; }
}

/** Jalankan perintah; hasil { code, out } (stdout+stderr, dipangkas). Dibunuh saat signal batal. */
export function run(cmd, args, { signal, cwd, quiet = false } = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    const add = (d) => {
      const s = d.toString();
      out = (out + s).slice(-20000);
      if (!quiet) process.stdout.write(s);
    };
    p.stdout.on('data', add);
    p.stderr.on('data', add);
    const kill = () => p.kill('SIGTERM');
    signal?.addEventListener('abort', kill, { once: true });
    p.on('error', (e) => { signal?.removeEventListener('abort', kill); reject(e); });
    p.on('close', (code) => { signal?.removeEventListener('abort', kill); resolve({ code, out }); });
  });
}

/** Semua file di bawah `dir` (rekursif) -> [{ abs, rel: ['sub', ...], name }]. */
export async function walk(dir, rel = []) {
  const out = [];
  let list = [];
  try { list = await fs.readdir(dir, { withFileTypes: true }); } catch { return out; }
  list.sort((a, b) => a.name.localeCompare(b.name));
  for (const d of list) {
    if (d.name.endsWith('.aria2') || d.name.startsWith('.megatmp')) continue;
    const abs = path.join(dir, d.name);
    if (d.isDirectory()) out.push(...(await walk(abs, [...rel, d.name])));
    else if (d.isFile()) out.push({ abs, rel, name: d.name });
  }
  return out;
}

async function dirSize(dir) {
  let n = 0;
  for (const f of await walk(dir)) { try { n += (await fs.stat(f.abs)).size; } catch {} }
  return n;
}

/** Pantau ukuran folder unduhan untuk progres selama perintah berjalan. */
function watchSize(dir, onProg) {
  if (!onProg) return () => {};
  let stop = false;
  (async () => {
    while (!stop) {
      await sleep(3000);
      if (!stop) onProg(await dirSize(dir).catch(() => 0));
    }
  })();
  return () => { stop = true; };
}

const QUOTA_RE = /downloadQuotaExceeded|quota.?exceeded|Too many users have viewed|rate.?limit|userRateLimitExceeded|EOVERQUOTA|bandwidth limit|over ?quota|HTTP\/[\d.]+ 429|status=429/i;

/** Unduh link langsung dengan aria2 (banyak koneksi). */
export async function aria2(url, dir, { name, signal, onProg, conns = 16 } = {}) {
  await fs.mkdir(dir, { recursive: true });
  const args = [
    '--dir', dir, '-x', String(conns), '-s', String(conns), '-k', '8M', '--file-allocation=none',
    '--max-tries=8', '--retry-wait=15', '--timeout=60', '--connect-timeout=30',
    '--console-log-level=warn', '--summary-interval=0', '--download-result=hide',
    '--allow-overwrite=true', '--auto-file-renaming=false', '--content-disposition-default-utf8=true',
    '--user-agent=Mozilla/5.0 (X11; Linux x86_64) AwankuDrive',
  ];
  if (name) args.push('--out', name);
  args.push(url);
  const stop = watchSize(dir, onProg);
  try {
    const r = await run('aria2c', args, { signal, quiet: true });
    if (signal?.aborted) throw new Error('CANCELLED');
    if (r.code !== 0) {
      if (QUOTA_RE.test(r.out)) throw new QuotaError('Batas unduhan sumber tercapai');
      const http = /status=(\d{3})/.exec(r.out)?.[1];
      throw new Error(http ? `Server sumber menolak (HTTP ${http})` : `Unduhan gagal: ${lastLine(r.out)}`);
    }
  } finally {
    stop();
  }
}

/** Unduh file Google Drive tanpa kunci API (gdown menangani halaman konfirmasi file besar). */
export async function gdown(id, dir, { signal, onProg } = {}) {
  await fs.mkdir(dir, { recursive: true });
  const stop = watchSize(dir, onProg);
  try {
    const r = await run('python3', ['-m', 'gdown', '--continue', '-O', dir + '/', `https://drive.google.com/uc?id=${id}`], { signal, quiet: true });
    if (signal?.aborted) throw new Error('CANCELLED');
    if (r.code !== 0) {
      if (QUOTA_RE.test(r.out)) throw new QuotaError('Google membatasi unduhan file ini untuk sementara');
      if (/permission|cannot retrieve the public link|access denied/i.test(r.out)) throw new Error('File Google Drive tidak dibagikan publik ("siapa saja yang punya link")');
      throw new Error(`Unduhan Google Drive gagal: ${lastLine(r.out)}`);
    }
  } finally {
    stop();
  }
}

/** Unduh link Mega (file atau folder) dengan megadl. */
export async function megadl(url, dir, { signal, onProg } = {}) {
  await fs.mkdir(dir, { recursive: true });
  const stop = watchSize(dir, onProg);
  try {
    const r = await run('megadl', ['--no-progress', '--path', dir, url], { signal, quiet: true });
    if (signal?.aborted) throw new Error('CANCELLED');
    if (r.code !== 0) {
      if (QUOTA_RE.test(r.out)) throw new QuotaError('Batas transfer Mega tercapai');
      throw new Error(`Unduhan Mega gagal: ${lastLine(r.out)}`);
    }
  } finally {
    stop();
  }
}

const lastLine = (s) => String(s || '').trim().split('\n').filter(Boolean).pop()?.slice(0, 200) || 'tidak diketahui';

// ---------- Google Drive API (pakai kunci API untuk file/folder publik) ----------
async function gget(url, { signal } = {}) {
  for (let a = 0; ; a++) {
    const r = await fetch(url, { signal });
    if (r.ok) return r.json();
    const j = await r.json().catch(() => ({}));
    const reason = j?.error?.errors?.[0]?.reason || j?.error?.status || '';
    if ((r.status === 403 || r.status === 429) && /rate|quota/i.test(reason) && a < 6) { await sleep(5000 * (a + 1)); continue; }
    if (r.status >= 500 && a < 4) { await sleep(3000 * (a + 1)); continue; }
    if (r.status === 404) throw new Error('Tidak ditemukan atau tidak dibagikan publik');
    if (/keyInvalid|API_KEY_INVALID/i.test(JSON.stringify(j))) throw new Error('Kunci Google API tidak valid');
    if (/accessNotConfigured|SERVICE_DISABLED/i.test(JSON.stringify(j))) throw new Error('Google Drive API belum diaktifkan untuk kunci ini');
    throw new Error(`Google Drive API ${r.status} ${reason}`.trim());
  }
}

export async function gMeta(id, key, opts) {
  return gget(`${GAPI}/files/${id}?supportsAllDrives=true&fields=id,name,mimeType,size&key=${encodeURIComponent(key)}`, opts);
}

/** Daftar isi folder Google Drive secara rekursif. */
export async function gList(folderId, key, { signal, rel = [], depth = 0 } = {}) {
  const out = [];
  let token = '';
  do {
    const q = encodeURIComponent(`'${folderId}' in parents and trashed = false`);
    const j = await gget(`${GAPI}/files?q=${q}&pageSize=1000&supportsAllDrives=true&includeItemsFromAllDrives=true&fields=nextPageToken,files(id,name,mimeType,size,shortcutDetails)&key=${encodeURIComponent(key)}${token ? `&pageToken=${token}` : ''}`, { signal });
    for (const f of j.files || []) {
      let { id, mimeType } = f;
      if (mimeType === 'application/vnd.google-apps.shortcut' && f.shortcutDetails) { id = f.shortcutDetails.targetId; mimeType = f.shortcutDetails.targetMimeType; }
      if (mimeType === GFOLDER) {
        if (depth < 30) out.push(...(await gList(id, key, { signal, rel: [...rel, f.name], depth: depth + 1 })));
      } else {
        out.push({ id, name: f.name, size: f.size != null ? Number(f.size) : null, rel, gdoc: mimeType.startsWith('application/vnd.google-apps.') });
      }
    }
    token = j.nextPageToken || '';
  } while (token);
  return out;
}

/** Daftar isi folder Google Drive tanpa kunci API (lewat gdown; terbatas 50 item per folder). */
export async function gListNoKey(url, tmp, { signal } = {}) {
  const py = `
import json, sys, gdown
fs = gdown.download_folder(url=sys.argv[1], output=sys.argv[2], skip_download=True, quiet=True, remaining_ok=True)
print("AWKLIST" + json.dumps([{"id": f.id, "path": f.path} for f in (fs or [])]))
`;
  await fs.mkdir(tmp, { recursive: true });
  const r = await run('python3', ['-c', py, url, tmp + '/'], { signal, quiet: true });
  const line = r.out.split('\n').find((l) => l.startsWith('AWKLIST'));
  if (!line) {
    if (/permission|cannot retrieve/i.test(r.out)) throw new Error('Folder Google Drive tidak dibagikan publik');
    throw new Error(`Gagal membaca folder Google Drive: ${lastLine(r.out)}`);
  }
  const list = JSON.parse(line.slice(7));
  // path = "NamaFolderAkar/sub/nama-file"
  const root = list[0]?.path?.split('/')[0] || 'Google Drive';
  return {
    title: root,
    files: list.map((f) => {
      const parts = String(f.path).split('/');
      return { id: f.id, name: parts.pop(), rel: parts.slice(1), size: null };
    }),
    capped: list.length > 0 && list.length % 50 === 0,
  };
}

/**
 * Isi sebuah link -> { title, folder: bool, entries: [...], note }
 * entry: { key, rel: [...], name|null, size|null, skip?: alasan, fetch(dir, {signal, onProg}) -> [{abs, rel, name}] }
 */
export async function resolveLink(link, { gkey, tmp, signal, log = console.log } = {}) {
  const c = classify(link);
  if (!c) throw new Error('Link tidak dikenali');
  if (c.kind === 'gdrive-folder') {
    const id = /folders\/([\w-]+)/.exec(c.url)[1];
    let title, files, note = '';
    if (gkey) {
      title = (await gMeta(id, gkey, { signal })).name;
      files = await gList(id, gkey, { signal });
    } else {
      const r = await gListNoKey(c.url, path.join(tmp, 'list'), { signal });
      title = r.title;
      files = r.files;
      if (r.capped) note = 'Tanpa kunci Google API, hanya 50 item pertama per folder yang terbaca';
    }
    log(`Folder Google Drive "${title}": ${files.length} file`);
    return {
      title,
      folder: true,
      note,
      entries: files.map((f) => ({
        key: `g:${f.id}`,
        rel: f.rel,
        name: f.name,
        size: f.size,
        skip: f.gdoc ? 'Dokumen Google (Docs/Sheets) tidak bisa diunduh sebagai file' : null,
        fetch: (dir, o) => gfetch(f.id, f.name, gkey, dir, o),
      })),
    };
  }
  if (c.kind === 'gdrive') {
    const id = new URL(c.url).searchParams.get('id');
    let name = null, size = null;
    if (gkey) {
      const m = await gMeta(id, gkey, { signal });
      if (m.mimeType === GFOLDER) return resolveLink(`https://drive.google.com/drive/folders/${id}`, { gkey, tmp, signal, log });
      name = m.name;
      size = m.size != null ? Number(m.size) : null;
      if (m.mimeType.startsWith('application/vnd.google-apps.')) throw new Error('Dokumen Google (Docs/Sheets) tidak bisa diunduh sebagai file');
    }
    return { title: name || 'File Google Drive', folder: false, entries: [{ key: `g:${id}`, rel: [], name, size, fetch: (dir, o) => gfetch(id, name, gkey, dir, o) }] };
  }
  if (c.kind === 'mega') {
    const isFolder = /\/folder\//.test(c.url) || /^#F!/.test(new URL(c.url).hash);
    return {
      title: isFolder ? 'Folder Mega' : 'File Mega',
      folder: isFolder,
      bulk: true,
      entries: [{ key: `m:${link}`, rel: [], name: null, size: null, fetch: async (dir, o) => { await megadl(c.url, dir, o); return walk(dir); } }],
    };
  }
  // link langsung
  const guess = nameFromUrl(c.url);
  return {
    title: guess || c.label,
    folder: false,
    entries: [{ key: `u:${c.url}`, rel: [], name: null, size: null, fetch: async (dir, o) => { await aria2(c.url, dir, o); return walk(dir); } }],
  };
}

async function gfetch(id, name, key, dir, o = {}) {
  if (key) {
    try {
      await aria2(`${GAPI}/files/${id}?alt=media&supportsAllDrives=true&acknowledgeAbuse=true&key=${encodeURIComponent(key)}`, dir, { ...o, name: safeName(name || id) });
    } catch (e) {
      if (e.quota || o.signal?.aborted) throw e;
      // Beberapa file (mis. ditandai berbahaya) menolak lewat API: coba jalur biasa
      await fs.rm(dir, { recursive: true, force: true });
      await gdown(id, dir, o);
    }
  } else {
    await gdown(id, dir, o);
  }
  const files = await walk(dir);
  // Google kadang membalas file kosong (atau halaman HTML) saat batas unduhannya habis: dicoba lagi nanti
  const sizes = await Promise.all(files.map((f) => fs.stat(f.abs).then((st) => st.size, () => 0)));
  if (!files.length || sizes.every((n) => n === 0)) throw new QuotaError('Google belum mengizinkan file ini diunduh (kemungkinan batas unduhan), dicoba lagi nanti');
  return files;
}

/** Nama file aman untuk disk Linux (nama asli tetap dipakai di Drive). */
export function safeName(n) {
  const s = String(n || 'file').replace(/[/\x00]+/g, '_').trim() || 'file';
  return Buffer.byteLength(s) > 240 ? s.slice(0, 120) : s;
}
