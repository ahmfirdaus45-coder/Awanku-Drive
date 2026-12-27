// Bagikan link: dua pilihan.
// - Channel publik: file dikirim ulang ke channel publik milik pengguna, link t.me. Tanpa batas ukuran,
//   tapi semua isi channel itu bisa dilihat siapa saja.
// - Link privat lewat bot: file dikirim ulang ke channel privat tempat bot jadi admin. Link ke Vercel
//   (awanku-drive.vercel.app/s/...) yang ditandatangani kunci pemindahan app. Maks 20 MB.
// Berhenti membagikan = salinan di channel itu dihapus. File di Drive tidak pernah tersentuh.
import { Capacitor, registerPlugin } from '@capacitor/core';
import * as tg from './tg.js';
import { transferKey, serverBase } from './pindah.js';
import { encodePayload, sigText, sigEncode, botChatId, BOT_MAX, EXPIRY, expiryAt, expired, longExpired } from '../server/sharelink.js';
import { esc, ic, fmt } from './ui.js';
import { normPw, pwText, PW_LEN, PW_MIN } from '../server/pwlink.js';
import './sharelink.css';

const native = Capacitor.isNativePlatform();
const Opener = native ? registerPlugin('Opener') : null;
const CFG = 'awk_share_cfg';
const LIST = 'awk_shares';
const ENV_URL = 'https://vercel.com/ani-drive/awanku-drive/settings/environment-variables';
const BOTFATHER = 'https://t.me/BotFather';
const CH_HELP = 'https://telegram.org/faq_channels';

const rd = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) || d; } catch { return d; } };
const wr = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
export const shareCfg = () => rd(CFG, {});
const setCfg = (p) => wr(CFG, { ...shareCfg(), ...p });
/** Semua link aktif, terbaru dulu: [{ id, n, s, kind: 'bot'|'pub', key, ids, url, at }] */
export const shareList = () => rd(LIST, []).sort((a, b) => (b.at || 0) - (a.at || 0));
const sharesOf = (id) => shareList().filter((r) => r.id === id);
const keep = (L) => wr(LIST, L);

export async function signLink(payload, key) {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(sigText(payload))));
  return sigEncode(mac);
}

/** Tag sandi untuk isi link (HMAC dengan kunci pemindahan, sama seperti di server). Sandi tidak disimpan. */
export async function pwTag(pw) {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(transferKey()), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(pwText(pw))));
  return sigEncode(mac).slice(0, PW_LEN);
}
/** Kotak isian sandi opsional (dipakai juga dialog publikasikan folder). */
export const pwField = (val = '') => `<label class="sexp spw">${ic('lock')}<span>Sandi <small>(opsional)</small></span><input type="password" data-a="pw" value="${esc(val)}" autocomplete="new-password" placeholder="Tanpa sandi" aria-label="Sandi link (opsional)" maxlength="128"></label>`;
/** Sandi dari kotak isian: '' (tanpa sandi), atau null kalau terlalu pendek (sudah diberi tahu). */
export function readPw(val, toast) {
  const pw = normPw(val);
  if (pw && pw.length < PW_MIN) { toast(`Sandi minimal ${PW_MIN} karakter`); return null; }
  return pw;
}

export function shareSummary() {
  // Link privat yang sudah kedaluwarsa tidak dihitung aktif (tidak bisa dibuka lagi)
  const n = shareList().filter((r) => !expired(r)).length;
  sweepExpired();
  const c = shareCfg();
  if (n) return `${n} link aktif`;
  if (c.bot || c.pub) return 'Siap membagikan link';
  return 'Atur channel publik atau bot untuk link';
}

