// Catatan teks (seperti membuat dokumen cepat di Google Drive / Dropbox Paper): tulis catatan baru,
// atau ubah file teks yang sudah ada. Disimpan sebagai file .txt biasa di Telegram; mengubah file
// lama menyimpannya sebagai versi baru, jadi isi sebelumnya tetap bisa dipulihkan dari Versi lama.
import { esc } from './ui.js';

/** Batas file teks yang bisa diubah di aplikasi (lebih besar dari ini dibuka sebagai pratinjau saja). */
export const NOTE_MAX = 2 * 1024 * 1024;
/** Ekstensi file teks polos yang aman diubah di editor sederhana. */
const EDITABLE = ['txt', 'md', 'markdown', 'csv', 'tsv', 'json', 'log', 'ini', 'cfg', 'conf', 'yml', 'yaml', 'xml', 'srt', 'vtt', 'ass', 'ssa', 'js', 'css', 'py', 'sh', 'bat'];
export const canEditText = (it) => {
  const i = (it?.n || '').lastIndexOf('.');
  const ext = i > 0 ? it.n.slice(i + 1).toLowerCase() : '';
  return !!it && it.k === 'file' && !it.t && !it.vh && !it.broken && (it.s || 0) <= NOTE_MAX && EDITABLE.includes(ext);
};
/**
 * Nama catatan baru: tambahkan .txt kecuali sudah berakhiran jenis teks yang bisa diubah (mis. .md).
 * Judul seperti "Harga 10.000" atau "Rapat 25.12" tetap jadi .txt supaya catatannya bisa diubah lagi.
 */
export function noteName(v) {
  const n = (v || '').trim().replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim() || 'Catatan tanpa judul';
  const i = n.lastIndexOf('.');
  return i > 0 && EDITABLE.includes(n.slice(i + 1).toLowerCase()) ? n : n + '.txt';
}
/** Nama dari baris pertama isi catatan (seperti Google Keep / Catatan iPhone). */
export function nameFromText(text) {
  const first = (text || '').split('\n').map((l) => l.trim()).find(Boolean) || '';
  return first.replace(/^#+\s*/, '').slice(0, 60).trim();
}

/**
 * Buka editor. { ov, showOv, close, title, name (null = nama tidak bisa diubah), text, onSave(name, text) }
 * Ketuk di luar dialog atau tombol kembali HP tidak langsung membuang tulisan (lewat ov._guard).
 */
export function openNote({ ov, showOv, close, title, name = null, text = '', onSave }) {
  ov.className = 'ov c';
  ov.innerHTML = `<form class="dlg note"><h3>${esc(title)}</h3>
    ${name != null ? `<input id="nn" value="${esc(name)}" maxlength="200" placeholder="Nama catatan (boleh kosong)" aria-label="Nama catatan">` : ''}
    <textarea id="nt" spellcheck="true" aria-label="Isi catatan" placeholder="Tulis sesuatu…"></textarea>
    <div class="nq" id="nq" role="alert" hidden><span>Buang perubahan yang belum disimpan?</span><button type="button" class="btn" id="nqk">Lanjut menulis</button><button type="button" class="btn d" id="nqx">Buang</button></div>
    <div class="row"><small id="nc" class="nc"></small><button type="button" class="btn" id="dc">Batal</button><button class="btn p" id="ns">Simpan</button></div></form>`;
  showOv();
  const t = ov.querySelector('#nt');
  const nn = ov.querySelector('#nn');
  const nc = ov.querySelector('#nc');
  t.value = text;
  const count = () => { const w = t.value.trim() ? t.value.trim().split(/\s+/).length : 0; nc.textContent = `${w} kata · ${t.value.length} karakter`; };
  count();
  t.addEventListener('input', count);
  t.focus();
  if (text) t.setSelectionRange(0, 0);
  const dirty = () => t.value !== text || (nn && nn.value !== (name || ''));
  const nq = ov.querySelector('#nq');
  const cancel = () => {
    if (!dirty()) return close();
    nq.hidden = false;
    ov.querySelector('#nqk').focus();
  };
  ov.querySelector('#nqk').onclick = () => { nq.hidden = true; t.focus(); };
  ov.querySelector('#nqx').onclick = () => close();
  ov._guard = () => { cancel(); return true; };
  ov.querySelector('#dc').onclick = cancel;
  const save = () => {
    const v = t.value;
    // Isi kosong tidak bisa disimpan (Telegram menolak file 0 byte); dulu jadi upload gagal yang terus diulang
    if (!v.trim()) return t.focus();
    const n = nn ? noteName(nn.value.trim() || nameFromText(v)) : null;
    close();
    onSave(n, v);
  };
  ov.querySelector('form').onsubmit = (e) => { e.preventDefault(); save(); };
  // Ctrl/Cmd+S menyimpan, Esc menutup (tanya dulu kalau ada perubahan)
  ov.querySelector('form').addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); save(); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cancel(); }
  });
}
