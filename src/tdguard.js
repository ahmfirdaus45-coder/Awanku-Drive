// Penjaga upload lewat mesin Telegram native (dipakai src/tdnative.js). Dipisah tanpa Capacitor supaya bisa dites di Node.

/** Batas pekerjaan yang berjalan bersamaan. take() false kalau penuh. */
export function slots(max) {
  let n = 0;
  return {
    take() { if (n >= max) return false; n++; return true; },
    free() { if (n > 0) n--; },
    get used() { return n; },
  };
}

/** Pantau kemajuan: dianggap macet kalau `done` tidak bertambah selama `ms`. */
export function progressWatch(ms, now = Date.now) {
  let best = -1;
  let at = now();
  return {
    seen(done) {
      const d = Number(done) || 0;
      if (d > best) { best = d; at = now(); }
    },
    stalled: () => now() - at >= ms,
    get done() { return best; },
  };
}

/**
 * Tunggu `job`, tapi tiap `tick` ms tanya why(): kalau mengembalikan Error, panggil cancel(), beri waktu `grace` ms
 * (kalau job ternyata selesai di saat itu, hasilnya tetap dipakai), lalu tolak dengan Error dari why().
 */
export function watchJob(job, { why, cancel, tick = 5000, grace = 5000 }) {
  return new Promise((resolve, reject) => {
    let over = false;
    const t = setInterval(() => {
      if (over) return;
      let err = null;
      try { err = why(); } catch {}
      if (!err) return;
      over = true;
      clearInterval(t);
      try { cancel(); } catch {}
      const g = setTimeout(() => reject(err), grace);
      job.then((v) => { clearTimeout(g); resolve(v); }, () => { clearTimeout(g); reject(err); });
    }, tick);
    job.then(
      (v) => { if (!over) { clearInterval(t); resolve(v); } },
      (e) => { if (!over) { clearInterval(t); reject(e); } },
    );
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Jalankan fn(), coba ulang sampai `tries` kali dengan jeda yang makin lama. */
export async function retry(fn, { tries = 4, delay = 1500, wait = sleep } = {}) {
  let err;
  for (let i = 0; i < tries; i++) {
    try {
      return await fn();
    } catch (e) {
      err = e;
      if (i < tries - 1) await wait(delay * (i + 1));
    }
  }
  throw err;
}

/**
 * Galat untuk file yang sudah (atau mungkin sudah) terkirim lewat mesin native: jangan diunggah ulang lewat
 * cara lama (file jadi dobel). Job dibiarkan gagal; "Lanjutkan" memeriksa channel dulu (tdUpFind).
 */
export function sentError(text, cause) {
  const e = new Error(text);
  e.sent = true;
  if (cause) e.cause = cause;
  return e;
}
