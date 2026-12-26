// Sumber pemindahan: baca isi link (file atau folder) lalu unduh tiap file ke disk runner.
import { toolsReady } from './tools.js';
import { samar } from './samar.js';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { classify, nameFromUrl, acefileFromHtml } from './links.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const GAPI = 'https://www.googleapis.com/drive/v3';
const GFOLDER = 'application/vnd.google-apps.folder';

/** Error yang menandakan batas unduhan sumber (coba lagi nanti, bukan gagal permanen). */
export class QuotaError extends Error {
  constructor(msg) { super(msg); this.quota = true; }
}

// Dipotong 120 huruf di catatan pemindahan, jadi harus singkat
const NO_ACCESS = 'File Google Drive ini ditutup pemiliknya (tidak untuk "siapa saja yang punya link")';
const ACE_CLOSED = 'Pemilik menutup file Google Drive di balik Acefile ini. Coba unduh dari halaman Acefile di browser HP';

/** Galat yang hasilnya pasti sama kalau dicoba lagi (akses ditutup, file dihapus): jangan menunggu lalu mengulang. */
export const permanent = (msg) => /ditutup pemiliknya|Pemilik menutup|tidak ditemukan|sudah dihapus|tidak bisa diunduh sebagai file|belum didukung|tidak dikenali|anti-bot|tidak dibagikan publik/i.test(String(msg || ''));


