import { ic } from './ui.js';

export const PULL_AT = 72; // jarak tarik (px, sesudah hambatan) untuk memicu muat ulang
/** Jarak tampil dengan hambatan, seperti tarik-untuk-segarkan di Drive/Dropbox. */
export const pullDist = (dy) => (dy <= 0 ? 0 : Math.min(120, dy * 0.5));

/**
 * Tarik ke bawah dari puncak halaman (layar sentuh) untuk menyinkronkan ulang.
 * @param {() => Promise<unknown>|unknown} onRefresh
 * @param {(t: EventTarget) => boolean} blocked true kalau sentuhan tidak boleh memicu (lembar, pratinjau, kolom isian)
 */
export function initPull(onRefresh, blocked) {
  if (!('ontouchstart' in window)) return;
  const el = document.createElement('div');
  el.className = 'ptr';
  el.setAttribute('aria-hidden', 'true');
  el.innerHTML = ic('refresh');
  document.body.append(el);
  let y0 = null, x0 = 0, d = 0, busy = false, armed = false;
  const show = (v, anim) => {
    el.style.transition = anim ? 'transform .25s, opacity .25s' : 'none';
    el.style.transform = `translate(-50%, ${v - 48}px) rotate(${v * 3}deg)`;
    el.style.opacity = v ? Math.min(1, v / PULL_AT) : 0;
    el.classList.toggle('go', v >= PULL_AT);
  };
  addEventListener('touchstart', (e) => {
    if (busy || e.touches.length !== 1 || scrollY > 0 || blocked(e.target)) { y0 = null; return; }
    y0 = e.touches[0].clientY; x0 = e.touches[0].clientX; d = 0; armed = false;
  }, { passive: true });
  addEventListener('touchmove', (e) => {
    if (y0 === null) return;
    // Tekan lama lalu geser untuk memilih beberapa file dimulai setelah sentuhan ini: jangan ikut menyegarkan
    if (e.defaultPrevented || blocked(e.target)) { y0 = null; show(0, true); return; }
    const dy = e.touches[0].clientY - y0, dx = e.touches[0].clientX - x0;
    // geser menyamping (baris akses cepat, jalur lokasi) atau sudah tergulir: batal
    if (!armed && (Math.abs(dx) > Math.abs(dy) || dy < 0 || scrollY > 0)) { if (Math.abs(dx) > 8 || dy < -8 || scrollY > 0) { y0 = null; show(0, true); } return; }
    armed = true;
    d = pullDist(dy);
    show(d, false);
  }, { passive: true });
  const end = async () => {
    if (y0 === null) return;
    y0 = null;
    if (d < PULL_AT) { show(0, true); return; }
    busy = true;
    el.classList.add('run');
    show(PULL_AT, true);
    navigator.vibrate?.(10);
    try { await onRefresh(); } catch { /* galat ditampilkan oleh pemuat */ }
    busy = false;
    el.classList.remove('run');
    show(0, true);
  };
  addEventListener('touchend', end, { passive: true });
  addEventListener('touchcancel', end, { passive: true });
}
