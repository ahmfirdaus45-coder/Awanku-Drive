// Publikasikan folder (ala Cloudflare Pages / folder link Dropbox):
// - Situs web: folder berisi index.html jadi situs di awanku-drive.vercel.app/w/<token>/
// - Halaman folder: siapa pun yang punya link bisa menjelajah dan mengunduh isi folder
// File disalin ke channel bot bagikan (tanpa unggah ulang), daftar isinya disimpan di sana juga.
// "Perbarui" hanya menyalin file yang berubah, alamatnya tetap sama. Lihat server/site.js dan api/site.js.
import * as tg from './tg.js';
import { transferKey, serverBase } from './pindah.js';
import { shareCfg, copy, sendOut, ext, pwTag, pwField, readPw } from './sharelink.js';
import { botChatId } from '../server/sharelink.js';
import { encodeSite, SITE_SIG, SITE_MAX_FILE, SITE_MAX_FILES, planPublish, pickFiles } from '../server/site.js';
import { esc, ic, fmt } from './ui.js';

const LIST = 'awk_sites';
const rd = () => { try { return JSON.parse(localStorage.getItem(LIST)) || []; } catch { return []; } };
const wr = (L) => { try { localStorage.setItem(LIST, JSON.stringify(L)); } catch {} };
/** Semua situs/halaman folder aktif: [{ fid, n, md, key, c, m, files, url, at, up }] */
export const siteList = () => rd().sort((a, b) => (b.up || 0) - (a.up || 0));
export const siteOf = (folderId) => rd().find((r) => r.fid === folderId) || null;
const save = (rec) => wr([...rd().filter((r) => r.fid !== rec.fid), rec]);
const forget = (fid) => wr(rd().filter((r) => r.fid !== fid));

async function sign(payload, key) {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(SITE_SIG(payload))));
  let s = '';
  for (const b of mac) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '').slice(0, 27);
}

