// Daftar bertahap: hanya kartu di sekitar layar yang digambar, sisanya menyusul saat digulir mendekat.
// Dulu ribuan kartu digambar sekaligus setiap kali tampilan berubah, dan layar membeku beberapa detik.

export const FIRST = 90;
export const STEP = 90;

/** Bagian mana yang digambar untuk item ke-`from` sampai ke-`to` (urutan gabungan semua kelompok): [[kelompok, awal, akhir]]. */
export function plan(sizes, from, to) {
  const out = [];
  let base = 0;
  for (let i = 0; i < sizes.length && base < to; i++) {
    const a = Math.max(0, from - base), b = Math.min(sizes[i], to - base);
    if (b > a) out.push([i, a, b]);
    base += sizes[i];
  }
  return out;
}

/**
 * Gambar kelompok-kelompok `secs` [{ head, open, items, fn }] ke `out`. `open` = tag pembuka wadah (div), `tail` = HTML
 * penutup yang baru muncul setelah semua item tampil. onAdd(elemen) dipanggil untuk tiap potongan yang ditambahkan.
 */
export function mountChunks(out, { top = '', secs, tail = '', count = FIRST, onAdd = () => {} }) {
  const sizes = secs.map((s) => s.items.length);
  const total = sizes.reduce((a, b) => a + b, 0);
  const html = (i, a, b) => { const s = secs[i]; let h = ''; for (let k = a; k < b; k++) h += s.fn(s.items[k]); return h; };
  const box = (i, a, b) => `${secs[i].head || ''}${secs[i].open.replace('>', ` data-sx="${i}">`)}${secs[i].lead || ''}${html(i, a, b)}</div>`;
  let shown = Math.min(total, Math.max(count, FIRST));
  let io = null;
  // Sesudah stop() (daftar diganti render baru) potongan lama tidak boleh ikut digambar: callback pengamat yang sudah
  // antre bisa tetap jalan sesudah disconnect(), dan penanda yang ditemukannya milik daftar baru.
  let dead = false;
  const end = () => (shown >= total ? tail : '<div class="lmore" aria-hidden="true"></div>');
  out.innerHTML = top + plan(sizes, 0, shown).map(([i, a, b]) => box(i, a, b)).join('') + end();
  onAdd(out);
  const watch = () => {
    io?.disconnect();
    const m = out.querySelector(':scope > .lmore');
    if (!m) return;
    io = new IntersectionObserver((e) => { if (e.some((x) => x.isIntersecting)) grow(shown + STEP); }, { rootMargin: '1600px 0px' });
    io.observe(m);
  };
  function grow(n) {
    if (dead) return false;
    const to = Math.min(total, n);
    const m = out.querySelector(':scope > .lmore');
    if (to <= shown || !m) return false;
    for (const [i, a, b] of plan(sizes, shown, to)) {
      const tpl = document.createElement('template');
      const old = out.querySelector(`:scope > [data-sx="${i}"]`);
      tpl.innerHTML = old ? html(i, a, b) : box(i, a, b);
      onAdd(tpl.content);
      if (old) old.append(tpl.content); else m.before(tpl.content);
    }
    shown = to;
    if (shown >= total) m.outerHTML = tail;
    watch(); // dipasang ulang: kalau penanda masih dekat layar, potongan berikutnya langsung menyusul
    return true;
  }
  watch();
  return {
    get shown() { return shown; },
    stop: () => { dead = true; io?.disconnect(); },
    /** Pastikan item ini sudah digambar (untuk "tunjukkan di folder"). */
    ensure(id) {
      let n = 0;
      for (const s of secs) { const k = s.items.findIndex((x) => x.id === id); if (k >= 0) return void grow(n + k + STEP); n += s.items.length; }
    },
    /** Gambar cukup banyak supaya posisi gulir `y` bisa dipulihkan. */
    reach(y) { while (document.documentElement.scrollHeight < y + innerHeight && grow(shown + STEP * 2)); },
  };
}