/** Jalankan perintah; hasil { code, out } (stdout+stderr, dipangkas). Dibunuh saat signal batal. */
export async function run(cmd, args, { signal, cwd, quiet = false } = {}) {
  await toolsReady();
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
    if (signal?.aborted) kill();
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

/** Isi folder unduhan: byte yang sudah tertulis, dan tanda yang berubah setiap ada tulisan apa pun ke file. */
async function dirState(dir) {
  let bytes = 0, size = 0, mtime = 0;
  for (const f of await walk(dir)) {
    try {
      const st = await fs.stat(f.abs);
      bytes += Math.min(st.size, st.blocks * 512); // aria2 menulis melompat: ukuran file bisa sudah penuh padahal isinya belum
      size += st.size;
      mtime = Math.max(mtime, st.mtimeMs);
    } catch {}
  }
  return { bytes, mark: `${bytes}:${size}:${mtime}` };
}

/**
 * Pantau folder unduhan: laporkan kemajuan, dan hentikan perintahnya kalau `stall` ms tidak ada data baru
 * (situs sumber diam tanpa memutus sambungan). Tanpa ini satu unduhan macet menahan seluruh antrean berjam-jam.
 */
export function watch(dir, { signal, onProg, stall = STALL, step = 3000 } = {}) {
  const ac = new AbortController();
  let stop = false, last = '', at = Date.now();
  (async () => {
    while (!stop) {
      await sleep(step);
      if (stop) return;
      const { bytes, mark } = await dirState(dir);
      if (mark !== last) { last = mark; at = Date.now(); } else if (Date.now() - at > stall) { ac.abort(); return; }
      onProg?.(bytes);
    }
  })();
  return {
    signal: signal ? AbortSignal.any([signal, ac.signal]) : ac.signal,
    stop: () => { stop = true; },
    check: () => {
      if (signal?.aborted) throw new Error('CANCELLED');
      if (ac.signal.aborted) throw new Error(`Unduhan macet: situs sumber tidak mengirim data selama ${Math.round(stall / 60000)} menit`);
    },
  };
}
const STALL = Number(process.env.AWK_STALL_MIN || 8) * 60 * 1000;

const QUOTA_RE = /downloadQuotaExceeded|quota.?exceeded|Too many users have viewed|rate.?limit|userRateLimitExceeded|EOVERQUOTA|bandwidth limit|over ?quota|HTTP\/[\d.]+ 429|status=429/i;

/** Unduh link langsung dengan aria2 (banyak koneksi). */
export async function aria2(url, dir, { name, signal, onProg, conns = 16, headers = [], cont = false } = {}) {
  await fs.mkdir(dir, { recursive: true });
  const args = [
    '--dir', dir, '-x', String(conns), '-s', String(conns), '-k', '8M', '--file-allocation=none',
    '--max-tries=8', '--retry-wait=15', '--timeout=60', '--connect-timeout=30',
    '--console-log-level=warn', '--summary-interval=0', '--download-result=hide',
    '--allow-overwrite=true', '--auto-file-renaming=false', '--content-disposition-default-utf8=true',
    '--user-agent=Mozilla/5.0 (X11; Linux x86_64) AwankuDrive',
  ];
  for (const h of headers) args.push('--header', h);
  if (cont) args.push('--continue=true');
  if (name) args.push('--out', name);
  args.push(url);
  const w = watch(dir, { signal, onProg });
  try {
    const r = await run('aria2c', args, { signal: w.signal, quiet: true });
    w.check();
    if (r.code !== 0) {
      if (QUOTA_RE.test(r.out)) throw new QuotaError('Batas unduhan sumber tercapai');
      const http = /status=(\d{3})/.exec(r.out)?.[1];
      throw Object.assign(new Error(http ? `Server sumber menolak (HTTP ${http})` : `Unduhan gagal: ${aria2Err(r.out)}`), { http: http ? Number(http) : 0 });
    }
  } finally {
    w.stop();
  }
}

/** Alasan sebenarnya Google menolak unduhan: gdown memberi pesan yang sama untuk file tertutup, terhapus, dan kena batas. */
export async function gDenied(id, { signal, f = fetch } = {}) {
  const t = AbortSignal.timeout(15000);
  const st = await f(`https://drive.google.com/file/d/${encodeURIComponent(id)}/view`, { redirect: 'manual', headers: { 'User-Agent': UA }, signal: signal ? AbortSignal.any([signal, t]) : t })
    .then((r) => { r.body?.cancel?.().catch(() => {}); return r.status; }, () => 0);
  if (st === 404) return new Error('File Google Drive ini sudah dihapus pemiliknya');
  if (st === 200) return new Error('File ini terbuka, tapi Google belum mengizinkan diunduh (batas unduhan atau dikunci pemiliknya)');
  return new Error(NO_ACCESS);
}

/** Unduh file Google Drive tanpa kunci API (gdown menangani halaman konfirmasi file besar). */
export async function gdown(id, dir, { signal, onProg } = {}) {
  await fs.mkdir(dir, { recursive: true });
  const w = watch(dir, { signal, onProg });
  try {
    const r = await run('python3', ['-m', 'gdown', '--continue', '-O', dir + '/', `https://drive.google.com/uc?id=${id}`], { signal: w.signal, quiet: true });
    w.check();
    if (r.code !== 0) {
      if (QUOTA_RE.test(r.out)) throw new QuotaError('Google membatasi unduhan file ini untuk sementara');
      if (/permission|cannot retrieve the public link|access denied/i.test(r.out)) throw await gDenied(id, { signal });
      throw new Error(`Unduhan Google Drive gagal: ${lastLine(r.out)}`);
    }
  } finally {
    w.stop();
  }
}

/** Unduh link Mega (file atau folder) dengan megadl. */
export async function megadl(url, dir, { signal, onProg } = {}) {
  await fs.mkdir(dir, { recursive: true });
  const w = watch(dir, { signal, onProg });
  try {
    const r = await run('megadl', ['--no-progress', '--path', dir, url], { signal: w.signal, quiet: true });
    w.check();
    if (r.code !== 0) {
      if (QUOTA_RE.test(r.out)) throw new QuotaError('Batas transfer Mega tercapai');
      throw new Error(`Unduhan Mega gagal: ${lastLine(r.out)}`);
    }
  } finally {
    w.stop();
  }
}

/** Alasan galat aria2 yang bisa dibaca (baris terakhirnya cuma "If there are any errors, then see the log file"). */
export function aria2Err(out) {
  const lines = String(out || '').split('\n').map((l) => l.trim()).filter(Boolean);
  const hit = [...lines].reverse().find((l) => /errorCode=|Exception|status=|Name or service not known|SSL|certificate|timed? ?out|refused/i.test(l));
  if (!hit) return lastLine(out);
  const msg = /errorCode=\d+\s+(.*)$/.exec(hit)?.[1] || hit;
  if (/Name or service not known|Could not resolve/i.test(msg)) return 'alamat server sumber tidak ditemukan (situsnya mati atau link salah)';
  if (/timed? ?out/i.test(msg)) return 'server sumber tidak menjawab (waktu habis)';
  if (/SSL|certificate/i.test(msg)) return 'sambungan aman ke server sumber gagal';
  if (/refused/i.test(msg)) return 'server sumber menolak sambungan';
  return msg.replace(/URI=\S+/g, '').replace(/\[[^\]]*\.cc:\d+\]/g, '').replace(/\s+/g, ' ').trim().slice(0, 160);
}

const lastLine = (s) => String(s || '').trim().split('\n').filter(Boolean).pop()?.slice(0, 200) || 'tidak diketahui';

// ---------- Google Drive API ----------
// cred = { key?: kunci API (file/folder publik), auth?: pemberi token login Google (izin baca Drive) }.
// Login Google didahulukan: unduhan dihitung atas akun pemilik, bukan unduhan anonim dari server GitHub.
const credOf = (x) => (typeof x === 'string' ? { key: x } : x || {});

