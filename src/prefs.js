// Pengaturan aplikasi yang disimpan di perangkat ini (localStorage 'awk_set').
// Tampilan file (grid/daftar) dan urutan tetap di 'awk_pref' bersama tombol di bilah atas.
export const PREF_KEY = 'awk_set';
export const UP_CHOICES = [1, 2, 3, 5];
export const THEMES = ['system', 'light', 'dark'];
export const DEFAULTS = Object.freeze({ theme: 'system', upMax: 3, wifiOnly: false, resume: true, autoUpd: true, autoNext: true, subTr: true });

/** Rapikan isi tersimpan: nilai yang rusak atau tidak dikenal kembali ke bawaan. */
export function normPrefs(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  return {
    theme: THEMES.includes(r.theme) ? r.theme : DEFAULTS.theme,
    upMax: UP_CHOICES.includes(r.upMax) ? r.upMax : DEFAULTS.upMax,
    wifiOnly: typeof r.wifiOnly === 'boolean' ? r.wifiOnly : DEFAULTS.wifiOnly,
    resume: typeof r.resume === 'boolean' ? r.resume : DEFAULTS.resume,
    autoUpd: typeof r.autoUpd === 'boolean' ? r.autoUpd : DEFAULTS.autoUpd,
    autoNext: typeof r.autoNext === 'boolean' ? r.autoNext : DEFAULTS.autoNext,
    subTr: typeof r.subTr === 'boolean' ? r.subTr : DEFAULTS.subTr,
  };
}

const store = () => (typeof localStorage === 'undefined' ? null : localStorage);

export function readPrefs(ls = store()) {
  try { return normPrefs(JSON.parse(ls?.getItem(PREF_KEY) || 'null')); } catch { return normPrefs(null); }
}

export function writePrefs(patch, ls = store()) {
  const next = normPrefs({ ...readPrefs(ls), ...patch });
  try { ls?.setItem(PREF_KEY, JSON.stringify(next)); } catch {}
  return next;
}

/** Nilai CSS color-scheme untuk tema. Warna aplikasi memakai light-dark(), jadi cukup ini. */
export const schemeOf = (theme) => (theme === 'light' ? 'light' : theme === 'dark' ? 'dark' : 'light dark');

// Saat build, light-dark() di CSS diturunkan (lightningcss) jadi var(--lightningcss-light, terang)
// var(--lightningcss-dark, gelap), dan kedua variabel itu cuma dibalik oleh @media (prefers-color-scheme).
// Jadi color-scheme saja tidak mengubah warna: pilihan Terang/Gelap juga harus mengisi variabel ini.
const LIGHT_VARS = { '--lightningcss-light': 'initial', '--lightningcss-dark': ' ' };
const DARK_VARS = { '--lightningcss-light': ' ', '--lightningcss-dark': 'initial' };
/** Variabel CSS yang dipasang di <html> untuk tema; null = ikuti tema HP (pakai @media). */
export const themeVars = (theme) => (theme === 'light' ? LIGHT_VARS : theme === 'dark' ? DARK_VARS : null);
/** Warna bilah browser/HP (meta theme-color) per tema. */
export const THEME_COLOR = { light: '#f6f7fb', dark: '#0b0c10' };

export function applyTheme(theme, doc = typeof document === 'undefined' ? null : document) {
  if (!doc) return;
  const st = doc.documentElement.style;
  st.colorScheme = schemeOf(theme);
  const v = themeVars(theme);
  for (const k of Object.keys(LIGHT_VARS)) {
    if (v) st.setProperty(k, v[k]);
    else st.removeProperty(k);
  }
  // Bilah status/alamat ikut tema yang dipilih (bawaan: dua meta dengan media prefers-color-scheme)
  for (const m of doc.querySelectorAll?.('meta[name="theme-color"]') || []) {
    if (!m.dataset.media) m.dataset.media = m.getAttribute('media') || '';
    const own = /dark/.test(m.dataset.media) ? 'dark' : 'light';
    if (theme === 'light' || theme === 'dark') { m.setAttribute('content', THEME_COLOR[theme]); m.removeAttribute('media'); }
    else { m.setAttribute('content', THEME_COLOR[own]); if (m.dataset.media) m.setAttribute('media', m.dataset.media); }
  }
}

/** Bisa tahu jenis koneksi (Wi-Fi/seluler)? Di Android ya; di sebagian besar desktop/iPhone tidak. */
export const knowsNetType = (conn) => !!conn && typeof conn.type === 'string' && conn.type !== '';

/** Upload ditahan karena "hanya lewat Wi-Fi" aktif dan HP sedang pakai data seluler. */
export const wifiHold = (prefs, conn) => !!prefs?.wifiOnly && knowsNetType(conn) && conn.type === 'cellular';
