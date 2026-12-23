// Pindai dokumen: foto kertas dengan kamera, rapikan (mode Dokumen: hitam-putih kontras tinggi), lalu simpan
// semua halaman sebagai satu PDF di folder yang sedang dibuka. Seperti "Pindai" di Google Drive, OneDrive, dan Dropbox.
import { esc, ic } from './ui.js';

const MAX_SIDE = 2200; // piksel sisi terpanjang tiap halaman (cukup tajam untuk dibaca, PDF tetap ringan)
const PAGE_W = 595.28; // lebar A4 dalam poin PDF; tinggi mengikuti bentuk foto

/**
 * Gabungkan gambar JPEG menjadi PDF (satu gambar per halaman, selebar A4).
 * pages: [{ bytes: Uint8Array JPEG, w, h }] -> Uint8Array berkas PDF.
 */
export function jpegsToPdf(pages) {
  const enc = new TextEncoder();
  const chunks = [];
  const offs = [];
  let len = 0;
  const put = (x) => { const b = typeof x === 'string' ? enc.encode(x) : x; chunks.push(b); len += b.length; };
  const obj = (n, body) => { offs[n] = len; put(`${n} 0 obj\n`); for (const b of [].concat(body)) put(b); put('\nendobj\n'); };
  put(new Uint8Array([37, 80, 68, 70, 45, 49, 46, 52, 10, 37, 226, 227, 207, 211, 10])); // %PDF-1.4 + penanda biner
  const kids = pages.map((_, i) => `${5 + i * 3} 0 R`).join(' ');
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  obj(2, `<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`);
  pages.forEach((p, i) => {
    const im = 3 + i * 3, ct = im + 1, pg = im + 2;
    const W = PAGE_W, H = Math.round((PAGE_W * p.h / p.w) * 100) / 100;
    obj(im, [`<< /Type /XObject /Subtype /Image /Width ${p.w} /Height ${p.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.bytes.length} >>\nstream\n`, p.bytes, '\nendstream']);
    const draw = `q ${W} 0 0 ${H} 0 0 cm /Im0 Do Q`;
    obj(ct, `<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`);
    obj(pg, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /XObject << /Im0 ${im} 0 R >> >> /Contents ${ct} 0 R >>`);
  });
  const n = 3 + pages.length * 3;
  const xref = len;
  put(`xref\n0 ${n}\n0000000000 65535 f \n`);
  for (let i = 1; i < n; i++) put(`${String(offs[i]).padStart(10, '0')} 00000 n \n`);
  put(`trailer\n<< /Size ${n} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  const out = new Uint8Array(len);
  let o = 0;
  for (const c of chunks) { out.set(c, o); o += c.length; }
  return out;
}

/** Batas gelap/terang untuk mode Dokumen: persentil histogram (kertas jadi putih, tinta jadi hitam). */
export function levels(hist, total, lo = 0.02, hi = 0.9) {
  let a = 0, b = 255, acc = 0;
  for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= total * lo) { a = v; break; } }
  acc = 0;
  for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= total * hi) { b = v; break; } }
  if (b - a < 24) return [Math.max(0, a - 12), Math.min(255, a + 12)];
  return [a, b];
}

