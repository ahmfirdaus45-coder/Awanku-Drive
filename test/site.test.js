import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  encodeSite, decodeSite, cleanPath, parseManifest, resolve, listDir, typeOf, withBase, cacheHeaders, planPublish, pickFiles, SITE_SIG,
} from '../server/site.js';
import handler, { signSite, checkSite, collectIds } from '../api/site.js';
import { signPayload } from '../api/share.js';
import { encodePayload, sigEncode } from '../server/sharelink.js';

const KEY = 'awk_site-key_1';
const man = parseManifest({
  v: 1, n: 'Portofolio', md: 'site', at: 1,
  f: {
    'index.html': ['F1', 120], 'css/app.css': ['F2', 40], 'blog/index.html': ['F3', 90], 'tentang.html': ['F4', 50],
    '404.html': ['F5', 10], '../rahasia': ['X', 1], 'img/a b.png': ['F6', 2048],
  },
});

async function webSign(payload, key) {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return sigEncode(new Uint8Array(await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(SITE_SIG(payload)))));
}

test('token situs: bolak-balik, tanda tangan aplikasi = server, beda dengan link file', async () => {
  const p = encodeSite({ c: '-1001234567890', m: 77 });
  assert.deepEqual(decodeSite(p), { c: '-1001234567890', m: 77 });
  const tok = `${p}.${await webSign(p, KEY)}`;
  assert.equal(signSite(p, KEY), tok.split('.')[1]);
  assert.deepEqual(checkSite(tok, KEY), { c: '-1001234567890', m: 77 });
  assert.equal(checkSite(tok, 'lain'), null);
  assert.equal(checkSite(`${encodeSite({ c: '-1001234567890', m: 78 })}.${tok.split('.')[1]}`, KEY), null);
  // Tanda tangan link file tidak berlaku untuk situs
  const fp = encodePayload({ c: '-1001234567890', m: 77, n: 'a', s: 1 });
  assert.notEqual(signPayload(fp, KEY), signSite(fp, KEY));
  assert.equal(decodeSite('bukan'), null);
});

test('jalur aman', () => {
  assert.equal(cleanPath('/a//b/./c.html'), 'a/b/c.html');
  assert.equal(cleanPath('a/../b'), null);
  assert.equal(cleanPath('a\\b'), 'a/b');
  assert.equal(cleanPath(''), '');
});

test('manifest buang jalur berbahaya', () => {
  assert.equal(man.f['../rahasia'], undefined);
  assert.equal(Object.keys(man.f).length, 6);
  assert.equal(parseManifest('{rusak'), null);
  assert.equal(parseManifest({ v: 2, f: {} }), null);
});

test('resolve mode situs', () => {
  assert.deepEqual(resolve(man, ''), { file: 'index.html', index: true });
  assert.deepEqual(resolve(man, 'blog'), { file: 'blog/index.html', index: true });
  assert.deepEqual(resolve(man, 'blog/'), { file: 'blog/index.html', index: true });
  assert.deepEqual(resolve(man, 'css/app.css'), { file: 'css/app.css' });
  assert.deepEqual(resolve(man, 'tentang'), { file: 'tentang.html' });
  assert.deepEqual(resolve(man, 'img/a b.png'), { file: 'img/a b.png' });
  assert.deepEqual(resolve(man, 'tidak-ada'), { missing: true, page: '404.html' });
  assert.deepEqual(resolve(man, '../x'), { missing: true });
});

test('resolve & daftar mode folder', () => {
  const m = parseManifest({ v: 1, n: 'Kuliah', md: 'list', f: { 'a.pdf': ['A', 5], 'Bab 1/b.pdf': ['B', 6], 'Bab 1/c/d.txt': ['C', 1] } });
  assert.deepEqual(resolve(m, ''), { list: '' });
  assert.deepEqual(resolve(m, 'Bab 1'), { list: 'Bab 1' });
  assert.deepEqual(resolve(m, 'a.pdf'), { file: 'a.pdf' });
  assert.deepEqual(listDir(m, ''), { dirs: ['Bab 1'], files: [{ name: 'a.pdf', path: 'a.pdf', size: 5 }] });
  assert.deepEqual(listDir(m, 'Bab 1'), { dirs: ['c'], files: [{ name: 'b.pdf', path: 'Bab 1/b.pdf', size: 6 }] });
});

