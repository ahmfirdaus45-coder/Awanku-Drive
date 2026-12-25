// "Kembali ke aplikasi": di browser cukup visibilitychange. Di APK, selama ada upload/unduhan WebView
// sengaja selalu "terlihat" (lihat MainActivity), jadi visibilitychange tidak muncul; aktivitas Android
// mengabari lewat window.awkAppState (dipasang lock.js) yang meneruskannya sebagai event 'awk-app'.
// Kalau keduanya muncul untuk kepulangan yang sama, fn hanya dipanggil sekali.

/** Panggil fn tiap kali aplikasi dibuka lagi. Mengembalikan fungsi untuk berhenti mendengarkan. */
export function onAppBack(fn, gap = 1500) {
  let at = -Infinity;
  const go = () => {
    const now = Date.now();
    if (now - at < gap) return;
    at = now;
    fn();
  };
  const vis = () => { if (document.visibilityState === 'visible') go(); };
  const app = (e) => { if (e?.detail === 'resume') go(); };
  document.addEventListener('visibilitychange', vis);
  window.addEventListener('awk-app', app);
  return () => {
    document.removeEventListener('visibilitychange', vis);
    window.removeEventListener('awk-app', app);
  };
}