/** { qs, headers, tok } untuk satu permintaan, atau null kalau tidak ada kunci maupun login. */
export async function gAccess(x) {
  const c = credOf(x);
  const tok = c.auth ? await c.auth() : null;
  const rk = c.rk ? { 'X-Goog-Drive-Resource-Keys': c.rk } : {};
  if (tok) return { qs: '', headers: { Authorization: `Bearer ${tok}`, ...rk }, tok };
  if (c.key) return { qs: `&key=${encodeURIComponent(c.key)}`, headers: rk, tok: null };
  return null;
}

async function gget(url, x, { signal, f = fetch } = {}) {
  const c = credOf(x);
  for (let a = 0; ; a++) {
    const acc = (await gAccess(c)) || { qs: '', headers: {} };
    const r = await f(url + acc.qs, { signal, headers: acc.headers });
    if (r.ok) return r.json();
    const j = await r.json().catch(() => ({}));
    const reason = j?.error?.errors?.[0]?.reason || j?.error?.status || '';
    if (r.status === 401 && acc.tok && c.auth?.fresh && a < 2) { await c.auth.fresh(); continue; }
    if ((r.status === 403 || r.status === 429) && /rate|quota/i.test(reason) && a < 6) { await sleep(5000 * (a + 1)); continue; }
    if (r.status >= 500 && a < 4) { await sleep(3000 * (a + 1)); continue; }
    if (r.status === 404) throw new Error(acc.tok ? 'Tidak ditemukan, atau akun Google yang disambungkan tidak punya akses' : 'Tidak ditemukan atau tidak dibagikan publik');
    if (/keyInvalid|API_KEY_INVALID/i.test(JSON.stringify(j))) throw new Error('Kunci Google API tidak valid');
    if (/accessNotConfigured|SERVICE_DISABLED/i.test(JSON.stringify(j))) throw new Error('Google Drive API belum diaktifkan di project Google Cloud');
    throw new Error(`Google Drive API ${r.status} ${reason}`.trim());
  }
}

export async function gMeta(id, cred, opts) {
  return gget(`${GAPI}/files/${id}?supportsAllDrives=true&fields=id,name,mimeType,size`, cred, opts);
}

/** Daftar isi folder Google Drive secara rekursif. */
export async function gList(folderId, cred, { signal, rel = [], depth = 0, f } = {}) {
  const out = [];
  let token = '';
  do {
    const q = encodeURIComponent(`'${folderId}' in parents and trashed = false`);
    const j = await gget(`${GAPI}/files?q=${q}&pageSize=1000&supportsAllDrives=true&includeItemsFromAllDrives=true&fields=nextPageToken,files(id,name,mimeType,size,shortcutDetails)${token ? `&pageToken=${token}` : ''}`, cred, { signal, f });
    for (const x of j.files || []) {
      let { id, mimeType } = x;
      if (mimeType === 'application/vnd.google-apps.shortcut' && x.shortcutDetails) { id = x.shortcutDetails.targetId; mimeType = x.shortcutDetails.targetMimeType; }
      if (mimeType === GFOLDER) {
        if (depth < 30) out.push(...(await gList(id, cred, { signal, rel: [...rel, x.name], depth: depth + 1, f })));
      } else {
        out.push({ id, name: x.name, size: x.size != null ? Number(x.size) : null, rel, gdoc: mimeType.startsWith('application/vnd.google-apps.') });
      }
    }
    token = j.nextPageToken || '';
  } while (token);
  return out;
}

/** Alasan penolakan Google untuk unduhan (mis. downloadQuotaExceeded), dibaca dengan permintaan 1 byte. */
async function gReason(url, headers, f = fetch) {
  try {
    const r = await f(url, { headers: { ...headers, Range: 'bytes=0-0' } });
    if (r.ok) return '';
    const j = await r.json().catch(() => ({}));
    return j?.error?.errors?.[0]?.reason || j?.error?.status || '';
  } catch {
    return '';
  }
}