test('jenis file & base', () => {
  assert.match(typeOf('a/B.HTML'), /text\/html/);
  assert.equal(typeOf('x.woff2'), 'font/woff2');
  assert.equal(typeOf('tanpa'), 'application/octet-stream');
  assert.equal(withBase('<html><head><title>x</title></head>', '/w/t/'), '<html><head><base href="/w/t/"><title>x</title></head>');
  assert.equal(withBase('<p>hai</p>', '/w/t/'), '<base href="/w/t/"><p>hai</p>');
  assert.equal(withBase('<header>x</header><head lang="id"></head>', '/w/t/'), '<header>x</header><head lang="id"><base href="/w/t/"></head>');
  assert.match(cacheHeaders('a.jpg', { list: true })['CDN-Cache-Control'], /s-maxage=60,/);
  assert.match(cacheHeaders('a.jpg')['CDN-Cache-Control'], /s-maxage=600,/);
  assert.equal(withBase('<head><base href="/x/"></head>', '/w/t/'), '<head><base href="/x/"></head>');
});

test('perbarui: file sama dipakai ulang, yang berubah/dihapus dibuang', () => {
  const prev = { a: { msgId: 1, fid: 'A', s: 10, e: 5, path: 'a' }, b: { msgId: 2, fid: 'B', s: 3, e: 1, path: 'b' }, c: { msgId: 3, fid: 'C', s: 1, e: 1, path: 'c' } };
  const r = planPublish([{ id: 'a', path: 'baru/a', s: 10, e: 5 }, { id: 'b', path: 'b', s: 4, e: 2 }, { id: 'd', path: 'd', s: 1, e: 1 }], prev);
  assert.deepEqual(r.keep, { a: { msgId: 1, fid: 'A', s: 10, e: 5, path: 'baru/a' } });
  assert.deepEqual(r.send.map((f) => f.id), ['b', 'd']);
  assert.deepEqual(r.drop.sort(), [2, 3]);
});

test('nama kembar: yang terbaru dipakai', () => {
  const L = pickFiles([{ id: 1, path: 'a.html', e: 1 }, { id: 2, path: '/a.html', e: 5 }, { id: 3, path: '../x', e: 9 }]);
  assert.deepEqual(L, [{ id: 2, path: 'a.html', e: 5 }]);
});

