// Layar "Pindah dari link": tempel link, server (GitHub Actions) yang mengunduh lalu mengunggah ke Drive.
// HP cuma mengirim daftar link. Prosesnya tetap jalan walau aplikasi ditutup atau HP mati.
import { Capacitor, CapacitorHttp, registerPlugin } from '@capacitor/core';
import { remote, errText } from './tg.js';
import { get as savedGet } from './session.js';
import { splitLinks, classify, takeBatch, acefileFromHtml } from '../server/links.js';
import { jobView, etaText, overdueWait } from './jobs.js';
import { subView } from './substatus.js';
import { hardsubTitles, hardsubText } from './hardlist.js';
import { syncCfg, savedKey, saveCfg } from './cfgsync.js';
import { esc, ic, fmt } from './ui.js';
import { onAppBack } from './appback.js';
import { readStep, saveStep, clearStep, HELPER_STEP } from './loginstep.js';
import './pindah.css';

const native = Capacitor.isNativePlatform();
const Opener = native ? registerPlugin('Opener') : null;
const openOut = (url) => (native ? Opener.openUrl({ url }).catch(() => window.open(url, '_blank')) : window.open(url, '_blank', 'noopener'));
/** Jalankan `fn` untuk semua isi `list`, paling banyak `n` sekaligus (20 permintaan serempak bisa ditolak situsnya). */
async function mapLimit(list, n, fn) {
  const out = [];
  let next = 0;
  await Promise.all(Array.from({ length: n }, async () => { while (next < list.length) { const i = next++; out[i] = await fn(list[i]); } }));
  return out;
}

/**
 * Acefile menahan server pemindahan dengan pemeriksaan anti-bot, tapi halamannya terbuka biasa dari HP.
 * Jadi di HP link Acefile dibuka dulu untuk mengambil file Google Drive di baliknya, lalu link Drive itu yang dikirim.
 * Kalau tidak bisa (web, atau HP juga ditahan), link Acefile dikirim apa adanya dan server memberi alasannya.
 */