/** Unduh lewat Drive API (aria2, banyak koneksi). Token yang habis di tengah unduhan diperbarui lalu dilanjutkan. */
async function gapiFetch(id, name, x, dir, o = {}) {
  const c = credOf(x);
  for (let a = 0; ; a++) {
    const acc = await gAccess(c);
    if (!acc) throw new Error('Tidak ada kunci atau login Google');
    const url = `${GAPI}/files/${id}?alt=media&supportsAllDrives=true&acknowledgeAbuse=true${acc.qs}`;
    try {
      await aria2(url, dir, { ...o, name, headers: Object.entries(acc.headers).map(([k, v]) => `${k}: ${v}`), cont: a > 0 });
      return;
    } catch (e) {
      if (e.quota || o.signal?.aborted) throw e;
      if (e.http === 401 && acc.tok && c.auth?.fresh && a < 3) { await c.auth.fresh(); continue; }
      if (e.http === 403 || e.http === 429) {
        const reason = await gReason(url, acc.headers);
        if (/quota|rate/i.test(reason)) throw new QuotaError('Google membatasi unduhan file ini untuk sementara');
      }
      throw e;
    }
  }
}

/**
 * Nama & ukuran file Google Drive publik tanpa login, dari jawaban unduhannya (diminta 1 byte saja), atau null.
 * gdown kadang kehilangan nama asli dan menyimpannya sebagai "download?id=...".
 */
export async function gPublicInfo(id, { signal, f = fetch } = {}) {
  try {
    const t = AbortSignal.timeout(20000);
    const r = await f(`https://drive.usercontent.google.com/download?id=${encodeURIComponent(id)}&export=download&confirm=t`, {
      headers: { 'User-Agent': UA, Range: 'bytes=0-0' }, signal: signal ? AbortSignal.any([signal, t]) : t,
    });
    r.body?.cancel?.().catch(() => {});
    const d = r.headers.get('content-disposition') || '';
    const star = /filename\*=UTF-8''([^;]+)/i.exec(d)?.[1];
    // fetch membaca header sebagai latin1, padahal Google mengirim UTF-8 mentah
    const plain = /filename="((?:[^"\\]|\\.)*)"/i.exec(d)?.[1]?.replace(/\\(.)/g, '$1');
    let name = null;
    if (star) { try { name = decodeURIComponent(star); } catch { name = null; } }
    if (!name && plain) name = Buffer.from(plain, 'latin1').toString('utf8');
    if (!name) return null;
    const size = Number(/\/(\d+)$/.exec(r.headers.get('content-range') || '')?.[1]);
    return { name, size: size > 0 ? size : null };
  } catch (e) {
    if (signal?.aborted) throw e;
    return null;
  }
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
export async function resolveLink(link, { gkey, gauth, tmp, signal, log = console.log } = {}) {
  const c = classify(link);
  const cred = { key: gkey || '', auth: gauth || null };
  if (!c) throw new Error('Link tidak dikenali');
  if (c.kind === 'gdrive-folder') {
    const id = /folders\/([\w-]+)/.exec(c.url)[1];
    let title, files, note = '';
    if (await gAccess(cred)) {
      title = (await gMeta(id, cred, { signal })).name;
      files = await gList(id, cred, { signal });
    } else {
      const r = await gListNoKey(c.url, path.join(tmp, 'list'), { signal });
      title = r.title;
      files = r.files;
      if (r.capped) note = 'Tanpa kunci Google API, hanya 50 item pertama per folder yang terbaca';
    }
    log(`Folder Google Drive ${samar(title, 'folder')}: ${files.length} file`);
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
        fetch: (dir, o) => gfetch(f.id, f.name, cred, dir, o),
      })),
    };
  }
  if (c.kind === 'gdrive') {
    const q = new URL(c.url).searchParams;
    const id = q.get('id');
    const ace = /#ace=/.test(link); // file ini ditemukan lewat link Acefile
    const fc = q.get('resourcekey') ? { ...cred, rk: `${id}/${q.get('resourcekey')}` } : cred;
    let name = null, size = null;
    if (await gAccess(fc)) {
      let m = null;
      try {
        m = await gMeta(id, fc, { signal });
      } catch (e) {
        // Akun yang disambungkan tidak melihat file ini (mis. file publik lama yang perlu kunci link):
        // tetap dicoba lewat unduhan publik, tidak langsung gagal
        if (e.quota || signal?.aborted) throw e;
        log(`Data file Google Drive tidak terbaca lewat login (${e.message}), dicoba lewat unduhan publik`);
      }
      if (m?.mimeType === GFOLDER) return resolveLink(`https://drive.google.com/drive/folders/${id}`, { gkey, gauth, tmp, signal, log });
      if (m) {
        name = m.name;
        size = m.size != null ? Number(m.size) : null;
        if (m.mimeType.startsWith('application/vnd.google-apps.')) throw new Error('Dokumen Google (Docs/Sheets) tidak bisa diunduh sebagai file');
      }
    }
    if (!name) {
      const pub = await gPublicInfo(id, { signal });
      if (pub) ({ name, size } = pub);
    }
    const title = name || 'File Google Drive';
    return { title, folder: false, entries: [{ key: `g:${id}`, rel: [], name, size, fetch: (dir, o) => gfetch(id, name, fc, dir, o).catch((e) => { throw ace && e.message === NO_ACCESS ? new Error(ACE_CLOSED) : e; }) }] };
  }
  if (c.kind === 'acefile') {
    const id = await acefileDrive(c.url, { signal });
    return resolveLink(`https://drive.google.com/file/d/${id}/view#ace=1`, { gkey, gauth, tmp, signal, log });
  }
  if (c.kind === 'mediafire') {
    return {
      title: nameFromUrl(c.url.replace(/\/file\/?$/, '')) || 'File MediaFire',
      folder: false,
      entries: [{ key: `f:${c.url}`, rel: [], name: null, size: null, fetch: async (dir, o) => { const url = await mediafireUrl(c.url, o); await aria2(url, dir, o); const files = await walk(dir); await notWebPage(files, c); return files; } }],
    };
  }
  if (c.kind === 'mediafire-folder') throw new Error('Folder MediaFire belum didukung. Tempel link tiap file MediaFire-nya.');
  if (c.kind === 'onedrive') return oneDrive(link, { signal, log });
  if (c.kind === 'sharepoint') return sharePoint(link, { signal, log });
  if (c.kind === 'mega') {
    const isFolder = /\/folder\//.test(c.url) || /^#F!/.test(new URL(c.url).hash);
    return {
      title: isFolder ? 'Folder Mega' : 'File Mega',
      folder: isFolder,
      bulk: true,
      entries: [{ key: `m:${link}`, rel: [], name: null, size: null, fetch: async (dir, o) => { await megadl(c.url, dir, o); return walk(dir); } }],
    };
  }
  if (c.kind === 'pixeldrain-list') return pixelList(c.url, { signal });
  // link langsung
  const guess = nameFromUrl(c.url);
  return {
    title: guess || c.label,
    folder: false,
    entries: [{ key: `u:${c.url}`, rel: [], name: null, size: null, fetch: async (dir, o) => { await aria2(c.url, dir, o); const files = await walk(dir); await notWebPage(files, c); return files; } }],
  };
}