export const ext = (url) => {
  if (native) return Opener.openUrl({ url }).catch(() => {});
  window.open(url, '_blank', 'noopener');
};
export async function copy(text, toast) {
  try { await navigator.clipboard.writeText(text); toast('Link disalin'); } catch {
    const t = Object.assign(document.createElement('textarea'), { value: text });
    document.body.appendChild(t); t.select();
    try { document.execCommand('copy'); toast('Link disalin'); } catch { toast('Gagal menyalin link'); }
    t.remove();
  }
}
export async function sendOut(text, title, toast) {
  if (native) { try { await Opener.shareText({ text, title }); return; } catch {} }
  if (navigator.share) { try { await navigator.share({ title, url: text }); return; } catch (e) { if (e?.name === 'AbortError') return; } }
  copy(text, toast);
}

// Channel bagikan sudah dihapus atau ditinggalkan: tidak ada lagi yang bisa dibagikan dari sana
const GONE = /CHANNEL_PRIVATE|CHANNEL_INVALID|CHAT_ID_INVALID|PEER_ID_INVALID|CHANNEL_NOT_FOUND|MESSAGE_ID_INVALID/;

async function stopShare(rec) {
  try {
    await tg.unshare(rec.key, rec.ids);
  } catch (e) {
    // Dulu link seperti ini tidak pernah hilang dari "Link aktif" dan Berhenti bagikan selalu gagal
    if (!GONE.test(String(e?.errorMessage || e?.message || e))) throw e;
  }
  keep(shareList().filter((r) => !(r.id === rec.id && r.kind === rec.kind && r.at === rec.at)));
}

// Link privat yang kedaluwarsa lebih dari sehari: salinannya di channel bot dihapus diam-diam dan
// catatannya dibuang. Jalan di belakang (tidak menahan tampilan), paling sering tiap 10 menit.
let sweeping = null; // daftar yang menunggu hasil pembersihan yang sedang jalan
let sweptAt = 0;
function sweepExpired(after) {
  if (sweeping) { if (after) sweeping.push(after); return; }
  const now = Date.now();
  if (now - sweptAt < 10 * 60 * 1000) return;
  const old = shareList().filter((r) => r.kind === 'bot' && longExpired(r, now));
  if (!old.length) return;
  sweptAt = now;
  const wait = (sweeping = after ? [after] : []);
  (async () => {
    let n = 0;
    for (const r of old) {
      try { await stopShare(r); n++; } catch (e) { console.warn('bersihkan link kedaluwarsa', r.n, e); }
    }
    sweeping = null;
    if (n) for (const f of wait) { try { f(); } catch (e) { console.warn(e); } }
  })().catch((e) => { sweeping = null; console.warn(e); });
}

/** File dihapus permanen: link bagikannya ikut dihentikan (salinan di channel bagikan dihapus). */
export async function stopSharesOf(ids) {
  const want = new Set(ids);
  let n = 0;
  for (const rec of shareList()) {
    if (!want.has(rec.id)) continue;
    try { await stopShare(rec); n++; } catch (e) { console.warn('hentikan link', rec.n, e); }
  }
  return n;
}

async function botStatus() {
  try {
    const r = await fetch(`${serverBase}/api/share?cek=1`, { headers: { 'X-Awk-Key': transferKey() } });
    const j = await r.json().catch(() => ({}));
    if (r.status === 404) return { err: 'Server belum punya fitur link bot. Tunggu Vercel selesai memperbarui.' };
    if (!r.ok) return { err: j.error === 'kunci_salah' ? 'Kunci pemindahan di app ini beda dengan AWK_TRANSFER_KEY di Vercel.' : j.error === 'kunci_belum_diatur' ? 'AWK_TRANSFER_KEY belum dipasang di Vercel (lihat Pengaturan server di Tambah dari link).' : `Server menolak (${r.status}).` };
    if (j.botError) return { err: 'Token bot di Vercel ditolak Telegram. Cek lagi AWK_SHARE_BOT_TOKEN.' };
    return { bot: j.bot || null };
  } catch {
    return { err: 'Server Vercel tidak bisa dihubungi. Cek internet.' };
  }
}