async function acefileViaHp(u) {
  const c = classify(u);
  if (!native || c?.kind !== 'acefile') return u;
  try {
    let id = '';
    const num = /\/f\/(\d+)/.exec(c.url)?.[1];
    // Halaman Acefile sering sudah 404 padahal file Drive-nya masih hidup, jadi nomornya ditanya langsung lebih dulu
    if (num) {
      const j = await CapacitorHttp.get({ url: `https://acefile.co/service/resource_check/${num}/`, headers: { 'X-Requested-With': 'XMLHttpRequest', Referer: c.url }, responseType: 'json', connectTimeout: 15000, readTimeout: 20000 }).catch(() => null);
      const d = typeof j?.data === 'string' ? (() => { try { return JSON.parse(j.data); } catch { return null; } })() : j?.data;
      if (typeof d?.data === 'string' && /^[\w-]{10,}$/.test(d.data)) id = d.data;
    }
    if (!id) {
      const r = await CapacitorHttp.get({ url: c.url, responseType: 'text', connectTimeout: 15000, readTimeout: 20000 });
      id = acefileFromHtml(typeof r.data === 'string' ? r.data : '');
    }
    return id ? `https://drive.google.com/file/d/${id}/view#ace=1` : u; // #ace: server tahu asalnya dari Acefile
  } catch {
    return u;
  }
}
const BASE = (import.meta.env.VITE_UPDATE_URL || 'https://awanku-drive.vercel.app').replace(/\/+$/, '');
const KEY = 'awk_tkey';
const LS = {
  get: (k) => { try { return localStorage.getItem(k) || ''; } catch { return ''; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch {} },
};
const ERR = {
  kunci_belum_diatur: 'Kunci pemindahan belum dipasang di Vercel (AWK_TRANSFER_KEY).',
  kunci_salah: 'Kunci di app ini beda dengan AWK_TRANSFER_KEY di Vercel.',
  token_belum_diatur: 'Token GitHub belum dipasang di Vercel.',
  izin_token: 'Token GitHub di Vercel belum punya izin Actions dan Secrets (Read and write).',
  github_sibuk: 'GitHub sedang membatasi permintaan. Coba lagi beberapa menit lagi.',
  tidak_ditemukan: 'Workflow pemindahan belum ada di GitHub.',
  sesi_tidak_valid: 'Login server tidak valid. Coba sambungkan lagi.',
  kunci_google_tidak_valid: 'Kunci Google API tidak valid.',
  google_belum_diatur: 'GOOGLE_CLIENT_ID dan GOOGLE_CLIENT_SECRET belum dipasang di Vercel.',
};
const eText = (e) => ERR[e?.code] || (e?.code === 'jaringan' ? 'Server Vercel tidak bisa dihubungi. Cek internet.' : errText(e));

function newKey() {
  const b = crypto.getRandomValues(new Uint8Array(24));
  return 'awk_' + btoa(String.fromCharCode(...b)).replace(/[+/=]/g, (c) => ({ '+': '-', '/': '_', '=': '' }[c]));
}
const NET = /connect|network|timeout|waktu habis|disconnect|socket/i;
const key = () => LS.get(KEY) || (LS.set(KEY, newKey()), LS.get(KEY));
/** Kunci pemindahan app ini (sama dengan AWK_TRANSFER_KEY di Vercel). Juga dipakai menandatangani link bagikan. */
export const transferKey = key;
export const serverBase = BASE;

async function api(method, body) {
  let r;
  try {
    r = await fetch(`${BASE}/api/transfer`, {
      method,
      headers: { 'Content-Type': 'application/json', 'X-Awk-Key': key() },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  } catch {
    throw Object.assign(new Error('jaringan'), { code: 'jaringan' });
  }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error || `HTTP ${r.status}`), { code: j.error || 'http' });
  return j;
}
// channel = channel Drive yang dibuka app ini, supaya server pasti membuka channel yang sama
const kick = (note, ifIdle = false) => api('POST', { act: 'kick', note: note ? String(note) : '', channel: savedGet('awk_channel') || '', ...(ifIdle ? { ifIdle: true } : {}) });

/**
 * Pemindahan yang menunggu batas unduhan sudah lewat waktunya tapi server belum jalan (jadwal GitHub telat atau
 * terlewat): jalankan server sekali dari aplikasi. Paling sering tiap 30 menit, dan server tidak dijalankan kalau
 * masih ada run lain yang jalan/antre. Mengembalikan true kalau server dijalankan.
 */
export async function resumeOverdue(jobs, now = Date.now()) {
  if (!overdueWait(jobs, now) || !LS.get(KEY)) return false;
  const last = Number(LS.get('awk_autokick') || 0);
  if (now - last < 30 * 60 * 1000) return false;
  LS.set('awk_autokick', String(now));
  try { const r = await kick('', true); return !r.already && !r.busy; } catch { return false; }
}

const ago = (t) => {
  const sec = Math.round((Date.now() - t) / 1000);
  if (sec < 60) return sec < 5 ? 'baru saja' : `${sec} detik lalu`;
  const m = Math.round(sec / 60);
  return m < 1 ? 'baru saja' : m < 60 ? `${m} menit lalu` : m < 1440 ? `${Math.round(m / 60)} jam lalu` : `${Math.round(m / 1440)} hari lalu`;
};

/**
 * Buka layar pindah dari link di overlay aplikasi.
 * h: { ov, showOv, close, toast, folder: {id, name}, onDone }
 */
export function openPindah(h) {
  const { ov, showOv, toast } = h;
  let jobs = [];
  let srv = null; // jawaban GET /api/transfer
  let srvErr = null;
  let view = 'main';
  let timer = 0;
  let alive = true;
  let changed = false;
  let sub = null; // kabar terjemahan subtitle dari server
  let subOpen = false;
  const prev = new Map();

  const close = () => h.close();

  ov.className = 'ov c';
  ov.innerHTML = `<div class="dlg pindah" role="dialog" aria-label="Pindah dari link"><div class="ph"><h3>Pindah dari link</h3><button class="x" id="pdx" aria-label="Tutup">${ic('close')}</button></div><div id="pdb"></div></div>`;
  showOv();
  ov.querySelector('#pdx').onclick = close;
  // Tutup lewat klik di luar / Esc / tombol kembali: hentikan juga polling
  const mo = new MutationObserver(() => {
    if (!alive || (!ov.hidden && ov.querySelector('.pindah'))) return;
    alive = false;
    clearTimeout(timer);
    mo.disconnect();
    remote('cancelLinkServer').catch(() => {});
    offBack();
    if (changed) h.onDone?.();
    h.onClose?.();
  });
  mo.observe(ov, { attributes: true, childList: true });
  const body = () => ov.querySelector('#pdb');
  // Form nomor/kode/kata sandi sedang terbuka: panelnya tidak boleh digambar ulang. Untuk melihat kodenya orang harus pindah ke
  // Telegram, dan dulu begitu kembali kolom kodenya langsung tertimpa dan harus mulai lagi dari nomor HP.
  const typing = () => !!body()?.querySelector('#pff, #ppw');
  // Kembali dari browser setelah login Google: status langsung diperbarui
  const offBack = onAppBack(() => { if (alive) refreshSrv().then(() => { if (view === 'setup' && !typing()) render(); }); });

  // Server menandai catatan terbaru dengan gx kalau login Google-nya ditolak Google
  const gExpired = () => {
    if (!srv?.ready?.google) return false;
    const last = jobs.filter((j) => j.upd).sort((a, b) => b.upd - a.upd)[0];
    return !!last?.gx && !(gAt && gAt > last.upd);
  };
  let gKicked = 0;
  let gAt = 0; // waktu Sambungkan Google terakhir dari HP ini (tanda lama dari server diabaikan sesudahnya)
  const running = () => (srv?.runs || []).some((r) => r.st === 'antre' || r.st === 'jalan');
  const setupOk = () => !srvErr && srv?.ready?.session !== false;

  function serverLine() {
    if (srvErr) return `<div class="pwarn">${ic('info')}<span>${esc(eText(srvErr))}</span><button class="btn" data-a="setup">Atur</button></div>`;
    if (!srv) return '<div class="pnote">Memeriksa server…</div>';
    if (srv.ready && !srv.ready.session) return `<div class="pwarn">${ic('info')}<span>Login server belum disambungkan.</span><button class="btn p" data-a="setup">Sambungkan</button></div>`;
    const r = srv.runs?.[0];
    const pending = jobs.some((j) => j.st === 'antre' || j.st === 'jalan');
    if (gExpired()) return `<div class="pwarn">${ic('info')}<span>Login Google di server sudah tidak berlaku (dicabut, diganti, atau kedaluwarsa). Sambungkan ulang supaya Google Drive tidak cepat dibatasi.</span><button class="btn p" data-a="setup">Sambungkan ulang</button></div>`;
    // Run lain masih bekerja (mis. menerjemahkan subtitle): run itu yang mengambil pemindahan baru dalam semenit-dua
    if (r?.st === 'antre' && (srv.runs || []).some((x) => x.st === 'jalan')) return `<div class="pok"><i class="dot on"></i>Server sedang bekerja (menerjemahkan subtitle atau pemindahan lain). Pemindahan baru diambil dalam 1-2 menit.</div>`;
    if (r?.st === 'antre') return `<div class="pok"><i class="dot on"></i>Server sedang dinyalakan di GitHub, biasanya kurang dari 1 menit</div>`;
    if (running()) return `<div class="pok"><i class="dot on"></i>Server sedang bekerja${r?.started ? `, mulai ${esc(ago(Date.parse(r.started)))}` : ''}</div>`;
    if (r?.st === 'gagal' && srv.fatal) return `<div class="pwarn">${ic('info')}<span>${esc(srv.fatal)}</span>${pending ? '<button class="btn" data-a="kick">Jalankan lagi</button>' : ''}</div>`;
    if (pending) {
      const now = Date.now();
      const act = jobs.filter((j) => j.st === 'antre' || j.st === 'jalan');
      // Jeda antar-run (server menyambung dirinya sendiri) atau baru saja ada kabar dari server: bukan masalah
      const recent = act.some((j) => j.upd && now - j.upd < 4 * 60 * 1000) || (r?.updated && now - Date.parse(r.updated) < 3 * 60 * 1000);
      if (recent) return `<div class="pok"><i class="dot on"></i>Menyambung ulang server…</div>`;
      // Semua yang tersisa sedang menunggu batas unduhan: dilanjutkan jadwal otomatis
      const wait = act.filter((j) => j.ra > now);
      if (wait.length === act.length) {
        const t = Math.min(...wait.map((j) => j.ra));
        const jam = new Date(t).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
        // Ditahan waktu server masih tanpa login Google, padahal sekarang sudah tersambung: bisa dicoba sekarang
        if (srv.ready?.google && wait.some((j) => !j.qg)) {
          return `<div class="pok"><i class="dot"></i><span>Login Google sudah tersambung. File yang tertahan bisa dicoba lagi sekarang tanpa menunggu pukul ${esc(jam)}.</span><button class="btn p" data-a="kick">Coba sekarang</button></div>`;
        }
        const tip = srv.ready && !srv.ready.google ? ' <button class="lnk" data-a="setup">Sambungkan Google supaya lebih jarang dibatasi</button>' : '';
        return `<div class="pok"><i class="dot"></i><span>Menunggu batas unduhan pulih, dilanjutkan otomatis sekitar pukul ${esc(jam)}.${tip}</span></div>`;
      }
      return `<div class="pwarn">${ic('info')}<span>Server belum jalan. Biasanya menyambung sendiri dalam beberapa jam; tekan Jalankan untuk mulai sekarang.</span><button class="btn p" data-a="kick">Jalankan</button></div>`;
    }
    return `<div class="pok"><i class="dot"></i>Server siap</div>`;
  }

  // Waktu mulai run server yang sedang jalan: kabar lama dari run sebelumnya tidak ditampilkan sebagai keadaan sekarang
  const runStart = () => {
    const r = srv?.runs?.[0];
    return r && (r.st === 'jalan' || r.st === 'antre') && r.started ? Date.parse(r.started) : 0;
  };
  const jamWib = (t) => new Date(t).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
  const pctText = (p) => { const x = p * 100; return x > 0 && x < 10 ? x.toFixed(x < 1 ? 2 : 1).replace('.', ',') : String(Math.round(x)); };

  function partsLine(p) {
    if (!p) return '';
    const L = [`<li class="ok"><b>${p.ok}</b> file sudah masuk${p.okB ? ` (${esc(fmt(p.okB))})` : ''}</li>`];
    if (p.held) L.push(`<li class="hold"><b>${p.held}</b> file ditahan batas unduhan Google${p.heldAt ? `, dicoba lagi otomatis sekitar pukul ${esc(jamWib(p.heldAt))}` : ', dicoba lagi otomatis'}</li>`);
    if (p.fail) L.push(`<li class="bad"><b>${p.fail}</b> file gagal</li>`);
    if (p.skip) L.push(`<li><b>${p.skip}</b> file dilewati</li>`);
    if (p.left) L.push(`<li><b>${p.left}</b> file belum diproses</li>`);
    return `<ul class="pparts">${L.join('')}</ul>`;
  }

  function jobCard(j) {
    const v = jobView(j, Date.now(), runStart());
    const pct = v.pct == null ? null : pctText(v.pct);
    const bytes = j.bt ? `${fmt(Math.round((v.pct || 0) * j.bt))} dari ${fmt(j.bt)}` : '';
    const meta = [v.files, bytes, v.speed ? `${fmt(v.speed)}/dtk` : '', etaText(v.eta), j.st === 'jalan' && j.upd ? `diperbarui ${ago(j.upd)}` : ''].filter(Boolean).join(' · ');
    const curL = v.cur ? `${fmt(v.cur.b)} dari ${fmt(v.cur.s)} · ${Math.round(v.cur.pct * 100)}%` : '';
    const acts = [];
    if (j.st === 'antre' || j.st === 'jalan') acts.push(`<button class="btn" data-a="stop" data-m="${j.msgId}">Batalkan</button>`);
    if (j.st === 'gagal' || j.st === 'batal' || (j.st === 'selesai' && (j.nf || j.er?.length))) acts.push(`<button class="btn" data-a="retry" data-m="${j.msgId}">Coba lagi</button>`);
    if (j.st !== 'jalan') acts.push(`<button class="btn pdel" data-a="del" data-m="${j.msgId}">Hapus</button>`);
    const errs = (j.er || []).slice(0, 4).map((e) => `<li><b>${esc(e.n)}</b> ${esc(e.e)}</li>`).join('');
    return `<div class="pjob s-${esc(j.st)}">
      <div class="pjh">${ic(j.st === 'selesai' ? 'check' : 'folder')}<div><b>${esc(j.n)}</b><small>${esc(j.where ? `Ke ${j.where} · ` : '')}${esc(ago(j.t || Date.now()))}</small></div><span class="pst">${esc({ antre: 'Antre', jalan: 'Jalan', selesai: 'Selesai', gagal: 'Gagal', batal: 'Batal' }[j.st] || j.st)}</span></div>
      ${pct != null && j.st !== 'antre' && j.st !== 'selesai' ? `<div class="pbar${v.stale ? ' idle' : ''}${v.boot ? ' run' : ''}"><u style="width:${Math.max(2, v.pct * 100)}%"></u></div>` : j.st === 'jalan' ? '<div class="pbar run"><u></u></div>' : ''}
      ${j.st === 'selesai' && !j.nf && !j.er?.length ? '' : `<p class="pl${j.st === 'gagal' ? ' full' : ''}">${esc(v.line)}</p>`}
      ${curL ? `<div class="pbar sm"><u style="width:${Math.max(2, Math.round(v.cur.pct * 100))}%"></u></div><p class="pm">File ini: ${esc(curL)}</p>` : ''}
      ${pct != null && j.st === 'jalan' ? `<p class="pm">Total: ${pct}%</p>` : ''}
      ${meta ? `<p class="pm">${esc(meta)}</p>` : ''}
      ${j.st !== 'antre' ? partsLine(v.parts) : ''}
      ${errs ? `<details data-k="er-${esc(String(j.msgId))}"><summary>File yang gagal</summary><ul>${errs}</ul></details>` : ''}
      ${j.notes?.length ? `<p class="pm">${esc(j.notes.join(' '))}</p>` : ''}
      <div class="pacts">${acts.join('')}</div></div>`;
  }

  // Terjemahan subtitle di server: sampai video ke berapa, sedang apa, dan hasil terakhir
  function subCard() {
    const v = subView(sub);
    if (!v) return '';
    const p = v.parts;
    const L = [];
    if (p.vid) L.push(`<li class="ok"><b>${p.have}</b> dari ${p.vid} video sudah punya subtitle Indonesia</li>`);
    if (p.done) L.push(`<li class="ok"><b>${p.done}</b> dibuat di putaran ini</li>`);
    if (p.none) L.push(`<li><b>${p.none}</b> tidak punya subtitle untuk diterjemahkan</li>`);
    if (p.failed) L.push(`<li class="bad"><b>${p.failed}</b> gagal</li>`);
    if (p.left) L.push(`<li><b>${p.left}</b> belum diproses</li>`);
    const pct = v.pct == null ? '' : `${pctText(v.pct)}%`;
    const meta = [v.count, v.live ? pct : '', v.sub, sub.upd ? `diperbarui ${ago(sub.upd)}` : ''].filter(Boolean).join(' · ');
    return `<div class="pjob s-${v.st}">
      <div class="pjh">${ic('text')}<div><b>Subtitle Indonesia</b><small>Diterjemahkan otomatis di server</small></div><span class="pst">${v.label}</span></div>
      ${v.live ? `<div class="pbar${v.pct == null ? ' run' : ''}"><u style="width:${Math.max(2, (v.pct || 0) * 100)}%"></u></div>` : ''}
      <p class="pl full">${esc(v.line)}</p>
      ${meta ? `<p class="pm">${esc(meta)}</p>` : ''}
      ${L.length ? `<ul class="pparts">${L.join('')}</ul>` : ''}
      ${v.last.length ? `<details data-k="sublast"${subOpen ? ' open' : ''}><summary>Terakhir dikerjakan</summary><ul>${v.last.map((x) => `<li>${x.ok ? '' : '<b class="bad">Gagal</b> '}${esc(x.n)}</li>`).join('')}</ul></details>` : ''}
      ${h.items ? '<div class="pacts"><button class="btn" data-a="hard">Judul yang hardsub</button></div>' : ''}</div>`;
  }
  // Judul yang subtitlenya menempel di gambar, supaya filenya bisa diganti
  function renderHard() {
    const L = hardsubTitles(h.items());
    const sure = L.filter((t) => t.sure).length;
    let cat = null;
    body().innerHTML = `
      <div class="pacts"><button class="btn" data-a="back">Kembali</button>${L.length ? '<button class="btn p" data-a="hardcopy">Salin daftar</button>' : ''}</div>
      <p class="pnote">${L.length ? `<b>${L.length} judul</b> di Anime dan Movie. ${sure} pasti hardsub (tulisannya sudah pernah terbaca server). ${L.length - sure} belum dicek: tidak punya subtitle terpisah, jadi bisa hardsub atau memang tanpa subtitle.` : 'Belum ada judul hardsub yang ditemukan.'}</p>
      ${L.map((t) => `${t.cat !== cat ? `<div class="psec"><span>${esc(cat = t.cat)}</span></div>` : ''}<details class="phard" data-k="${esc(t.id)}"><summary><b>${esc(t.title)}</b><small class="${t.sure ? 'on' : ''}">${t.sure ? 'Pasti' : 'Belum dicek'} · ${t.eps.length} dari ${t.total} video</small></summary><ul>${t.eps.map((e) => `<li>${esc(e.n)}</li>`).join('')}</ul></details>`).join('')}`;
    body().closest('.dlg').scrollTop = 0;
  }
  // Rincian yang sedang dibuka tidak ikut tertutup waktu kartunya digambar ulang
  const paintSub = () => {
    const el = body()?.querySelector('#psub');
    if (!el) return;
    const d = el.querySelector('details');
    if (d) subOpen = d.open;
    const h2 = subCard();
    if (el._h !== h2) { el._h = h2; el.innerHTML = h2; }
  };

  // Daftar pemindahan digambar ulang tiap beberapa detik: rincian "File yang gagal" yang sedang dibuka
  // tetap terbuka, dan posisi gulirnya (di dalam rincian maupun di dialog) tidak melompat.
  const paintList = (list) => {
    const html = jobs.length ? jobs.map(jobCard).join('') : '<p class="pnote empty">Belum ada pemindahan.</p>';
    if (list._h === html) return;
    const open = new Map();
    list.querySelectorAll('details[data-k]').forEach((d) => { if (d.open) open.set(d.dataset.k, d.querySelector('ul')?.scrollTop || 0); });
    const box = list.closest('.dlg');
    const top = box ? box.scrollTop : 0;
    list._h = html;
    list.innerHTML = html;
    if (open.size) {
      list.querySelectorAll('details[data-k]').forEach((d) => {
        if (!open.has(d.dataset.k)) return;
        d.open = true;
        const u = d.querySelector('ul');
        if (u) u.scrollTop = open.get(d.dataset.k);
      });
    }
    if (box && box.scrollTop !== top) box.scrollTop = top;
  };

  function renderMain() {
    const draft = body().querySelector('#plk')?.value ?? '';
    const nm = body().querySelector('#pnm')?.value ?? '';
    body().innerHTML = `
      ${serverLine()}
      <form class="pform" id="pf">
        <label for="plk">Tempel link Google Drive, OneDrive, Mega, Acefile, MediaFire, Dropbox, Pixeldrain, atau link unduhan langsung. Link folder ikut dengan semua subfoldernya.</label>
        <textarea id="plk" rows="3" placeholder="https://drive.google.com/drive/folders/…" autocomplete="off" spellcheck="false">${esc(draft)}</textarea>
        <div id="pchips" class="pchips"></div>
        <input id="pnm" placeholder="Nama baru (opsional)" maxlength="120" value="${esc(nm)}">
        <p class="pnote">Disimpan ke <b>${esc(h.folder.name)}</b>. Proses jalan di server, tidak memakai kuota HP, dan tetap lanjut walau app ditutup.</p>
        <button class="btn p" id="pgo" ${setupOk() ? '' : 'disabled'}>${ic('cloud')}Mulai pindahkan</button>
      </form>
      <div id="psub"></div>
      <div class="psec"><span>Pemindahan</span><button class="lnk" data-a="setup">Pengaturan server</button></div>
      <div id="plist">${jobs.length ? jobs.map(jobCard).join('') : '<p class="pnote empty">Belum ada pemindahan.</p>'}</div>`;
    paintSub();
    const ta = body().querySelector('#plk');
    const chips = () => {
      const L = splitLinks(ta.value);
      body().querySelector('#pchips').innerHTML = L.map((u) => { const c = classify(u); return `<span class="${c ? '' : 'bad'}">${esc(c ? c.label : 'Link tidak dikenali')}</span>`; }).join('');
    };
    ta.oninput = chips;
    chips();
    body().querySelector('#pf').onsubmit = (e) => { e.preventDefault(); start(); };
  }

  function renderSetup() {
    const ready = srv?.ready;
    body().innerHTML = `
      <div class="pstep"><b>1. Kunci pemindahan</b>
        <p>Salin kunci ini, lalu di Vercel project <b>awanku-drive</b> buka Settings, Environment Variables, tambah <code>AWK_TRANSFER_KEY</code> dengan isi kunci ini, simpan, lalu Redeploy.</p>
        <div class="pkey"><input id="pk" readonly value="${esc(key())}"><button class="btn" data-a="copy">Salin</button></div>
        <details><summary>Pakai kunci dari HP atau browser lain</summary><div class="pkey"><input id="pk2" placeholder="Tempel kunci"><button class="btn" data-a="usekey">Pakai</button></div></details>
        <p class="pm">${srvErr ? esc(eText(srvErr)) : srv ? 'Kunci cocok dengan server.' : 'Memeriksa…'}</p>
      </div>
      <div class="pstep"><b>2. Login server</b>
        <p>Server memakai login Telegram tersendiri bernama "Awanku Drive Server". Login ini tersimpan terkunci di GitHub, tidak terlihat oleh siapa pun, dan bisa dicabut kapan saja di Telegram, Pengaturan, Perangkat, tanpa mengeluarkan app ini.</p>
        <p class="pm">${ready ? (ready.session ? 'Sudah tersambung.' : 'Belum tersambung.') : ''}</p>
        <button class="btn p" data-a="link" ${srvErr ? 'disabled' : ''}>${ready?.session ? 'Sambungkan ulang' : 'Sambungkan login server'}</button>
      </div>
      <div class="pstep"><b>Akun pengunggah kedua (opsional)</b>
        <p>Telegram membatasi kecepatan unggah per akun. Kalau unggahan server lambat, sambungkan akun Telegram lain yang sudah jadi admin di channel Awanku Drive (boleh kirim postingan). File tetap masuk ke folder yang sama.</p>
        <p class="pm">${ready ? (ready.session2 ? 'Sudah tersambung. Server mengunggah lewat akun ini.' : 'Belum tersambung.') : ''}</p>
        <div class="row"><button class="btn p" data-a="h2" ${srvErr ? 'disabled' : ''}>${ready?.session2 ? 'Sambungkan ulang' : 'Sambungkan akun kedua'}</button>${ready?.session2 ? '<button class="btn" data-a="h2stop">Putuskan</button>' : ''}</div>
      </div>
      <div class="pstep"><b>3. Login Google (disarankan)</b>
        <p>Server mengunduh dari Google Drive pakai akun Google kamu, jadi jauh lebih jarang kena batas unduhan dibanding unduhan tanpa login. Izinnya cuma melihat dan mengunduh file, tidak bisa mengubah atau menghapus. Login tersimpan terkunci di GitHub.</p>
        <p class="pm">${ready ? (ready.google ? (gExpired() ? 'Login Google sudah tidak berlaku. Tekan Sambungkan ulang.' : 'Sudah tersambung.') : ready.gcfg === false ? 'Pasang GOOGLE_CLIENT_ID dan GOOGLE_CLIENT_SECRET di Vercel dulu, lalu Redeploy.' : 'Belum tersambung.') : ''}</p>
        <div class="row"><button class="btn p" data-a="gconn" ${srvErr || ready?.gcfg === false ? 'disabled' : ''}>${ready?.google ? 'Sambungkan ulang' : 'Sambungkan Google'}</button>${ready?.google ? '<button class="btn" data-a="gdisc">Putuskan</button>' : ''}</div>
      </div>
      <div class="pstep"><b>4. Kunci Google API (opsional)</b>
        <p>Dipakai kalau login Google belum disambungkan. Tanpa keduanya, folder Google Drive hanya terbaca 50 item per folder. Buat kunci di Google Cloud Console (aktifkan Google Drive API), lalu tempel di sini.</p>
        <div class="pkey"><input id="pg" placeholder="${ready?.gkey ? 'Sudah terpasang' : 'AIza…'}" autocomplete="off"><button class="btn" data-a="gkey" ${srvErr ? 'disabled' : ''}>Simpan</button></div>
      </div>
      <button class="btn" data-a="back">Kembali</button>`;
  }

  function render() {
    if (!alive) return;
    if (view === 'setup') renderSetup();
    else if (view === 'hard') renderHard();
    else renderMain();
  }

  async function refreshJobs() {
    try {
      jobs = (await remote('listJobs')).sort((a, b) => (b.t || 0) - (a.t || 0));
      for (const j of jobs) {
        const p = prev.get(j.jid);
        if (p && (p.fd !== j.fd || p.st !== j.st)) changed = true;
        prev.set(j.jid, j);
      }
    } catch (e) { console.error(e); }
  }
  async function refreshSub() { try { sub = await remote('subStatus'); } catch (e) { console.warn('kabar subtitle', e); } }
  async function refreshSrv() {
    const hadGoogle = srv?.ready ? !!srv.ready.google : null;
    try { srv = await api('GET'); srvErr = null; } catch (e) { srvErr = e; srv = null; }
    // Baru saja menyambungkan Google: file yang tertahan waktu masih tanpa login langsung dicoba lagi
    const waiting = jobs.filter((j) => (j.st === 'antre' || j.st === 'jalan') && j.ra > Date.now());
    // Sambungkan ulang setelah login lama kedaluwarsa: sekali saja, sesudah kembali dari halaman Google
    const reconn = gAt && gAt !== gKicked && Date.now() - gAt < 20 * 60 * 1000 && hadGoogle && srv?.ready?.google && waiting.some((j) => j.gx);
    if (reconn) gKicked = gAt;
    if (((hadGoogle === false && srv?.ready?.google && waiting.some((j) => !j.qg)) || reconn) && !running()) {
      kick('google', true).then(() => toast('Login Google tersambung, file yang tertahan dicoba lagi sekarang'), () => {});
    }
    if (srvErr?.code === 'kunci_salah') {
      // App baru dipasang ulang: pakai kunci yang tersimpan di channel Drive kalau itu yang cocok dengan Vercel
      await syncCfg().catch(() => {});
      const old = savedKey(), mine = key();
      if (old && old !== mine) {
        LS.set(KEY, old);
        try { srv = await api('GET'); srvErr = null; toast('Kunci pemindahan dipulihkan dari Drive'); }
        catch (e) { LS.set(KEY, mine); srvErr = e; srv = null; }
      }
    } else if (srv && savedKey() !== key()) {
      // Kunci di HP ini terbukti cocok dengan Vercel: simpan di Drive untuk pemasangan berikutnya
      saveCfg({ tkey: key() }).catch(() => {});
    }
  }
  // Tiap detik: gambar ulang kartu dari data terakhir (bar & angka bergerak tanpa menunggu server)
  const paintJobs = () => {
    if (!alive) return;
    if (view === 'main' && jobs.some((j) => j.st === 'jalan')) {
      const list = body()?.querySelector('#plist');
      if (list && !list.contains(document.activeElement)) paintList(list);
    }
    setTimeout(paintJobs, 1000);
  };
  setTimeout(paintJobs, 1000);
  let tick = 0;
  async function poll() {
    if (!alive) return;
    const busy = jobs.some((j) => j.st === 'jalan' || j.st === 'antre');
    await Promise.all([refreshJobs(), tick % 3 === 0 ? refreshSrv() : null, tick % (busy ? 4 : 1) === 0 ? refreshSub() : null]);
    tick++;
    // jangan menimpa input yang sedang diketik di layar pengaturan
    if (alive && !(view === 'setup' && body().contains(document.activeElement) && document.activeElement.tagName === 'INPUT')) {
      if (view === 'main') {
        const list = body().querySelector('#plist');
        const sl = body().querySelector('.pwarn, .pok, .pnote');
        if (list) paintList(list);
        paintSub();
        if (sl && sl.parentElement === body()) sl.outerHTML = serverLine();
        const go = body().querySelector('#pgo');
        if (go) go.disabled = !setupOk();
      } else if (view === 'setup' && !typing()) render(); // daftar hardsub tidak digambar ulang selagi dibaca
    }
    timer = setTimeout(poll, busy ? 3000 : 12000);
  }

  async function start() {
    const ta = body().querySelector('#plk');
    // Lebih dari 20 link (atau link yang sangat panjang): sebagian dikirim sekarang, sisanya tetap di kotak.
    // Dulu sisanya dibuang diam-diam, dan catatan yang terlalu panjang dipangkas jadi 5 link di tengah jalan.
    const { take: picked, rest } = takeBatch(splitLinks(ta.value, 500));
    if (!picked.length) return toast('Tempel minimal satu link');
    const bad = picked.filter((u) => !classify(u));
    if (bad.length) return toast(bad.length === 1 ? 'Ada link yang belum didukung. Mega perlu link lengkap dengan kuncinya (#…).' : `${bad.length} link belum didukung`);
    const go = body().querySelector('#pgo');
    go.disabled = true;
    try {
      const links = picked.some((u) => classify(u)?.kind === 'acefile') ? await mapLimit(picked, 4, acefileViaHp) : picked;
      const j = await remote('addJob', { links, name: body().querySelector('#pnm').value.trim(), parent: h.folder.id, where: h.folder.name });
      jobs.unshift(j);
      ta.value = rest.join('\n');
      body().querySelector('#pnm').value = '';
      if (rest.length) { ta.dispatchEvent(new Event('input')); toast(`${links.length} link masuk antrean. ${rest.length} link lainnya masih di kotak, tekan Mulai pindahkan lagi untuk mengirimnya.`); }
      try { await kick(j.msgId); if (!rest.length) toast('Pemindahan masuk antrean server'); }
      catch (e) { toast('Tersimpan di antrean, tapi server belum bisa dijalankan: ' + eText(e)); }
      await refreshSrv();
    } catch (e) {
      toast('Gagal menambah: ' + errText(e));
    }
    render();
  }

  async function linkServer() {
    const btn = body().querySelector('[data-a="link"]');
    if (btn) { btn.disabled = true; btn.textContent = 'Menyambungkan…'; }
    try {
      let r = await remote('linkServer', { base: BASE, key: key() });
      while (r === 'password') {
        const pw = await askPassword();
        if (pw == null) { await remote('cancelLinkServer'); render(); return; }
        try { r = await remote('linkServerPassword', pw); }
        catch (e) { if (e.errorMessage === 'PASSWORD_HASH_INVALID') { toast('Kata sandi salah, coba lagi'); continue; } throw e; }
      }
      toast('Login server tersambung');
      await refreshSrv();
      view = 'main';
      // antrean yang menunggu login server langsung dijalankan
      if (jobs.some((j) => j.st === 'antre')) kick().catch(() => {});
    } catch (e) {
      toast('Gagal menyambungkan: ' + eText(e));
    }
    render();
  }

  /** Form satu isian di panel pengaturan. Hasil: teks yang diisi, atau null kalau dibatalkan. */
  function askField(title, text, { type = 'text', mode = '', auto = 'off', ph = '' } = {}) {
    return new Promise((res) => {
      body().innerHTML = `<form class="pstep" id="pff"><b>${esc(title)}</b><p>${esc(text)}</p><input id="pfi" type="${type}" ${mode ? `inputmode="${mode}"` : ''} autocomplete="${auto}" placeholder="${esc(ph)}" required><div class="row"><button type="button" class="btn" id="pfc">Batal</button><button class="btn p">Lanjut</button></div></form>`;
      body().querySelector('#pfi').focus();
      body().querySelector('#pfc').onclick = () => res(null);
      body().querySelector('#pff').onsubmit = (e) => { e.preventDefault(); res(body().querySelector('#pfi').value.trim()); };
    });
  }

  const keep = (x) => saveStep(x, Date.now(), localStorage, HELPER_STEP);
  const drop = () => clearStep(localStorage, HELPER_STEP);

  /** kept: langkah yang belum selesai dari sebelum panel atau halamannya tertutup. */
  async function linkHelper(kept = null) {
    const phone = kept ? kept.phone : await askField('Akun pengunggah kedua', 'Nomor HP akun Telegram kedua, lengkap dengan kode negara.', { type: 'tel', mode: 'tel', auto: 'tel', ph: '+62…' });
    if (!phone) { render(); return; }
    try {
      let via = kept?.via, r = kept?.step === 'password' ? 'password' : null;
      if (kept) await remote('helperResume', { base: BASE, key: key(), phone, hash: kept.hash, session: kept.session });
      else {
        const s = await remote('helperStart', { base: BASE, key: key(), phone });
        via = s.via;
        keep({ step: 'code', phone, hash: s.hash, session: s.session, via });
      }
      for (let msg = via === 'app' ? 'Kode dikirim Telegram ke akun kedua (cek di aplikasi Telegram yang login dengan akun itu).' : 'Kode dikirim lewat SMS ke nomor akun kedua.'; !r;) {
        const code = await askField('Kode login', msg, { mode: 'numeric', auto: 'one-time-code' });
        if (code == null) { drop(); await remote('helperCancel'); render(); return; }
        try { r = await remote('helperCode', code); }
        catch (e) {
          if (e.errorMessage === 'PHONE_CODE_INVALID') { msg = 'Kodenya salah, coba lagi.'; continue; }
          if (!e.errorMessage && NET.test(e.message || '')) { msg = 'Sambungan terputus. Kirim lagi kodenya.'; continue; }
          throw e;
        }
      }
      if (r === 'password') { const s = readStep(Date.now(), localStorage, HELPER_STEP); if (s) keep({ ...s, step: 'password' }); }
      while (r === 'password') {
        const pw = await askField('Verifikasi dua langkah', 'Akun kedua memakai kata sandi tambahan. Masukkan sekali. Kata sandi ini tidak disimpan.', { type: 'password', auto: 'current-password' });
        if (pw == null) { await remote('helperCancel'); render(); return; }
        try { r = await remote('helperPassword', pw); }
        catch (e) { if (!e.errorMessage && NET.test(e.message || '')) { toast('Sambungan terputus, coba lagi'); continue; } if (e.errorMessage === 'PASSWORD_HASH_INVALID') { toast('Kata sandi salah, coba lagi'); continue; } throw e; }
      }
      drop();
      toast('Akun kedua tersambung. Berlaku mulai sesi server berikutnya.');
      await refreshSrv();
    } catch (e) {
      drop();
      toast('Gagal menyambungkan akun kedua: ' + eText(e));
    }
    render();
  }

  function askPassword() {
    return new Promise((res) => {
      body().innerHTML = `<form class="pstep" id="ppw"><b>Verifikasi dua langkah</b><p>Akun Telegram kamu memakai kata sandi tambahan. Masukkan sekali untuk menyetujui login server. Kata sandi ini tidak disimpan.</p><input id="ppi" type="password" autocomplete="current-password" required><div class="row"><button type="button" class="btn" id="ppc">Batal</button><button class="btn p">Lanjut</button></div></form>`;
      body().querySelector('#ppi').focus();
      body().querySelector('#ppc').onclick = () => res(null);
      body().querySelector('#ppw').onsubmit = (e) => { e.preventDefault(); res(body().querySelector('#ppi').value); };
    });
  }

  async function jobAct(a, msgId) {
    msgId = +msgId;
    try {
      if (a === 'stop') { await remote('editJob', msgId, { st: 'batal', cur: null }); toast('Dibatalkan'); }
      else if (a === 'retry') {
        await remote('editJob', msgId, { st: 'antre', er: [], nf: 0, pass: 0, cur: null, t1: null });
        await kick(msgId).catch((e) => toast('Server belum bisa dijalankan: ' + eText(e)));
      } else if (a === 'del') {
        await remote('deleteJobs', [msgId]);
        jobs = jobs.filter((j) => j.msgId !== msgId);
      }
    } catch (e) { toast(errText(e)); }
    await refreshJobs();
    render();
  }

  body().onclick = async (e) => {
    const b = e.target.closest('[data-a]');
    if (!b) return;
    const a = b.dataset.a;
    if (a === 'setup') { view = 'setup'; render(); }
    else if (a === 'hard') { view = 'hard'; render(); }
    else if (a === 'hardcopy') {
      const text = hardsubText(hardsubTitles(h.items()));
      try { await navigator.clipboard.writeText(text); }
      catch { const x = document.createElement('textarea'); x.value = text; body().append(x); x.select(); document.execCommand?.('copy'); x.remove(); }
      toast('Daftar disalin');
    }
    else if (a === 'back') { view = 'main'; render(); }
    else if (a === 'kick') {
      b.disabled = true;
      try { await kick(); toast('Server dijalankan'); await refreshSrv(); } catch (err) { toast(eText(err)); }
      render();
    } else if (a === 'copy') {
      try { await navigator.clipboard.writeText(key()); toast('Kunci disalin'); }
      catch { const i = body().querySelector('#pk'); i.select(); document.execCommand?.('copy'); toast('Kunci disalin'); }
    } else if (a === 'usekey') {
      const v = body().querySelector('#pk2').value.trim();
      if (!/^awk_[\w-]{20,}$/.test(v)) return toast('Kunci tidak valid');
      LS.set(KEY, v);
      await refreshSrv();
      render();
    } else if (a === 'link') linkServer();
    else if (a === 'h2') linkHelper();
    else if (a === 'h2stop') {
      if (!confirm('Putuskan akun kedua dari server? Unggahan kembali lewat akun utama.')) return;
      b.disabled = true;
      try { await api('POST', { act: 'helperstop' }); toast('Akun kedua diputus. Cabut juga sesinya di Telegram > Perangkat pada akun itu.'); await refreshSrv(); }
      catch (err) { toast(eText(err)); }
      render();
    }
    else if (a === 'gconn') {
      b.disabled = true;
      try { const r = await api('POST', { act: 'gstart' }); gAt = Date.now(); openOut(r.url); toast('Login di Google, lalu kembali ke sini'); }
      catch (err) { toast(eText(err)); }
      b.disabled = false;
    } else if (a === 'gdisc') {
      if (!confirm('Putuskan login Google dari server? Pemindahan Google Drive kembali pakai cara tanpa login.')) return;
      b.disabled = true;
      try {
        await api('POST', { act: 'gstop' });
        toast('Login Google diputus. Untuk mencabut izinnya sepenuhnya, hapus Awanku Drive di halaman izin akun Google.');
        openOut('https://myaccount.google.com/connections');
        await refreshSrv();
      } catch (err) { toast(eText(err)); }
      render();
    }
    else if (a === 'gkey') {
      const v = body().querySelector('#pg').value.trim();
      if (!v) return;
      b.disabled = true;
      try { await api('POST', { act: 'setup', gkey: v }); toast('Kunci Google tersimpan'); body().querySelector('#pg').value = ''; await refreshSrv(); }
      catch (err) { toast(eText(err)); }
      render();
    } else if (b.dataset.m) jobAct(a, b.dataset.m);
  };

  const kept = readStep(Date.now(), localStorage, HELPER_STEP);
  if (kept) view = 'setup';
  render();
  if (kept) linkHelper(kept);
  poll();
}