/** Isi daftar Pixeldrain (link /l/...): satu entri per file. */
export async function pixelList(url, { signal, f = fetch } = {}) {
  const r = await f(url, { signal, headers: { Accept: 'application/json' } });
  if (r.status === 404) throw new Error('Daftar Pixeldrain tidak ditemukan atau sudah dihapus');
  const j = await r.json().catch(() => null);
  if (!r.ok || !Array.isArray(j?.files)) throw new Error(`Daftar Pixeldrain tidak bisa dibaca (HTTP ${r.status})`);
  return {
    title: j.title || 'Daftar Pixeldrain',
    folder: true,
    entries: j.files.map((x) => ({
      key: `u:https://pixeldrain.com/api/file/${x.id}?download`, rel: [], name: x.name || null, size: Number(x.size) || null,
      fetch: async (dir, o) => { await aria2(`https://pixeldrain.com/api/file/${x.id}?download`, dir, { ...o, name: safeName(x.name || x.id) }); return walk(dir); },
    })),
  };
}

// ---------- Acefile & MediaFire ----------
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

async function page(url, { signal, f = fetch } = {}) {
  const r = await f(url, { signal, headers: { 'User-Agent': UA, Accept: 'text/html,*/*' } });
  const text = await r.text();
  return { r, text };
}

