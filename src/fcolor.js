// Warna folder (seperti Google Drive). Disimpan sebagai kunci pendek `fc` di catatan folder.
export const FOLDER_COLORS = [
  ['', 'Bawaan', ''],
  ['red', 'Merah', '#e5484d'],
  ['orange', 'Oranye', '#f76b15'],
  ['yellow', 'Kuning', '#f2b33d'],
  ['green', 'Hijau', '#30a46c'],
  ['teal', 'Toska', '#12a594'],
  ['blue', 'Biru', '#3e63dd'],
  ['purple', 'Ungu', '#8e4ec6'],
  ['pink', 'Merah muda', '#d6409f'],
  ['gray', 'Abu-abu', '#8b8d98'],
];
const HEX = new Map(FOLDER_COLORS.map(([k, , h]) => [k, h]));
/** Kode warna untuk kunci `fc`, atau '' kalau bawaan/tidak dikenal (catatan lama atau dari versi lain). */
export const folderHex = (fc) => (fc && HEX.get(fc)) || '';
/** Atribut style untuk ikon folder berwarna (aman dipasang di HTML). */
export const folderStyle = (fc) => { const h = folderHex(fc); return h ? ` style="--fc:${h}"` : ''; };
export const colorName = (fc) => (FOLDER_COLORS.find(([k]) => k === (fc || '')) || FOLDER_COLORS[0])[1];