/** Foto -> halaman pindaian (JPEG) dalam mode 'color' atau 'doc'. */
async function processPhoto(file, mode) {
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const k = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
  const w = Math.max(1, Math.round(bmp.width * k)), h = Math.max(1, Math.round(bmp.height * k));
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  const g = cv.getContext('2d', { willReadFrequently: mode === 'doc' });
  g.drawImage(bmp, 0, 0, w, h);
  bmp.close?.();
  if (mode === 'doc') {
    const img = g.getImageData(0, 0, w, h);
    const d = img.data;
    const hist = new Uint32Array(256);
    for (let i = 0; i < d.length; i += 4) {
      const y = (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8;
      d[i] = y;
      hist[y]++;
    }
    const [a, b] = levels(hist, w * h);
    const span = b - a;
    for (let i = 0; i < d.length; i += 4) {
      const v = Math.max(0, Math.min(255, ((d[i] - a) * 255) / span));
      d[i] = d[i + 1] = d[i + 2] = v;
    }
    g.putImageData(img, 0, 0);
  }
  const blob = await new Promise((res, rej) => cv.toBlob((x) => (x ? res(x) : rej(new Error('Gagal memproses foto'))), 'image/jpeg', 0.82));
  return { blob, w, h };
}

const stamp = (d = new Date()) => {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}.${p(d.getMinutes())}`;
};

/**
 * Dialog pindai. h: { ov, showOv, close, toast, skipLock, onSave(file) }.
 * Langsung membuka kamera (di komputer: pemilih gambar); halaman berikutnya lewat "Tambah halaman".
 */
export function openScan(h) {
  const { ov, showOv, close, toast } = h;
  const pages = []; // { src: File, blob, w, h, url }
  let mode = 'doc';
  let busy = 0;
  let saving = false;
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = 'image/*';
  input.setAttribute('capture', 'environment');
  input.multiple = true;
  const camera = () => { h.skipLock?.(); input.value = ''; input.click(); };
  const free = () => pages.forEach((p) => URL.revokeObjectURL(p.url));
  const done = () => { free(); pages.length = 0; ov._guard = null; close(); };
  const stillOpen = () => !!ov.querySelector('.dlg.scan');

  const paint = () => {
    const name = ov.querySelector('#scn')?.value ?? `Pindaian ${stamp()}`;
    ov.className = 'ov c';
    ov.innerHTML = `<div class="dlg scan" role="dialog" aria-modal="true" aria-label="Pindai dokumen">
      <h3>Pindai dokumen</h3>
      <div class="scg">${pages.map((p, i) => `<figure><img src="${p.url}" alt="Halaman ${i + 1}"><figcaption>${i + 1}</figcaption><button class="scx" data-x="${i}" aria-label="Hapus halaman ${i + 1}">${ic('close')}</button></figure>`).join('')}
        ${busy ? `<figure class="scw"><span class="spin"></span></figure>` : ''}
        <button class="scadd" id="sca">${ic('plus')}<span>${pages.length || busy ? 'Tambah halaman' : 'Ambil foto'}</span></button></div>
      <div class="scm" role="radiogroup" aria-label="Mode">
        <button role="radio" data-m="doc" aria-checked="${mode === 'doc'}">Dokumen</button>
        <button role="radio" data-m="color" aria-checked="${mode === 'color'}">Warna asli</button>
      </div>
      <label class="scl">Nama file<input id="scn" maxlength="120" value="${esc(name)}"></label>
      <div class="row"><button class="btn" id="dc">Batal</button><button class="btn p" id="dk"${pages.length && !busy && !saving ? '' : ' disabled'}>${saving ? 'Menyimpan…' : `Simpan PDF${pages.length > 1 ? ` (${pages.length} halaman)` : ''}`}</button></div>
    </div>`;
    showOv();
    ov.querySelector('#sca').onclick = camera;
    ov.querySelector('#dc').onclick = () => { if (!ov._guard?.()) done(); };
    ov.querySelectorAll('[data-x]').forEach((b) => (b.onclick = () => {
      const [p] = pages.splice(+b.dataset.x, 1);
      if (p) URL.revokeObjectURL(p.url);
      paint();
    }));
    ov.querySelectorAll('[data-m]').forEach((b) => (b.onclick = async () => {
      if (mode === b.dataset.m || busy) return;
      mode = b.dataset.m;
      // Ubah mode: semua halaman diproses ulang dari foto aslinya
      busy++;
      paint();
      try {
        for (const p of pages) {
          const r = await processPhoto(p.src, mode);
          URL.revokeObjectURL(p.url);
          Object.assign(p, r, { url: URL.createObjectURL(r.blob) });
        }
      } catch (e) { toast(e?.message || 'Gagal memproses foto'); }
      busy--;
      if (stillOpen()) paint();
    }));
    ov.querySelector('#dk').onclick = save;
  };

  async function save() {
    if (!pages.length || busy || saving) return;
    saving = true;
    const raw = (ov.querySelector('#scn').value || '').trim().replace(/[\\/:*?"<>|]+/g, ' ').trim() || `Pindaian ${stamp()}`;
    const name = /\.pdf$/i.test(raw) ? raw : `${raw}.pdf`;
    paint();
    try {
      const list = await Promise.all(pages.map(async (p) => ({ bytes: new Uint8Array(await p.blob.arrayBuffer()), w: p.w, h: p.h })));
      const file = new File([jpegsToPdf(list)], name, { type: 'application/pdf', lastModified: Date.now() });
      done();
      h.onSave(file);
    } catch (e) {
      saving = false;
      toast(e?.message || 'Gagal membuat PDF');
      if (stillOpen()) paint();
    }
  }

  input.onchange = async () => {
    const files = [...(input.files || [])].filter((f) => /^image\//.test(f.type) || /\.(jpe?g|png|webp|heic)$/i.test(f.name));
    if (!files.length) return;
    busy++;
    if (stillOpen()) paint();
    for (const f of files) {
      try {
        const r = await processPhoto(f, mode);
        pages.push({ src: f, ...r, url: URL.createObjectURL(r.blob) });
      } catch (e) { toast(`Foto "${f.name}" tidak bisa dibaca`); }
    }
    busy--;
    if (stillOpen()) paint(); else free();
  };
  paint();
  // Hasil pindaian belum disimpan: tanya dulu sebelum dibuang (ketuk di luar, Esc, tombol kembali, Batal).
  // true = jangan ditutup.
  ov._guard = () => {
    if (!pages.length && !busy) return false;
    if (!confirm('Buang hasil pindaian yang belum disimpan?')) return true;
    free();
    pages.length = 0;
    return false;
  };
  camera();
}