/** ID file Google Drive di balik link Acefile. */
export async function acefileDrive(link, { signal, f = fetch } = {}) {
  const id = /\/f\/(\w+)/.exec(link)?.[1];
  // Banyak halaman Acefile sudah 404 padahal file Google Drive di baliknya masih hidup: nomornya masih dijawab
  // alamat resource_check, jadi itu yang ditanya lebih dulu.
  if (/^\d+$/.test(id || '')) {
    const j = await f(`https://acefile.co/service/resource_check/${id}/`, { signal, headers: { 'User-Agent': UA, Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest', Referer: link } })
      .then((r) => r.json()).catch((e) => { if (signal?.aborted) throw e; return null; });
    if (typeof j?.data === 'string' && /^[\w-]{10,}$/.test(j.data)) return j.data;
  }
  const { r, text } = await page(link, { signal, f });
  const g = acefileFromHtml(text);
  if (g) return g;
  if (r.status === 404 || /file (?:not found|has been removed|tidak ditemukan)/i.test(text)) throw new Error('File Acefile tidak ditemukan atau sudah dihapus');
  if (r.status === 403 || /cf-chl|challenge-platform|Just a moment/i.test(text)) throw new Error('Acefile menahan server pemindahan dengan pemeriksaan anti-bot. Tempel link Acefile dari aplikasi Awanku Drive di HP (versi terbaru): HP akan mengambil link Google Drive di baliknya lebih dulu.');
  throw new Error('Halaman Acefile tidak memuat file Google Drive yang bisa dibaca (mungkin file dihapus atau formatnya berubah)');
}

/** Alamat unduhan langsung dari halaman file MediaFire (berlaku sebentar, diambil tepat sebelum mengunduh). */
export async function mediafireUrl(link, { signal, f = fetch } = {}) {
  const { r, text } = await page(link, { signal, f });
  if (r.status === 404 || /error\.php|file (?:has been )?(?:removed|deleted)|invalid or deleted/i.test(r.url + text.slice(0, 20000))) throw new Error('File MediaFire tidak ditemukan atau sudah dihapus');
  const btn = /<a[^>]+id="downloadButton"[^>]*>/i.exec(text)?.[0] || '';
  const scr = /data-scrambled-url="([^"]+)"/.exec(btn)?.[1];
  if (scr) { const u = Buffer.from(scr, 'base64').toString('utf8'); if (/^https:\/\/download\d*\.mediafire\.com\//.test(u)) return u; }
  const href = /href="(https:\/\/download\d*\.mediafire\.com\/[^"]+)"/.exec(btn || text)?.[1];
  if (href) return href.replace(/&amp;/g, '&');
  throw new Error('Halaman MediaFire tidak memberi alamat unduhan (mungkin file pribadi atau diminta verifikasi)');
}

async function gfetch(id, name, cred, dir, o = {}) {
  if (await gAccess(cred)) {
    try {
      await gapiFetch(id, safeName(name || id), cred, dir, o);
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
  let s = String(n || 'file').replace(/[/\x00]+/g, '_').trim() || 'file';
  if (s === '.' || s === '..') s = '_';
  // Batas ext4 255 BYTE, bukan huruf: nama Jepang/Korea 94 huruf sudah 274 byte. Dipotong per byte, ekstensinya tetap.
  if (Buffer.byteLength(s) <= 240) return s;
  const dot = s.lastIndexOf('.');
  const ext = dot > 0 && s.length - dot <= 12 ? s.slice(dot) : '';
  const base = [...(ext ? s.slice(0, dot) : s)]; // per titik kode, supaya emoji/huruf CJK tidak terbelah
  while (base.length && Buffer.byteLength(base.join('') + ext) > 240) base.pop();
  return (base.join('') || 'file') + ext;
}


// ---------- OneDrive (link berbagi "siapa saja yang punya link") ----------
// OneDrive pribadi membaca link berbagi lewat API resmi dengan token tamu ("Badger"), seperti yang dipakai
// halaman web OneDrive sendiri. Kalau gagal, dicoba API lama tanpa token. Link tidak pernah dicatat ke log.
const OD_APP = '5cbed6ac-a083-4e14-b191-b4ba07653de2';
const OD_API = 'https://my.microsoftpersonalcontent.com/_api/v2.0';

export function oneShareId(link) {
  return 'u!' + Buffer.from(String(link).trim()).toString('base64').replace(/=+$/, '').replace(/\//g, '_').replace(/\+/g, '-');
}

async function odToken(f = fetch) {
  const r = await f('https://api-badgerp.svc.ms/v1.0/token', {
    method: 'POST', headers: { 'Content-Type': 'application/json', AppId: OD_APP }, body: JSON.stringify({ appId: OD_APP }),
  });
  if (!r.ok) throw new Error(`token tamu OneDrive ditolak (HTTP ${r.status})`);
  const j = await r.json();
  if (!j.token) throw new Error('token tamu OneDrive kosong');
  return j.token;
}

function odClient(f = fetch) {
  let tok = null;
  const get = async (url, { signal } = {}) => {
    for (let a = 0; ; a++) {
      tok ||= await odToken(f);
      const r = await f(url, { signal, headers: { Authorization: `Badger ${tok}`, Prefer: 'autoredeem', Accept: 'application/json' } });
      if (r.status === 401 && a < 1) { tok = null; continue; }
      if (r.status === 429 || r.status >= 500) { if (a < 5) { await new Promise((ok) => setTimeout(ok, 3000 * (a + 1))); continue; } }
      if (!r.ok) {
        const t = await r.text().catch(() => '');
        const code = /"code"\s*:\s*"([^"]+)"/.exec(t)?.[1] || '';
        throw Object.assign(new Error(r.status === 404 || code === 'itemNotFound' ? 'Link OneDrive tidak ditemukan atau tidak dibagikan untuk siapa saja' : r.status === 403 ? 'Link OneDrive tidak bisa dibuka tanpa login (atur berbagi ke "Siapa saja yang punya link")' : `OneDrive menolak (HTTP ${r.status}${code ? ` ${code}` : ''})`), { http: r.status });
      }
      return r.json();
    }
  };
  return { get };
}

/** Isi folder OneDrive (rekursif). */
export async function odList(od, driveId, itemId, { signal, rel = [], depth = 0 } = {}) {
  const out = [];
  let url = `${OD_API}/drives/${driveId}/items/${itemId}/children?$top=500&$select=id,name,size,folder,file,parentReference`;
  while (url) {
    const j = await od.get(url, { signal });
    for (const it of j.value || []) {
      if (it.folder) {
        if (depth < 30) out.push(...await odList(od, driveId, it.id, { signal, rel: [...rel, it.name], depth: depth + 1 }));
      } else out.push({ id: it.id, driveId, name: it.name, size: it.size ?? null, rel });
    }
    url = j['@odata.nextLink'] || null;
  }
  return out;
}

async function odFetch(od, f, dir, o = {}) {
  // Alamat unduhan OneDrive cuma berlaku sebentar: diambil baru tepat sebelum mengunduh
  const it = await od.get(`${OD_API}/drives/${f.driveId}/items/${f.id}?$select=id,name,size,@content.downloadUrl`, o);
  const url = it['@content.downloadUrl'];
  if (!url) throw new Error('OneDrive tidak memberi alamat unduhan untuk file ini');
  await aria2(url, dir, { ...o, name: safeName(f.name || it.name || f.id) });
  return walk(dir);
}

async function oneDrive(link, { signal, log = console.log, f = fetch } = {}) {
  const od = odClient(f);
  const root = await od.get(`${OD_API}/shares/${oneShareId(link)}/driveitem?$select=id,name,size,folder,file,parentReference`, { signal });
  const driveId = root.parentReference?.driveId;
  if (!driveId) throw new Error('OneDrive tidak memberi data folder untuk link ini');
  if (root.folder) {
    const files = await odList(od, driveId, root.id, { signal });
    log(`Folder OneDrive ${samar(root.name, 'folder')}: ${files.length} file`);
    return {
      title: root.name || 'Folder OneDrive',
      folder: true,
      entries: files.map((x) => ({ key: `o:${x.id}`, rel: x.rel, name: x.name, size: x.size, fetch: (dir, o) => odFetch(od, x, dir, o) })),
    };
  }
  const x = { id: root.id, driveId, name: root.name, size: root.size ?? null, rel: [] };
  return { title: root.name || 'File OneDrive', folder: false, entries: [{ key: `o:${root.id}`, rel: [], name: x.name, size: x.size, fetch: (dir, o) => odFetch(od, x, dir, o) }] };
}


/**
 * Link yang ternyata membuka halaman web (halaman login, pemutar video, "file tidak ditemukan"), bukan file:
 * jangan diunggah sebagai file sampah, beri tahu alasannya.
 */
export async function notWebPage(files, c = {}) {
  if (files.length !== 1 || (await fs.stat(files[0].abs)).size > 5 * 1024 * 1024) return;
  const fh = await fs.open(files[0].abs, 'r');
  let head;
  try { const b = Buffer.alloc(512); const { bytesRead } = await fh.read(b, 0, 512, 0); head = b.subarray(0, bytesRead).toString('utf8').trimStart().toLowerCase(); } finally { await fh.close(); }
  if (!/^(<!doctype html|<html|<\?xml[^>]*>\s*<html)/.test(head) && !/\.aspx?$/i.test(files[0].name)) return;
  throw new Error(c.ms
    ? 'Link OneDrive kampus/kantor ini perlu login, jadi yang terbuka halaman web, bukan file. Bagikan ulang dengan "Siapa saja yang memiliki tautan", lalu tempel link barunya.'
    : 'Link ini membuka halaman web, bukan file. Pakai link unduhan langsung atau link berbagi yang bisa dibuka tanpa login.');
}


// ---------- OneDrive kampus/kantor (SharePoint), link "siapa saja yang memiliki tautan" ----------
// Membuka link sebagai tamu memberi cookie FedAuth (lewat guestaccess.aspx); dengan cookie itu API SharePoint
// /_api/v2.0 bisa membaca isi folder dan memberi alamat unduhan sementara. Link tidak dicatat ke log.
async function spGuest(link, { signal, f = fetch } = {}) {
  let jar = new Map();
  let url = link;
  for (let i = 0; i < 10; i++) {
    const r = await f(url, { signal, redirect: 'manual', headers: { 'User-Agent': 'Mozilla/5.0 AwankuDrive', Cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') } });
    for (const sc of r.headers.getSetCookie?.() || []) {
      const kv = sc.split(';')[0];
      const at = kv.indexOf('=');
      if (at > 0) jar.set(kv.slice(0, at).trim(), kv.slice(at + 1));
    }
    const loc = r.headers.get('location');
    if (!loc) break;
    if (/login\.microsoftonline\.com|\/_forms\/|authenticate\.aspx/i.test(loc)) break; // diminta login
    url = new URL(loc, url).href;
  }
  if (!jar.has('FedAuth')) throw new Error('Link OneDrive kampus/kantor ini perlu login. Bagikan ulang dengan "Siapa saja yang memiliki tautan" (kalau kampus mengizinkan), lalu tempel link barunya.');
  return [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
}

function spClient(link, f = fetch) {
  const origin = new URL(link).origin;
  let cookie = null;
  const get = async (pathOrUrl, { signal, raw = false } = {}) => {
    for (let a = 0; ; a++) {
      cookie ||= await spGuest(link, { signal, f });
      const url = pathOrUrl.startsWith('http') ? pathOrUrl : origin + pathOrUrl;
      const r = await f(url, { signal, redirect: raw ? 'manual' : 'follow', headers: { 'User-Agent': 'Mozilla/5.0 AwankuDrive', Cookie: cookie, Accept: 'application/json' } });
      if ((r.status === 401 || r.status === 403) && a < 1) { cookie = null; continue; }
      if (r.status === 429 || r.status === 503) { if (a < 5) { await new Promise((ok) => setTimeout(ok, 3000 * (a + 1))); continue; } }
      if (raw) return r;
      if (!r.ok) throw Object.assign(new Error(r.status === 404 ? 'Isi link OneDrive kampus tidak ditemukan' : `OneDrive kampus menolak (HTTP ${r.status})`), { http: r.status });
      return r.json();
    }
  };
  return { get };
}

const SP_SEL = '$select=id,name,size,file,folder,parentReference';

async function spList(sp, driveId, itemId, { signal, rel = [], depth = 0 } = {}) {
  const out = [];
  let url = `/_api/v2.0/drives/${driveId}/items/${itemId}/children?$top=500&${SP_SEL}`;
  while (url) {
    const j = await sp.get(url, { signal });
    for (const it of j.value || []) {
      if (it.folder) {
        if (depth < 30) out.push(...await spList(sp, driveId, it.id, { signal, rel: [...rel, it.name], depth: depth + 1 }));
      } else out.push({ id: it.id, driveId, name: it.name, size: it.size ?? null, rel });
    }
    url = j['@odata.nextLink'] || null;
  }
  return out;
}

async function spFetch(sp, x, dir, o = {}) {
  // Alamat unduhan sementara: /content mengarahkan ke alamat bertoken yang bisa diunduh tanpa cookie
  const r = await sp.get(`/_api/v2.0/drives/${x.driveId}/items/${x.id}/content`, { ...o, raw: true });
  const loc = r.headers.get('location');
  if (!loc) throw new Error(`OneDrive kampus tidak memberi alamat unduhan (HTTP ${r.status})`);
  await aria2(loc, dir, { ...o, name: safeName(x.name || x.id) });
  return walk(dir);
}

async function sharePoint(link, { signal, log = console.log, f = fetch } = {}) {
  const sp = spClient(link, f);
  const root = await sp.get(`/_api/v2.0/shares/${oneShareId(link)}/driveItem?${SP_SEL}`, { signal });
  const driveId = root.parentReference?.driveId;
  if (!driveId) throw new Error('OneDrive kampus tidak memberi data folder untuk link ini');
  if (root.folder) {
    const files = await spList(sp, driveId, root.id, { signal });
    log(`Folder OneDrive kampus ${samar(root.name, 'folder')}: ${files.length} file`);
    return {
      title: root.name || 'Folder OneDrive',
      folder: true,
      entries: files.map((x) => ({ key: `s:${x.id}`, rel: x.rel, name: x.name, size: x.size, fetch: (dir, o) => spFetch(sp, x, dir, o) })),
    };
  }
  const x = { id: root.id, driveId, name: root.name, size: root.size ?? null, rel: [] };
  return { title: root.name || 'File OneDrive', folder: false, entries: [{ key: `s:${root.id}`, rel: [], name: x.name, size: x.size, fetch: (dir, o) => spFetch(sp, x, dir, o) }] };
}