async function fetchIds(c, ids, fw) {
  const r = await fetch(`${serverBase}/api/site?act=ids`, {
    method: 'POST',
    headers: { 'X-Awk-Key': transferKey(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ c, ids, fw }),
  });
  const j = await r.json().catch(() => ({}));
  if (r.status === 404) throw new Error('Server belum punya fitur situs. Tunggu Vercel selesai memperbarui.');
  if (!r.ok) {
    throw new Error(j.error === 'kunci_salah' ? 'Kunci pemindahan di app ini beda dengan AWK_TRANSFER_KEY di Vercel.'
      : j.error === 'bot_belum_diatur' ? 'Token bot belum dipasang di Vercel (AWK_SHARE_BOT_TOKEN).'
        : j.error === 'kunci_belum_diatur' ? 'AWK_TRANSFER_KEY belum dipasang di Vercel.' : `Server menolak (${r.status}).`);
  }
  return j.fid || {};
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Terbitkan atau perbarui. files: [{ id, path, s, e }] (sudah disaring yang bisa).
 * onStep(teks) untuk progres. Hasil: rekaman situs.
 */
export async function publish(folder, files, md, prev, onStep = () => {}, pw = '') {
  const key = prev?.key || shareCfg().bot;
  if (!key) throw new Error('Channel bot bagikan belum dipilih.');
  if (!transferKey()) throw new Error('Kunci pemindahan belum ada. Atur dulu di Tambah dari link > Pengaturan server.');
  const c = botChatId(key.split(':')[0]);
  const list = pickFiles(files).slice(0, SITE_MAX_FILES);
  if (!list.length) throw new Error('Tidak ada file yang bisa dipublikasikan di folder ini.');
  const plan = planPublish(list, prev?.files || {});
  const map = { ...plan.keep };
  const fresh = [];
  try {
    let i = 0;
    for (const f of plan.send) {
      onStep(`Menyalin file ${++i} dari ${plan.send.length}…`);
      const sent = await tg.shareTo(f.id, key);
      map[f.id] = { msgId: sent[0].msgId, s: f.s, e: f.e || 0, path: f.path };
      fresh.push(sent[0].msgId);
    }
    // file_id versi bot untuk salinan baru (kabar ke bot kadang telat sebentar: coba beberapa kali)
    for (let round = 0; round < 4; round++) {
      const need = Object.values(map).filter((v) => !v.fid).map((v) => v.msgId);
      if (!need.length) break;
      onStep('Menyiapkan alamat file…');
      if (round) await wait(1500 * round);
      for (let k = 0; k < need.length; k += 400) {
        const got = await fetchIds(c, need.slice(k, k + 400), round >= 2 ? 15 : 0);
        for (const v of Object.values(map)) if (got[v.msgId]) v.fid = got[v.msgId];
      }
    }
    const miss = Object.entries(map).filter(([, v]) => !v.fid);
    for (const [id, v] of miss) { plan.drop.push(v.msgId); delete map[id]; }
    if (!Object.keys(map).length) throw new Error('Server belum bisa membaca file dari channel bot. Pastikan bot masih admin di channel itu.');
    onStep('Menyimpan daftar isi…');
    const man = { v: 1, n: folder.n, md, at: Date.now(), f: {} };
    for (const v of Object.values(map)) man.f[v.path] = [v.fid, v.s];
    const m = await tg.publishManifest(key, JSON.stringify(man), prev?.m || 0);
    if (prev?.m && m !== prev.m) plan.drop.push(prev.m);
    if (plan.drop.length) tg.unshare(key, plan.drop).catch(() => {});
    // Sandi: tag-nya ikut isi alamat (sandi sendiri tidak disimpan). Saat diperbarui, sandi lama tetap dipakai.
    const p = prev ? prev.p || '' : pw ? await pwTag(pw) : '';
    const payload = encodeSite({ c, m, p });
    const url = `${serverBase}/w/${payload}.${await sign(payload, transferKey())}/`;
    const rec = { fid: folder.id, n: folder.n, md, key, c, m, files: map, url, at: prev?.at || Date.now(), up: Date.now(), miss: miss.length, ...(p ? { p } : {}) };
    save(rec);
    return rec;
  } catch (e) {
    if (fresh.length) tg.unshare(key, fresh).catch(() => {});
    throw e;
  }
}

export async function unpublish(rec) {
  const ids = [rec.m, ...Object.values(rec.files || {}).map((v) => v.msgId)].filter(Boolean);
  try {
    for (let i = 0; i < ids.length; i += 100) await tg.unshare(rec.key, ids.slice(i, i + 100));
  } catch (e) {
    if (!/CHANNEL_PRIVATE|CHANNEL_INVALID|CHAT_ID_INVALID|PEER_ID_INVALID|MESSAGE_ID_INVALID/.test(String(e?.errorMessage || e?.message || e))) throw e;
  }
  forget(rec.fid);
}

const ago = (t) => {
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 1) return 'baru saja';
  if (m < 60) return `${m} menit lalu`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} jam lalu`;
  return new Date(t).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' });
};

/**
 * Dialog publikasikan folder.
 * folder: item folder. all: [{ id, path, s, e, ok, why }] semua file di dalamnya.
 * h: { ov, showOv, close, toast, confirm, settings }
 */
export function openSite(folder, all, h) {
  const { ov, showOv, toast } = h;
  let md = siteOf(folder.id)?.md || (all.some((f) => /^index\.html?$/i.test(f.path)) ? 'site' : 'list');
  let busy = '';
  let pwv = ''; // sandi halaman (opsional, tidak disimpan)
  const tok = `site${Date.now()}${Math.random()}`; // dialog folder lain tidak ikut tertimpa
  const paint = () => {
    ov.dataset.dlg = tok;
    const rec = siteOf(folder.id);
    const cfg = shareCfg();
    const ok = all.filter((f) => f.ok);
    const skip = all.length - ok.length;
    const big = all.filter((f) => !f.ok && f.why === 'big').length;
    const hasIndex = ok.some((f) => /^index\.html?$/i.test(f.path));
    const ready = !!cfg.bot && !!transferKey();
    const bytes = ok.reduce((a, f) => a + (f.s || 0), 0);
    ov.className = 'ov c';
    ov.innerHTML = `<div class="dlg shr site" role="dialog" aria-modal="true" aria-label="Publikasikan folder">
      <div class="ph"><h3>Publikasikan folder</h3><button class="x" data-a="x" aria-label="Tutup">${ic('close')}</button></div>
      <p class="sn"><b>${esc(folder.n)}</b> · ${ok.length} file · ${esc(fmt(bytes))}</p>
      ${busy ? `<div class="sbusy"><span class="spin"></span>${esc(busy)}</div>` : rec ? `
        <div class="sdone">
          <p>${rec.p ? `${rec.md === 'site' ? 'Situs' : 'Halaman folder'} aktif dan bersandi. Yang membuka alamat ini perlu sandinya.` : rec.md === 'site' ? 'Situs aktif. Siapa pun yang punya alamat ini bisa membukanya.' : 'Halaman folder aktif. Siapa pun yang punya link bisa melihat dan mengunduh isinya.'}</p>
          <div class="slink"><input readonly value="${esc(rec.url)}" aria-label="Alamat"><button class="btn" data-a="cp">Salin</button></div>
          <div class="srowb"><button class="btn p" data-a="send">${ic('link')}Kirim link</button><button class="btn" data-a="open">Buka</button></div>
          <div class="sstat"><span><b>${Object.keys(rec.files || {}).length}</b>file</span><span><b>${esc(ago(rec.up))}</b>diperbarui</span><span><b>${rec.md === 'site' ? 'Situs' : 'Folder'}</b>${rec.p ? 'bersandi' : 'mode'}</span></div>
          ${rec.miss ? `<p class="swarn">${ic('warn')}<span>${rec.miss} file belum bisa dibaca server dan tidak ikut. Ketuk Perbarui untuk mencoba lagi.</span></p>` : ''}
          <p class="sm">Ubah atau tambah file di folder ini, lalu ketuk Perbarui. Hanya file yang berubah yang disalin, alamat${rec.p ? ' dan sandinya' : 'nya'} tetap sama.${rec.p ? ' Untuk mengganti sandi, berhenti publikasikan lalu terbitkan lagi dengan sandi baru.' : ''} Halaman bisa telat sampai 2 menit karena disimpan sebentar di jaringan server (CDN).</p>
          <div class="srowb"><button class="btn" data-a="up" ${ready ? '' : 'disabled'}>${ic('restore')}Perbarui isi</button><button class="btn bad" data-a="stop">Berhenti publikasikan</button></div>
        </div>` : `
        <div class="ssec">Pilih jenis</div>
        <button class="sopt${md === 'site' ? ' on' : ''}" data-md="site" aria-pressed="${md === 'site'}">
          <span class="sk">${ic('globe')}</span>
          <span class="st"><b>Situs web</b><small>${hasIndex ? 'index.html ditemukan. Folder ini jadi situs dengan alamatnya sendiri, seperti Cloudflare Pages.' : 'Butuh file index.html di folder ini sebagai halaman depan.'}</small></span>
        </button>
        <button class="sopt${md === 'list' ? ' on' : ''}" data-md="list" aria-pressed="${md === 'list'}">
          <span class="sk pub">${ic('folder')}</span>
          <span class="st"><b>Halaman folder</b><small>Siapa pun yang punya link bisa menjelajah subfolder dan mengunduh file, tanpa akun.</small></span>
        </button>
        ${skip ? `<p class="swarn">${ic('warn')}<span>${skip} file tidak ikut${big ? ` (${big} lebih dari 20 MB, batas file lewat bot Telegram)` : ''}.</span></p>` : ''}
        ${ready ? '' : `<p class="swarn">${ic('warn')}<span>Butuh link privat lewat bot dulu (bot + channel privat + kunci pemindahan).</span></p><button class="lnk" data-a="set">Atur bot bagikan</button>`}
        ${md === 'list' ? `${pwField(pwv)}
        <p class="sm">Isi sandi kalau halaman ini cuma untuk orang tertentu. Sandinya tidak disimpan di mana pun, jadi catat sendiri.</p>` : ''}
        <p class="sm">Isi folder disalin ke channel bot bagikan (tidak diunggah ulang). File di Drive tidak berubah. Halaman situs berjalan terpisah dari aplikasi, jadi tidak bisa membaca data Drive-mu.</p>
        <div class="srowb"><button class="btn p" data-a="go" ${ready && ok.length && (md === 'list' || hasIndex) ? '' : 'disabled'}>${ic('globe')}Terbitkan</button></div>`}
    </div>`;
    showOv();
    const q = (s) => ov.querySelector(s);
    q('[data-a="x"]').onclick = h.close;
    ov.querySelectorAll('[data-md]').forEach((b) => (b.onclick = () => { md = b.dataset.md; paint(); }));
    if (q('[data-a="set"]')) q('[data-a="set"]').onclick = () => h.settings();
    if (q('[data-a="cp"]')) q('[data-a="cp"]').onclick = () => copy(rec.url, toast);
    if (q('[data-a="send"]')) q('[data-a="send"]').onclick = () => sendOut(rec.url, folder.n, toast);
    if (q('[data-a="open"]')) q('[data-a="open"]').onclick = () => ext(rec.url);
    const pwi = q('[data-a="pw"]');
    if (pwi) pwi.oninput = () => { pwv = pwi.value; };
    if (q('[data-a="go"]')) q('[data-a="go"]').onclick = () => run(null);
    if (q('[data-a="up"]')) q('[data-a="up"]').onclick = () => run(rec);
    if (q('[data-a="stop"]')) q('[data-a="stop"]').onclick = () => {
      const go = async () => {
        busy = 'Menghentikan…';
        paint();
        try { await unpublish(rec); toast('Folder tidak dipublikasikan lagi. File di Drive tetap aman.'); } catch (e) { toast(`Gagal menghentikan: ${tg.errText(e)}`); }
        busy = '';
        if (live()) paint();
      };
      // Aset situs (gambar, skrip) disimpan CDN sampai ~11 menit (+5 menit di browser); isi halaman folder ~2 menit (s-maxage + stale)
      h.confirm('Berhenti publikasikan?', `Alamat ini berhenti bisa dibuka paling lama ${rec.md === 'site' ? '15 menit (gambar dan skrip situs masih tersimpan sebentar di jaringan server)' : '2 menit'}. File di Drive tetap aman.`, 'Hentikan', go);
    };
  };
  const live = () => ov.dataset.dlg === tok && !!ov.querySelector('.shr.site');
  async function run(prev) {
    // Situs web berjalan terkunci (sandbox) di browser, jadi cookie sandinya tidak terkirim untuk skrip & gambarnya:
    // sandi hanya untuk Halaman folder
    const pw = prev || md !== 'list' ? '' : readPw(pwv, toast);
    if (pw == null) return;
    busy = prev ? 'Memeriksa perubahan…' : 'Menyiapkan…';
    paint();
    try {
      const rec = await publish(folder, all.filter((f) => f.ok), prev?.md || md, prev, (t) => { busy = t; if (live()) paint(); }, pw);
      pwv = '';
      toast(prev ? 'Isi diperbarui' : rec.md === 'site' ? 'Situs sudah terbit' : 'Halaman folder sudah terbit');
    } catch (e) {
      console.error(e);
      toast(`Gagal menerbitkan: ${tg.errText(e)}`);
    }
    busy = '';
    if (live()) paint();
  }
  paint();
}

/** Ringkasan untuk Pengaturan. */
export const siteSummary = () => { const n = rd().length; return n ? `${n} situs/folder aktif` : ''; };
export const SITE_LIMIT = SITE_MAX_FILE;
