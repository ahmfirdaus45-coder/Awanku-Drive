// Skrip & gaya tambahan halaman folder publik (/w/): unduh semua sebagai ZIP, galeri foto dengan lightbox.
// Dibuat terpisah dari api/site.js supaya bisa dites tanpa jaringan.
import { crc32, buildZip } from './pubzip.js';

// ZIP disusun di memori browser (file + salinannya di Blob, kira-kira 2x ukuran): di atas ini tab mudah mogok.
// HP dengan RAM kecil dibatasi lagi di browser (lihat pubMain).
export const ZIP_MAX = 1024 * 1024 * 1024;

/** JSON aman di dalam <script type="application/json"> (tidak bisa menutup tag script). */
export const jsonTag = (id, v) => `<script type="application/json" id="${id}">${JSON.stringify(v).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029')}</script>`;

export const PUB_CSS = `
.bar{display:flex;flex-wrap:wrap;gap:8px;margin:0 0 14px}
.btn{display:inline-flex;align-items:center;gap:7px;height:38px;padding:0 14px;border-radius:12px;border:1px solid var(--line);background:var(--card);color:var(--ink);font:600 13px system-ui,sans-serif;cursor:pointer;text-decoration:none}
.btn.p{background:linear-gradient(135deg,#7c9cff,#8f7bff);border:0;color:#0b1020}.btn[disabled]{opacity:.6;cursor:default}
.zst{color:var(--mut);font-size:12px;align-self:center}
.gal{display:grid;grid-template-columns:repeat(auto-fill,minmax(110px,1fr));gap:6px;margin:0 0 16px}
.gal a{position:relative;display:block;aspect-ratio:1;border-radius:12px;overflow:hidden;background:#141b2e;border:1px solid var(--line)}
.gal img{width:100%;height:100%;object-fit:cover;display:block;transition:transform .2s}.gal a:hover img{transform:scale(1.04)}
.lb{position:fixed;inset:0;z-index:9;background:rgba(5,8,16,.94);display:flex;align-items:center;justify-content:center;touch-action:pan-y pinch-zoom;overscroll-behavior:contain}
.lb[hidden]{display:none}.lb img{max-width:96vw;max-height:84vh;object-fit:contain;border-radius:6px;user-select:none}
.lb .t{position:absolute;top:0;left:0;right:0;display:flex;align-items:center;gap:10px;padding:12px 14px;color:var(--ink);font-size:13px;background:linear-gradient(rgba(0,0,0,.55),transparent);-webkit-backdrop-filter:blur(10px);backdrop-filter:blur(10px)}
.lb img{opacity:0;transition:opacity .2s}.lb img.on{opacity:1}
.gal img{opacity:0;transition:opacity .3s,transform .2s}.gal img.on{opacity:1}
.gal a{background:linear-gradient(100deg,#141b2e 30%,#1c2540 50%,#141b2e 70%);background-size:200% 100%;animation:shim 1.2s linear infinite}
.gal a.ok{animation:none;background:#141b2e}
@keyframes shim{from{background-position:100% 0}to{background-position:-100% 0}}
@media (prefers-reduced-motion:reduce){.gal a{animation:none}}
.lb .t span{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.lb button,.lb .t a{flex:none;border:0;background:rgba(255,255,255,.12);color:#fff;border-radius:999px;height:40px;min-width:40px;padding:0 12px;font-size:15px;cursor:pointer;text-decoration:none;display:inline-flex;align-items:center;justify-content:center}
.lb .nv{position:absolute;top:50%;transform:translateY(-50%);height:52px;width:52px;font-size:22px}.lb .pv{left:12px}.lb .nx{right:12px}
.tx{margin:0;padding:16px;background:var(--card);border:1px solid var(--line);border-radius:16px;white-space:pre-wrap;word-break:break-word;font:13px/1.55 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;color:var(--ink);max-height:75vh;overflow:auto}
`;