const untilText = (x) => new Date(x).toLocaleString('id-ID', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const recRow = (r) => `<div class="srow${expired(r) ? ' exp' : ''}"><span class="sk ${r.kind}">${ic(r.kind === 'bot' ? 'lock' : 'link')}</span>
  <span class="st"><b>${esc(r.n)}</b><small>${r.kind === 'bot' ? 'Link privat' : 'Channel publik'}${r.pw ? ' · bersandi' : ''} · ${esc(fmt(r.s || 0))}${r.x ? (expired(r) ? ' · sudah kedaluwarsa' : ` · berlaku sampai ${esc(untilText(r.x))}`) : ''}</small></span>
  ${expired(r) ? '<span class="sxp">Kedaluwarsa</span>' : `<button class="ib" data-cp="${esc(r.at)}" aria-label="Salin link ${esc(r.n)}">${ic('copy')}</button>`}
  <button class="ib" data-stop="${esc(r.at)}" aria-label="Berhenti bagikan ${esc(r.n)}">${ic('close')}</button></div>`;

/**
 * Dialog bagikan untuk satu file.
 * h: { ov, showOv, close, toast, confirm, settings }
 */
export function openShare(it, h) {
  const { ov, showOv, toast } = h;
  let busy = '';
  let done = null; // rekaman yang baru dibuat
  let exp = ''; // masa berlaku link privat (kosong = selamanya)
  let pwv = ''; // sandi link privat (tidak disimpan; hanya tag-nya yang masuk ke link)
  // Penanda dialog ini: hasil yang selesai belakangan tidak boleh menimpa dialog lain (pengaturan, publikasi, file lain)
  const tok = `shr${Date.now()}${Math.random()}`;
  const live = () => ov.dataset.dlg === tok && !!ov.querySelector('.shr');
  const paint = () => {
    ov.dataset.dlg = tok;
    const cfg = shareCfg();
    const cur = sharesOf(it.id);
    const tooBig = (it.s || 0) > BOT_MAX || (it.pieces || 1) > 1;
    const show = done || null;
    ov.className = 'ov c';
    ov.innerHTML = `<div class="dlg shr" role="dialog" aria-modal="true" aria-label="Bagikan link">
      <div class="ph"><h3>Bagikan link</h3><button class="x" data-a="x" aria-label="Tutup">${ic('close')}</button></div>
      <p class="sn"><b>${esc(it.n)}</b> · ${esc(fmt(it.s || 0))}</p>
      ${busy ? `<div class="sbusy"><span class="spin"></span>${esc(busy)}</div>` : show ? `
        <div class="sdone"><p>${show.kind === 'bot' ? (show.pw ? 'Link privat bersandi siap. Yang membuka link perlu sandi yang barusan kamu buat. Sandinya tidak disimpan, jadi ingat atau catat sendiri.' : 'Link privat siap. Siapa pun yang punya link ini bisa membuka filenya.') : 'File sudah ada di channel publik. Siapa pun bisa melihatnya.'}</p>
          ${show.x ? `<p class="sm">Link ini berhenti bekerja ${esc(untilText(show.x))}.</p>` : ''}
          ${show.url.map((u, i) => `<div class="slink"><input readonly value="${esc(u)}" aria-label="Link ${i + 1}"><button class="btn" data-cpu="${i}">Salin</button></div>`).join('')}
          <div class="srowb"><button class="btn p" data-a="send">${ic('link')}Kirim link</button><button class="btn" data-a="openl">Buka</button></div>
        </div>` : `
        ${cur.length ? `<div class="ssec">Sudah dibagikan</div>${cur.map(recRow).join('')}` : ''}
        <div class="ssec">Pilih cara membagikan</div>
        <label class="sexp">${ic('clock')}<span>Link privat berlaku</span><select data-a="exp" aria-label="Masa berlaku link privat">${EXPIRY.map(([k, t]) => `<option value="${k}"${k === exp ? ' selected' : ''}>${t}</option>`).join('')}</select></label>
        ${pwField(pwv)}
        <button class="sopt" data-a="bot" ${tooBig || !cfg.bot ? 'aria-disabled="true"' : ''}>
          <span class="sk bot">${ic('lock')}</span>
          <span class="st"><b>Link privat lewat bot</b><small>${tooBig ? 'File ini lebih dari 20 MB. Link bot cuma bisa sampai 20 MB, pakai channel publik.' : cfg.bot ? `Cuma yang punya link yang bisa buka. Maks 20 MB. Channel: ${esc(cfg.botTitle || '')}` : 'Belum diatur. Ketuk untuk mengatur bot.'}</small></span>
        </button>
        <button class="sopt" data-a="pub">
          <span class="sk pub">${ic('link')}</span>
          <span class="st"><b>Channel publik</b><small>${cfg.pub ? `Tanpa batas ukuran. Semua isi @${esc(cfg.pubUser || '')} bisa dilihat siapa saja.` : 'Belum diatur. Ketuk untuk memilih channel publik.'}</small></span>
        </button>
        <p class="swarn">${ic('warn')}<span>Channel publik terbuka untuk semua orang, termasuk mesin pencari Telegram. Jangan bagikan file pribadi lewat sana.</span></p>
        <button class="lnk" data-a="set">Pengaturan bagikan link</button>`}
    </div>`;
    showOv();
    const q = (s) => ov.querySelector(s);
    q('[data-a="x"]').onclick = h.close;
    ov.querySelectorAll('[data-cpu]').forEach((b) => (b.onclick = () => copy(show.url[+b.dataset.cpu], toast)));
    if (q('[data-a="send"]')) q('[data-a="send"]').onclick = () => sendOut(show.url.join('\n'), it.n, toast);
    if (q('[data-a="openl"]')) q('[data-a="openl"]').onclick = () => ext(show.url[0]);
    if (q('[data-a="set"]')) q('[data-a="set"]').onclick = () => h.settings();
    ov.querySelectorAll('[data-cp]').forEach((b) => (b.onclick = () => { const r = cur.find((x) => String(x.at) === b.dataset.cp); if (r) copy(r.url.join('\n'), toast); }));
    ov.querySelectorAll('[data-stop]').forEach((b) => (b.onclick = () => {
      const r = cur.find((x) => String(x.at) === b.dataset.stop);
      if (r) askStop(r, h, paint);
    }));
    const ex = q('[data-a="exp"]');
    if (ex) ex.onchange = () => { exp = ex.value; };
    const pwi = q('[data-a="pw"]');
    if (pwi) pwi.oninput = () => { pwv = pwi.value; };
    const bot = q('[data-a="bot"]');
    if (bot) bot.onclick = () => {
      if (tooBig) return toast('Link bot cuma bisa sampai 20 MB. Pakai channel publik untuk file ini.');
      if (!shareCfg().bot) return h.settings();
      make('bot');
    };
    const pub = q('[data-a="pub"]');
    if (pub) pub.onclick = () => (shareCfg().pub ? make('pub') : h.settings());
  };
  async function make(kind) {
    const cfg = shareCfg();
    const pw = kind === 'bot' ? readPw(pwv, toast) : '';
    if (pw == null) return;
    if (kind === 'pub' && normPw(pwv)) toast('Channel publik tidak bisa diberi sandi. Pakai link privat lewat bot kalau perlu sandi.');
    const key = kind === 'bot' ? cfg.bot : cfg.pub;
    busy = kind === 'bot' ? 'Membuat link privat…' : 'Mengirim ke channel publik…';
    paint();
    let sent = null;
    try {
      // Tanpa kunci pemindahan link tidak bisa ditandatangani: cek dulu sebelum file dikirim ke channel
      if (kind === 'bot' && !transferKey()) throw new Error('Kunci pemindahan belum ada. Atur dulu di Tambah dari link > Pengaturan server.');
      sent = await tg.shareTo(it.id, key);
      let url;
      let x = 0;
      if (kind === 'bot') {
        x = expiryAt(exp);
        const payload = encodePayload({ c: botChatId(key.split(':')[0]), m: sent[0].msgId, n: it.n, s: it.s || 0, t: it.m || '', x, p: pw ? await pwTag(pw) : '' });
        url = [`${serverBase}/s/${payload}.${await signLink(payload, transferKey())}`];
      } else {
        url = sent.map((x) => `https://t.me/${cfg.pubUser}/${x.msgId}`);
      }
      done = { id: it.id, n: it.n, s: it.s || 0, kind, key, ids: sent.map((y) => y.msgId), url, at: Date.now(), ...(x ? { x } : {}), ...(pw ? { pw: true } : {}) };
      pwv = '';
      keep([...shareList(), done]);
    } catch (e) {
      // Salinan sudah terkirim tapi linknya gagal dibuat: hapus lagi, supaya tidak ada salinan tanpa catatan
      if (sent?.length) tg.unshare(key, sent.map((x) => x.msgId)).catch(() => {});
      toast(`Gagal membagikan: ${tg.errText(e)}`);
    }
    busy = '';
    if (live()) paint();
  }
  paint();
  sweepExpired(() => { if (live() && !busy) paint(); });
}

function askStop(r, h, after) {
  const go = async () => {
    try { await stopShare(r); h.toast('Link dihentikan. File di Drive tetap aman.'); } catch (e) { h.toast(`Gagal menghentikan: ${tg.errText(e)}`); }
    after();
  };
  const t = r.kind === 'bot' ? 'Link ini langsung tidak bisa dibuka lagi.' : 'Pesan file ini dihapus dari channel publik.';
  if (h.confirm) h.confirm('Berhenti membagikan?', `${t} File di Drive tetap aman.`, 'Hentikan', go);
  else if (confirm(`${t} File di Drive tetap aman.`)) go();
}

/**
 * Pengaturan bagikan link + daftar link aktif.
 * h: { ov, showOv, close, toast, confirm, back }
 */
export function openShareSettings(h) {
  const { ov, showOv, toast } = h;
  let chans = null;
  let chErr = '';
  let st = null;
  const a = (href, t) => `<a href="${href}" data-ext="${href}">${esc(t)}</a>`;
  const paint = () => {
    const cfg = shareCfg();
    const L = shareList();
    const pubs = (chans || []).filter((c) => c.username);
    const privs = (chans || []).filter((c) => !c.username);
    const pick = (list, sel, name) => list.length
      ? list.map((c) => `<label class="sch"><input type="radio" name="${name}" value="${esc(c.key)}" ${sel === c.key ? 'checked' : ''}><span><b>${esc(c.title)}</b><small>${c.username ? '@' + esc(c.username) : 'Channel privat'}</small></span></label>`).join('')
      : `<p class="sm">${chans ? 'Belum ada channel yang cocok.' : chErr ? esc(chErr) : 'Memuat channel…'}</p>`;
    ov.className = 'ov c';
    ov.innerHTML = `<div class="dlg shr set" aria-label="Pengaturan bagikan link">
      <div class="ph"><h3>Bagikan link</h3><button class="x" data-a="x" aria-label="Tutup">${ic('close')}</button></div>
      <div class="ssec">Link aktif</div>
      ${L.length ? L.map(recRow).join('') : '<p class="sm">Belum ada file yang dibagikan. Buka menu titik tiga di sebuah file lalu pilih "Bagikan link".</p>'}

      <div class="ssec">Channel publik</div>
      <div class="pstep"><p>Buat channel di Telegram (Channel Baru, pilih Publik, beri nama link) lalu pilih di sini. Panduan: ${a(CH_HELP, 'telegram.org/faq_channels')}</p>
        <p class="swarn">${ic('warn')}<span>Semua isi channel publik bisa dilihat siapa saja. Pakai channel khusus untuk berbagi, jangan channel pribadi.</span></p>
        <div class="schs">${pick(pubs, cfg.pub, 'pub')}</div>
        ${cfg.pub ? '<button class="lnk" data-a="unpub">Lepas channel publik</button>' : ''}
      </div>

      <div class="ssec">Link privat lewat bot</div>
      <div class="pstep">
        <ol>
          <li>Buka ${a(BOTFATHER, '@BotFather')}, kirim <code>/newbot</code>, ikuti langkahnya. BotFather memberi token bot.</li>
          <li>Buka ${a(ENV_URL, 'Vercel awanku-drive, Environment Variables')}, tambah <code>AWK_SHARE_BOT_TOKEN</code> berisi token itu, simpan, lalu Redeploy. Tempel token langsung di Vercel saja, jangan kirim ke siapa pun.</li>
          <li>Di Telegram buat channel <b>privat</b> baru, lalu tambahkan bot itu sebagai admin (izin kirim dan hapus pesan).</li>
          <li>Pilih channel privat itu di bawah.</li>
        </ol>
        <p class="sm sst">${st ? (st.err ? esc(st.err) : st.bot ? `Bot tersambung: @${esc(st.bot)}` : 'Token bot belum dipasang di Vercel.') : 'Memeriksa server…'}</p>
        <div class="schs">${pick(privs, cfg.bot, 'bot')}</div>
        ${cfg.bot ? '<button class="lnk" data-a="unbot">Lepas channel bot</button>' : ''}
        <p class="sm">Link bot cuma untuk file sampai 20 MB (batas Telegram untuk bot).</p>
      </div>
      <div class="srowb">${h.back ? '<button class="btn" data-a="back">Kembali</button>' : ''}<button class="btn" data-a="reload">Muat ulang channel</button></div>
    </div>`;
    showOv();
    const q = (s) => ov.querySelector(s);
    q('[data-a="x"]').onclick = h.close;
    if (q('[data-a="back"]')) q('[data-a="back"]').onclick = h.back;
    q('[data-a="reload"]').onclick = () => { chans = null; chErr = ''; paint(); load(); };
    ov.querySelectorAll('[data-ext]').forEach((el) => (el.onclick = (e) => { e.preventDefault(); ext(el.dataset.ext); }));
    ov.querySelectorAll('input[name="pub"]').forEach((r) => (r.onchange = () => {
      const c = chans.find((x) => x.key === r.value);
      setCfg({ pub: c.key, pubTitle: c.title, pubUser: c.username });
      toast(`Channel publik: @${c.username}`);
      paint();
    }));
    ov.querySelectorAll('input[name="bot"]').forEach((r) => (r.onchange = () => {
      const c = chans.find((x) => x.key === r.value);
      setCfg({ bot: c.key, botTitle: c.title });
      toast(`Channel bot: ${c.title}. Pastikan bot sudah jadi admin di sana.`);
      paint();
    }));
    if (q('[data-a="unpub"]')) q('[data-a="unpub"]').onclick = () => { setCfg({ pub: '', pubTitle: '', pubUser: '' }); paint(); };
    if (q('[data-a="unbot"]')) q('[data-a="unbot"]').onclick = () => { setCfg({ bot: '', botTitle: '' }); paint(); };
    ov.querySelectorAll('[data-cp]').forEach((b) => (b.onclick = () => { const r = L.find((x) => String(x.at) === b.dataset.cp); if (r) copy(r.url.join('\n'), toast); }));
    ov.querySelectorAll('[data-stop]').forEach((b) => (b.onclick = () => { const r = L.find((x) => String(x.at) === b.dataset.stop); if (r) askStop(r, h, paint); }));
  };
  const live = () => !!ov.querySelector('.shr.set');
  async function load() {
    try { chans = await tg.shareChannels(); } catch (e) { chErr = `Gagal memuat channel: ${tg.errText(e)}`; }
    if (live()) paint();
  }
  paint();
  load();
  sweepExpired(() => { if (live()) paint(); });
  botStatus().then((r) => { st = r; if (live()) paint(); });
}