// ---------- handler dengan Telegram tiruan ----------
function fakeTg(files) {
  const calls = [];
  const manDoc = JSON.stringify({ v: 1, n: 'Situs', md: 'site', f: { 'index.html': ['FIDX', 30], 'app.js': ['FJS', 11], 'blog/index.html': ['FB', 20] } });
  globalThis.fetch = async (url, opt = {}) => {
    const u = String(url);
    calls.push(u.replace(/bot[^/]+/, 'bot*'));
    const body = opt.body ? JSON.parse(opt.body) : {};
    const json = (o) => ({ ok: true, status: 200, json: async () => o, text: async () => JSON.stringify(o), headers: new Map() });
    if (u.endsWith('/forwardMessage')) return json({ ok: true, result: { message_id: 999, document: { file_id: body.message_id === 77 ? 'FMAN' : `FW${body.message_id}`, file_size: 5 } } });
    if (u.endsWith('/deleteMessage')) return json({ ok: true });
    if (u.endsWith('/getFile')) return json({ ok: true, result: { file_path: `p/${body.file_id}` } });
    if (u.endsWith('/getUpdates')) {
      if (body.limit === 1) return json({ ok: true, result: [] });
      if (body.offset) return json({ ok: true, result: [] });
      return json({ ok: true, result: [
        { update_id: 10, channel_post: { chat: { id: -1001234567890 }, message_id: 5, document: { file_id: 'U5', file_size: 9 } } },
        { update_id: 11, channel_post: { chat: { id: -1009 }, message_id: 6, document: { file_id: 'LAIN', file_size: 9 } } },
      ] });
    }
    const m = /\/file\/bot\*?[^/]*\/p\/(.+)$/.exec(u.replace(/bot[^/]+\//, 'bot*/'));
    if (m) {
      const text = m[1] === 'FMAN' ? manDoc : files[m[1]] ?? '';
      return { ok: true, status: 200, text: async () => text, arrayBuffer: async () => new TextEncoder().encode(text).buffer, body: new Blob([text]).stream(), headers: new Map([['content-length', String(text.length)]]) };
    }
    return { ok: false, status: 404, json: async () => ({ ok: false }) };
  };
  return calls;
}
function fakeRes() {
  const r = { statusCode: 200, headers: {}, body: '', headersSent: false };
  r.setHeader = (k, v) => { r.headers[k.toLowerCase()] = v; };
  r.status = (c) => { r.statusCode = c; return r; };
  r.send = (b) => { r.body = b; r.headersSent = true; return r; };
  r.json = (o) => { r.body = o; return r; };
  r.end = (b) => { if (b) r.body = b; r.headersSent = true; return r; };
  r.destroy = () => {};
  return r;
}

test('handler menyajikan situs di sandbox dengan cache CDN', async () => {
  process.env.AWK_TRANSFER_KEY = KEY;
  process.env.AWK_SHARE_BOT_TOKEN = '1:abc';
  fakeTg({ FIDX: '<html><head></head><body>Halo</body></html>', FB: '<head></head>blog' });
  const p = encodeSite({ c: '-1001234567890', m: 77 });
  const tok = `${p}.${signSite(p, KEY)}`;
  const res = fakeRes();
  await handler({ query: { t: tok, p: '' }, headers: {}, method: 'GET' }, res);
  assert.equal(res.statusCode, 200);
  assert.match(res.headers['content-type'], /text\/html/);
  assert.match(res.headers['content-security-policy'], /^sandbox /);
  assert.match(res.headers['cdn-cache-control'], /s-maxage=60/);
  assert.equal(res.body, `<html><head><base href="/w/${tok}/"></head><body>Halo</body></html>`);
  const r2 = fakeRes();
  await handler({ query: { t: tok, p: 'blog' }, headers: {}, method: 'GET' }, r2);
  assert.equal(r2.body, `<head><base href="/w/${tok}/blog/"></head>blog`);
  const bad = fakeRes();
  await handler({ query: { t: tok.slice(0, -2) + 'AA', p: '' }, headers: {}, method: 'GET' }, bad);
  assert.equal(bad.statusCode, 404);
  const miss = fakeRes();
  await handler({ query: { t: tok, p: 'nggak/ada' }, headers: {}, method: 'GET' }, miss);
  assert.equal(miss.statusCode, 404);
});

test('collectIds: dari antrean kabar bot dulu, sisanya diteruskan', async () => {
  process.env.AWK_SHARE_BOT_TOKEN = '1:abc';
  const calls = fakeTg({});
  const fid = await collectIds('-1001234567890', [5, 8], { forwardMax: 5 });
  assert.deepEqual(fid, { 5: 'U5', 8: 'FW8' });
  assert.equal(calls.filter((c) => c.endsWith('/forwardMessage')).length, 1);
});

test('kunjungan serentak berbagi satu pembacaan manifest; Telegram sibuk tanpa salinan = 503, bukan 404', async () => {
  process.env.AWK_TRANSFER_KEY = KEY;
  process.env.AWK_SHARE_BOT_TOKEN = '1:abc';
  const manText = JSON.stringify({ v: 1, n: 'S', md: 'site', f: { 'index.html': ['FI2', 5], 'app.js': ['FJ2', 3] } });
  const calls = fakeTg({ FW88: manText, FI2: '<p>x</p>', FJ2: 'a=1' });
  const p = encodeSite({ c: '-1001234567890', m: 88 });
  const tok = `${p}.${signSite(p, KEY)}`;
  const rs = [fakeRes(), fakeRes(), fakeRes()];
  await Promise.all(rs.map((r, i) => handler({ query: { t: tok, p: i ? 'app.js' : '' }, headers: {}, method: 'GET' }, r)));
  assert.equal(calls.filter((c) => c.endsWith('/forwardMessage')).length, 1);
  assert.equal(rs[0].statusCode, 200);
  assert.equal(rs[1].headers['content-security-policy'], undefined);
  const real = globalThis.fetch;
  globalThis.fetch = async (url, opt) => (String(url).endsWith('/forwardMessage')
    ? { ok: true, status: 200, json: async () => ({ ok: false, description: 'Too Many Requests: retry after 9' }) }
    : real(url, opt));
  const p2 = encodeSite({ c: '-1001234567890', m: 89 });
  const busy = fakeRes();
  await handler({ query: { t: `${p2}.${signSite(p2, KEY)}`, p: '' }, headers: {}, method: 'GET' }, busy);
  assert.equal(busy.statusCode, 503);
  assert.equal(busy.headers['retry-after'], '15');
});

test('nama file berisi persen, 404 dengan <base>, jumlah file per folder', async () => {
  process.env.AWK_TRANSFER_KEY = KEY;
  process.env.AWK_SHARE_BOT_TOKEN = '1:abc';
  const siteMan = JSON.stringify({ v: 1, n: 'S', md: 'site', f: { 'index.html': ['PI', 5], 'Diskon 50%.txt': ['PD', 4], 'a b.txt': ['PS', 3], 'kode%41.txt': ['PK', 2], '404.html': ['P4', 9] } });
  const listMan = JSON.stringify({ v: 1, n: 'Kuliah', md: 'list', f: { 'a.pdf': ['LA', 100], 'Bab 1/b.pdf': ['LB', 10], 'Bab 1/c/d.txt': ['LC', 1] } });
  fakeTg({ FW90: siteMan, FW91: listMan, PI: '<p>i</p>', PD: 'diskon', PS: 'spasi', PK: 'k', P4: '<html><head></head><body>hilang</body></html>' });
  const mk = (m) => { const p = encodeSite({ c: '-1001234567890', m }); return `${p}.${signSite(p, KEY)}`; };
  const tok = mk(90);
  // HEAD untuk file non-HTML: respons tiruan bukan stream, jadi isi tidak dialirkan
  const get = async (t, p, method = 'GET') => { const r = fakeRes(); await handler({ query: { t, p }, headers: {}, method }, r); return r; };
  // "%" di nama file: jalur apa adanya langsung ketemu (dulu decodeURIComponent melempar / salah file)
  const pct = await get(tok, 'Diskon 50%.txt', 'HEAD');
  assert.equal(pct.statusCode, 200);
  assert.match(pct.headers['content-type'], /text\/plain/);
  // Nama yang kebetulan mirip hasil encode ("%41") dulu di-decode jadi "kodeA.txt" lalu 404
  assert.equal((await get(tok, 'kode%41.txt', 'HEAD')).statusCode, 200);
  // Alamat yang masih ter-encode tetap terbuka lewat versi yang di-decode
  assert.equal((await get(tok, 'a%20b.txt', 'HEAD')).statusCode, 200);
  assert.equal((await get(tok, 'Diskon%2050%25.txt', 'HEAD')).statusCode, 200);
  // Encode yang menembus folder tetap ditolak cleanPath
  const trav = await get(tok, '..%2F..%2Fx');
  assert.equal(trav.statusCode, 404);
  // 404 di subfolder memakai <base> akar situs supaya aset relatifnya tidak rusak
  const nf = await get(tok, 'blog/lama/halaman');
  assert.equal(nf.statusCode, 404);
  assert.equal(nf.body, `<html><head><base href="/w/${tok}/"></head><body>hilang</body></html>`);
  // Mode folder: jumlah file hanya untuk folder yang dibuka
  const t2 = mk(91);
  assert.match((await get(t2, '')).body, /3 file ·/);
  const sub = await get(t2, 'Bab 1');
  assert.match(sub.body, /2 file ·/);
  assert.match((await get(t2, 'Bab 1/c')).body, /1 file ·/);
});

test('collectIds all: file lain di channel yang sama ikut dikembalikan untuk kelompok berikutnya', async () => {
  process.env.AWK_SHARE_BOT_TOKEN = '1:abc';
  const calls = fakeTg({});
  const fid = await collectIds('-1001234567890', [8], { forwardMax: 0, all: true });
  assert.deepEqual(fid, { 5: 'U5' }); // 8 tidak ada di antrean dan tidak diteruskan; 6 dari channel lain tidak ikut
  assert.equal(calls.filter((c) => c.endsWith('/forwardMessage')).length, 0);
});

test('act=ids dengan fw 0 tidak meneruskan pesan', async () => {
  process.env.AWK_TRANSFER_KEY = KEY;
  process.env.AWK_SHARE_BOT_TOKEN = '1:abc';
  const calls = fakeTg({});
  const res = fakeRes();
  await handler({ query: { act: 'ids' }, method: 'POST', headers: { 'x-awk-key': KEY }, body: { c: '-1001234567890', ids: [5, 8], fw: 0 } }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(calls.filter((c) => c.endsWith('/forwardMessage')).length, 0);
});

test('halaman folder: unduh semua ZIP, galeri foto, pratinjau teks', async () => {
  process.env.AWK_TRANSFER_KEY = KEY;
  process.env.AWK_SHARE_BOT_TOKEN = '1:abc';
  const listMan = JSON.stringify({ v: 1, n: 'Liburan', md: 'list', f: { 'a.jpg': ['GA', 100], 'b.png': ['GB', 50], 'catatan.txt': ['GT', 12], 'Sub/c.pdf': ['GC', 10] } });
  fakeTg({ FW92: listMan, GT: 'baris <satu>\nbaris dua' });
  const p = encodeSite({ c: '-1001234567890', m: 92 });
  const tok = `${p}.${signSite(p, KEY)}`;
  const r = fakeRes();
  await handler({ query: { t: tok, p: '' }, headers: {}, method: 'GET' }, r);
  assert.equal(r.statusCode, 200);
  assert.match(r.body, /id="zip"/);
  assert.match(r.body, /Unduh semua \(ZIP/);
  assert.match(r.body, /class="gal"/);
  assert.match(r.body, /id="lb"/);
  // Data ZIP memuat isi subfolder dengan jalur relatif
  const data = JSON.parse(/<script type="application\/json" id="awk-pub">(.*?)<\/script>/s.exec(r.body)[1]);
  assert.deepEqual(data.zip.map((f) => f.p), ['a.jpg', 'b.png', 'catatan.txt', 'Sub/c.pdf']);
  assert.equal(data.img.length, 2);
  // Teks dibuka sebagai pratinjau, bukan langsung terunduh
  assert.match(r.body, /catatan\.txt\?lihat=1/);
  const t = fakeRes();
  await handler({ query: { t: tok, p: 'catatan.txt', lihat: '1' }, headers: {}, method: 'GET' }, t);
  assert.equal(t.statusCode, 200);
  assert.match(t.headers['content-type'], /text\/html/);
  assert.match(t.body, /<pre class="tx">baris &lt;satu&gt;\nbaris dua<\/pre>/);
});
