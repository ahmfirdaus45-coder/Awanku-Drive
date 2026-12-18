// Perbesar foto di pratinjau (seperti Google Drive / Google Foto): cubit dua jari, ketuk dua kali,
// roda mouse, lalu geser untuk melihat bagian lain. Tidak ada pustaka tambahan: transform CSS saja.

export const MAX = 6;

/** Batasi geseran supaya tepi foto tidak lepas dari layar. base/box: { w, h } tanpa skala. */
export function clampPan(t, s, base, box) {
  const lim = (b, B) => Math.max(0, (b * s - B) / 2);
  const lx = lim(base.w, box.w), ly = lim(base.h, box.h);
  return { x: Math.min(lx, Math.max(-lx, t.x)) || 0, y: Math.min(ly, Math.max(-ly, t.y)) || 0 };
}

/**
 * Ganti skala dari s ke s2 dengan titik p (relatif terhadap pusat foto tanpa geseran) tetap di tempatnya.
 * Hasil: { s, t } sebelum dibatasi clampPan.
 */
export function zoomAt(s, t, p, s2) {
  const k = s2 / s;
  return { s: s2, t: { x: p.x - (p.x - t.x) * k, y: p.y - (p.y - t.y) * k } };
}

/**
 * Pasang pembesar di `img` dalam `box`. Hasil: { zoomed(), reset(), destroy() }.
 */
export function attachZoom(img, box) {
  let s = 1, t = { x: 0, y: 0 }, tp = t; // tp: geseran yang sedang tampil
  const pts = new Map();
  let pinch = null, pan = null, lastTap = null;
  img.style.touchAction = 'none';
  img.style.transformOrigin = '50% 50%';
  img.style.willChange = 'transform';
  img.draggable = false;
  const base = () => ({ w: img.offsetWidth, h: img.offsetHeight });
  const area = () => ({ w: box.clientWidth, h: box.clientHeight });
  const paint = (anim) => {
    tp = t;
    img.style.transition = anim ? 'transform .2s ease' : 'none';
    img.style.transform = s === 1 && !t.x && !t.y ? '' : `translate(${t.x}px, ${t.y}px) scale(${s})`;
    img.style.cursor = s > 1 ? (pan ? 'grabbing' : 'grab') : (img.dataset.zoomable ? 'zoom-in' : '');
  };
  img.dataset.zoomable = '1';
  // Titik layar -> relatif pusat foto tanpa geseran
  const rel = (cx, cy) => {
    const r = img.getBoundingClientRect();
    return { x: cx - (r.left + r.width / 2) + tp.x, y: cy - (r.top + r.height / 2) + tp.y };
  };
  const set = (s2, p, anim) => {
    s2 = Math.min(MAX, Math.max(1, s2));
    const z = zoomAt(s, t, p, s2);
    s = z.s;
    t = s === 1 ? { x: 0, y: 0 } : clampPan(z.t, s, base(), area());
    paint(anim);
  };
  const toggle = (cx, cy) => set(s > 1 ? 1 : 2.5, rel(cx, cy), true);

  const down = (e) => {
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    try { img.setPointerCapture(e.pointerId); } catch {}
    if (pts.size === 2) {
      const [a, b] = [...pts.values()];
      pinch = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, s, mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
      pan = null;
    } else if (pts.size === 1 && s > 1) {
      pan = { x: e.clientX, y: e.clientY, t: { ...t } };
      e.stopPropagation();
    }
  };
  const move = (e) => {
    if (!pts.has(e.pointerId)) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch && pts.size >= 2) {
      const [a, b] = [...pts.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      // Ikut geser bersama titik tengah dua jari
      t = { x: t.x + mid.x - pinch.mid.x, y: t.y + mid.y - pinch.mid.y };
      pinch.mid = mid;
      set(pinch.s * (d / pinch.d), rel(mid.x, mid.y), false);
    } else if (pan) {
      t = clampPan({ x: pan.t.x + e.clientX - pan.x, y: pan.t.y + e.clientY - pan.y }, s, base(), area());
      paint(false);
    }
  };
  const up = (e) => {
    if (!pts.has(e.pointerId)) return;
    const wasPinch = !!pinch;
    pts.delete(e.pointerId);
    if (pts.size < 2) pinch = null;
    if (!pts.size) { pan = null; paint(false); }
    if (wasPinch || e.pointerType === 'mouse' || e.type === 'pointercancel') return;
    // Ketuk dua kali (layar sentuh)
    const now = Date.now();
    if (lastTap && now - lastTap.at < 300 && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 30) {
      lastTap = null;
      toggle(e.clientX, e.clientY);
    } else lastTap = { at: now, x: e.clientX, y: e.clientY };
  };
  const dbl = (e) => { e.preventDefault(); toggle(e.clientX, e.clientY); };
  const wheel = (e) => {
    e.preventDefault();
    set(s * Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0025)), rel(e.clientX, e.clientY), false);
  };
  const resize = () => { t = clampPan(t, s, base(), area()); paint(false); };
  img.addEventListener('pointerdown', down);
  img.addEventListener('pointermove', move);
  img.addEventListener('pointerup', up);
  img.addEventListener('pointercancel', up);
  img.addEventListener('dblclick', dbl);
  img.addEventListener('wheel', wheel, { passive: false });
  addEventListener('resize', resize);
  paint(false);
  return {
    zoomed: () => s > 1.01,
    reset: () => { s = 1; t = { x: 0, y: 0 }; paint(true); },
    zoomBy: (f) => { const r = img.getBoundingClientRect(); set(s * f, rel(r.left + r.width / 2, r.top + r.height / 2), true); },
    destroy: () => removeEventListener('resize', resize),
  };
}