// Dijalankan di browser pengunjung. Data dari <script id="awk-pub" type="application/json">.
function pubMain() {
  const D = JSON.parse(document.getElementById('awk-pub').textContent);
  const $ = (s) => document.querySelector(s);
  const fmt = (b) => { const u = ['B', 'KB', 'MB', 'GB']; let i = 0; while (b >= 1024 && i < 3) { b /= 1024; i++; } return `${b >= 10 || !i ? Math.round(b) : b.toFixed(1).replace('.', ',')} ${u[i]}`; };
  // ---- galeri + lightbox ----
  const lb = $('#lb');
  let at = 0, last = null;
  // Foto galeri muncul halus setelah termuat (kotak berkilau sebagai penanda selama dimuat)
  document.querySelectorAll('.gal img').forEach((im) => {
    const on = () => { im.classList.add('on'); im.parentNode.classList.add('ok'); };
    if (im.complete && im.naturalWidth) on(); else { im.addEventListener('load', on); im.addEventListener('error', on); }
  });
  const show = (i) => {
    if (!D.img.length) return;
    at = (i + D.img.length) % D.img.length;
    const g = D.img[at];
    const im = lb.querySelector('img');
    im.classList.remove('on');
    im.onload = () => im.classList.add('on');
    im.src = g.u;
    lb.querySelector('img').alt = g.n;
    lb.querySelector('.t span').textContent = `${at + 1}/${D.img.length} · ${g.n}`;
    lb.querySelector('.t a').href = `${g.u}?unduh=1`;
    if (lb.hidden) {
      // Halaman di belakang tidak ikut tergulir, fokus pindah ke lightbox dan kembali ke foto saat ditutup
      last = document.activeElement;
      document.body.style.overflow = 'hidden';
      lb.hidden = false;
      lb.querySelector('.x').focus();
    }
    // Gambar berikutnya dimuat lebih dulu supaya geser terasa cepat
    if (D.img.length > 1) new Image().src = D.img[(at + 1) % D.img.length].u;
  };
  const hide = () => {
    lb.hidden = true;
    lb.querySelector('img').removeAttribute('src');
    document.body.style.overflow = '';
    last?.focus?.();
  };
  document.querySelectorAll('[data-g]').forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); show(Number(a.dataset.g)); }));
  if (lb) {
    lb.querySelector('.pv').onclick = (e) => { e.stopPropagation(); show(at - 1); };
    lb.querySelector('.nx').onclick = (e) => { e.stopPropagation(); show(at + 1); };
    lb.querySelector('.x').onclick = hide;
    lb.addEventListener('click', (e) => { if (e.target === lb) hide(); });
    document.addEventListener('keydown', (e) => {
      if (lb.hidden) return;
      if (e.key === 'Escape') hide();
      else if (e.key === 'Tab') {
        // Tab berputar di dalam lightbox, tidak ke halaman di belakangnya
        const f = [...lb.querySelectorAll('button:not([hidden]),a[href]')];
        const i = f.indexOf(document.activeElement);
        e.preventDefault();
        f[(i + (e.shiftKey ? -1 : 1) + f.length) % f.length]?.focus();
      } else if (e.key === 'ArrowLeft') show(at - 1);
      else if (e.key === 'ArrowRight') show(at + 1);
    });
    let sx = null;
    // Satu jari = geser ke foto lain; dua jari = cubit untuk memperbesar (jangan dianggap geser)
    lb.addEventListener('touchstart', (e) => { sx = e.touches.length === 1 && (!window.visualViewport || visualViewport.scale <= 1.01) ? e.touches[0].clientX : null; }, { passive: true });
    lb.addEventListener('touchend', (e) => {
      if (sx == null || e.touches.length) { sx = null; return; }
      const dx = e.changedTouches[0].clientX - sx;
      sx = null;
      if (Math.abs(dx) > 50) show(at + (dx < 0 ? 1 : -1));
    });
    if (D.img.length < 2) lb.querySelectorAll('.nv').forEach((b) => (b.hidden = true));
  }
  // ---- unduh semua sebagai ZIP ----
  const zb = $('#zip');
  const zs = $('#zst');
  if (!zb) return;
  const get = async (u) => {
    for (let t = 0; ; t++) {
      const r = await fetch(u, { credentials: 'same-origin' });
      if (r.ok) return new Uint8Array(await r.arrayBuffer());
      // Telegram sibuk (503/429): tunggu sebentar lalu coba lagi
      if ((r.status === 503 || r.status === 429) && t < 5) { await new Promise((ok) => setTimeout(ok, 3000 * (t + 1))); continue; }
      throw new Error(`HTTP ${r.status}`);
    }
  };
  zb.onclick = async () => {
    if (zb.disabled) return;
    const total = D.zip.reduce((a, f) => a + f.s, 0);
    // HP dengan RAM kecil: ZIP besar disusun di memori dan membuat tab mogok di tengah jalan
    const lowMem = navigator.deviceMemory && navigator.deviceMemory <= 4;
    if (lowMem && total > 400 * 1024 * 1024) { zs.textContent = 'Terlalu besar untuk disusun di perangkat ini. Buka subfoldernya atau unduh per file.'; return; }
    zb.disabled = true;
    const got = new Array(D.zip.length);
    let done = 0, bytes = 0, next = 0, fail = '';
    const paint = () => { zs.textContent = `Mengambil ${done}/${D.zip.length} file · ${fmt(bytes)} dari ${fmt(total)}`; };
    paint();
    const worker = async () => {
      while (!fail && next < D.zip.length) {
        const i = next++;
        try { got[i] = await get(D.zip[i].u); } catch (e) { fail = `${D.zip[i].p}: ${e.message}`; return; }
        done++; bytes += got[i].length; paint();
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    if (fail) { zs.textContent = `Gagal mengambil ${fail}. Coba lagi sebentar lagi.`; zb.disabled = false; return; }
    zs.textContent = 'Menyusun ZIP…';
    await new Promise((ok) => setTimeout(ok, 30));
    const blob = new Blob(buildZip(D.zip.map((f, i) => ({ name: f.p, data: got[i] }))), { type: 'application/zip' });
    got.fill(null); // isi file sudah disalin ke Blob: lepaskan salinan pertama dari memori
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: `${D.name}.zip` });
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    zs.textContent = `Selesai · ${D.zip.length} file · ${fmt(blob.size)}`;
    zb.disabled = false;
  };
}

