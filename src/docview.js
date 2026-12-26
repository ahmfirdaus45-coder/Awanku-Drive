// Pratinjau dokumen di dalam aplikasi (web & APK), tanpa aplikasi lain:
// PDF digambar dengan pdf.js, Word (.docx) diubah ke HTML dengan mammoth.
// Keduanya dimuat hanya saat dibutuhkan, supaya aplikasi tetap cepat dibuka.

/** Jenis dokumen yang bisa dipratinjau di sini: 'pdf' | 'docx' | null. */
export function docType(it) {
  const m = it?.m || '';
  const n = (it?.n || '').toLowerCase();
  if (m === 'application/pdf' || n.endsWith('.pdf')) return 'pdf';
  if (m === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' || n.endsWith('.docx')) return 'docx';
  return null;
}

let pdfP = null;
export function loadPdfJs() {
  if (!pdfP) {
    pdfP = Promise.all([
      import('pdfjs-dist/legacy/build/pdf.mjs'),
      import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'),
    ]).then(([lib, w]) => {
      lib.GlobalWorkerOptions.workerSrc = w.default;
      return lib;
    }).catch((e) => { pdfP = null; throw e; });
  }
  return pdfP;
}
export async function openPdf(data) {
  const lib = await loadPdfJs();
  return lib.getDocument({ data, isEvalSupported: false, disableAutoFetch: true }).promise;
}

let mamP = null;
export function loadMammoth() {
  if (!mamP) mamP = import('mammoth/mammoth.browser.js').then((m) => m.default || m).catch((e) => { mamP = null; throw e; });
  return mamP;
}

/** Hanya tautan web/email yang boleh di dokumen Word yang ditampilkan. */
export function safeHref(h) {
  return /^(https?:|mailto:)/i.test(String(h || '').trim()) ? h : null;
}

/**
 * Tampilkan PDF di `box`. Halaman digambar saat mendekati layar, dengan tombol perbesar/perkecil.
 * Mengembalikan fungsi pembersih.
 */
export async function renderPdf(box, blob, { signal } = {}) {
  const doc = await openPdf(new Uint8Array(await blob.arrayBuffer()));
  if (signal?.aborted) { doc.destroy(); throw new Error('CANCELLED'); }
  const n = doc.numPages;
  box.innerHTML = `<div class="dv pdf"><div class="dvp"></div><div class="dvt"><button class="ib" data-z="-1" aria-label="Perkecil">−</button><span aria-live="polite">1 / ${n}</span><button class="ib" data-z="1" aria-label="Perbesar">+</button></div></div>`;
  const dv = box.querySelector('.dv');
  const wrap = box.querySelector('.dvp');
  const label = box.querySelector('.dvt span');
  let zoom = 1;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const first = await doc.getPage(1);
  const base = first.getViewport({ scale: 1 });
  const fitW = () => Math.max(200, Math.min(dv.clientWidth || 360, 1016) - 16);
  const pages = [];
  for (let i = 1; i <= n; i++) {
    const c = document.createElement('canvas');
    c.className = 'dvpg';
    c.dataset.p = i;
    c.setAttribute('aria-label', `Halaman ${i}`);
    wrap.append(c);
    pages.push(c);
  }
  const sizeAll = () => {
    const w = fitW() * zoom;
    const h = (w * base.height) / base.width;
    for (const c of pages) { c.style.width = `${w}px`; c.style.height = `${h}px`; c.dataset.done = ''; }
  };
  const busy = new Set();
  async function draw(c) {
    const i = +c.dataset.p;
    const want = String(zoom);
    if (c.dataset.done === want || busy.has(c)) return;
    busy.add(c);
    try {
      const page = i === 1 ? first : await doc.getPage(i);
      const v0 = page.getViewport({ scale: 1 });
      const scale = (fitW() * zoom / v0.width) * dpr;
      const vp = page.getViewport({ scale });
      c.width = Math.floor(vp.width);
      c.height = Math.floor(vp.height);
      c.style.height = `${vp.height / dpr}px`;
      await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
      c.dataset.done = want;
      if (i !== 1) page.cleanup();
    } catch (e) {
      if (!signal?.aborted) console.error('pdf page', i, e);
    } finally {
      busy.delete(c);
      if (c.dataset.done !== String(zoom) && seen.has(c)) draw(c);
    }
  }
  const seen = new Set();
  const obs = new IntersectionObserver((ents) => {
    for (const e of ents) {
      if (e.isIntersecting) { seen.add(e.target); draw(e.target); }
      else {
        seen.delete(e.target);
        // Halaman yang jauh dari layar dilepas gambarnya (sekitar 20 MB per halaman); ukuran tampilnya tetap,
        // jadi gulir tidak melompat. PDF ratusan halaman tidak lagi membuat app kehabisan memori.
        const c = e.target;
        if (!busy.has(c) && c.width) { c.width = 0; c.height = 0; c.dataset.done = ''; }
      }
    }
    const vis = [...seen].map((c) => +c.dataset.p).sort((a, b) => a - b);
    if (vis.length) label.textContent = `${vis[0]} / ${n}`;
  }, { root: dv, rootMargin: '600px 0px' });
  sizeAll();
  pages.forEach((c) => obs.observe(c));
  box.querySelectorAll('[data-z]').forEach((b) => (b.onclick = () => {
    const z = Math.min(3, Math.max(0.5, +(zoom + +b.dataset.z * 0.25).toFixed(2)));
    if (z === zoom) return;
    zoom = z;
    sizeAll();
    seen.forEach(draw);
  }));
  const stop = () => { obs.disconnect(); doc.destroy(); };
  signal?.addEventListener('abort', stop, { once: true });
  if (signal?.aborted) stop(); // pratinjau ditutup selagi halaman pertama dimuat: dokumen tetap dilepas
  return stop;
}

/** Tampilkan dokumen Word (.docx) di `box`. */
export async function renderDocx(box, blob, { signal } = {}) {
  const mammoth = await loadMammoth();
  const r = await mammoth.convertToHtml({ arrayBuffer: await blob.arrayBuffer() });
  // Sudah pindah ke file lain selagi dokumen dibuka: jangan timpa pratinjau file itu
  if (signal?.aborted) throw new Error('CANCELLED');
  const tpl = document.createElement('template');
  tpl.innerHTML = r.value || '';
  // Bersihkan: tanpa skrip/atribut on*, tautan hanya http(s)/mailto dan dibuka di luar
  tpl.content.querySelectorAll('script,iframe,object,embed,style,link,meta').forEach((x) => x.remove());
  tpl.content.querySelectorAll('*').forEach((el) => {
    for (const a of [...el.attributes]) if (/^on/i.test(a.name)) el.removeAttribute(a.name);
    if (el.tagName === 'A') {
      const h = safeHref(el.getAttribute('href'));
      if (h) { el.setAttribute('href', h); el.setAttribute('target', '_blank'); el.setAttribute('rel', 'noopener noreferrer'); } else el.removeAttribute('href');
    }
    if (el.tagName === 'IMG' && !/^data:image\//i.test(el.getAttribute('src') || '')) el.remove();
  });
  box.innerHTML = '<div class="dv docx"><article class="dva"></article></div>';
  const art = box.querySelector('.dva');
  art.append(tpl.content);
  if (!art.textContent.trim() && !art.querySelector('img')) art.innerHTML = '<p class="dvx">Dokumen ini kosong atau isinya tidak bisa dibaca.</p>';
}

/** Pesan yang mudah dimengerti untuk dokumen terkunci atau rusak; '' kalau sebabnya lain (mis. koneksi). */
export function docError(e) {
  const t = `${e?.name || ''} ${e?.message || ''}`;
  if (/password/i.test(t)) return 'PDF ini dikunci kata sandi.';
  if (/central directory|zip file|corrupted|InvalidPDF|Invalid PDF|Missing PDF|Could not find (main document|the body)/i.test(t)) return 'File ini rusak atau tidak lengkap, jadi tidak bisa ditampilkan.';
  return '';
}