/** Teks <script> yang disisipkan ke halaman folder. */
export const PUB_JS = `<script>${crc32.toString()}\n${buildZip.toString()}\n(${pubMain.toString()})();</script>`;

/** Lightbox (kosong sampai foto diketuk). */
export const LIGHTBOX = `<div class="lb" id="lb" hidden role="dialog" aria-modal="true" aria-label="Foto"><div class="t"><button class="x" aria-label="Tutup">&#10005;</button><span></span><a download aria-label="Unduh foto">Unduh</a></div><button class="nv pv" aria-label="Sebelumnya">&#8249;</button><img alt=""><button class="nv nx" aria-label="Berikutnya">&#8250;</button></div>`;

/**
 * Isi folder untuk ZIP: semua file di folder ini termasuk subfoldernya, jalur relatif dari folder ini.
 * Hasil: { list: [{p, path, s}], total, tooBig }
 */
export function zipList(man, dir) {
  const pre = dir ? `${dir}/` : '';
  const list = Object.entries(man.f).filter(([k]) => k.startsWith(pre)).map(([k, v]) => ({ p: k.slice(pre.length), path: k, s: Number(v[1]) || 0 }))
    .sort((a, b) => a.p.localeCompare(b.p, 'id', { numeric: true }));
  const total = list.reduce((a, f) => a + f.s, 0);
  return { list, total, tooBig: total > ZIP_MAX };
}
