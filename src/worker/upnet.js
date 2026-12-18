// Alat bantu jaringan upload (tanpa dependensi, bisa dites di Node).

/** Janji yang langsung gagal dengan CANCELLED saat `signal` dibatalkan. */
export function abortable(p, signal) {
  if (!signal) return p;
  if (signal.aborted) return Promise.reject(new Error('CANCELLED'));
  return new Promise((res, rej) => {
    const stop = () => rej(new Error('CANCELLED'));
    signal.addEventListener('abort', stop, { once: true });
    p.then(res, rej).finally(() => signal.removeEventListener('abort', stop));
  });
}

/** Koneksi tambahan masih bisa dipakai: tersambung, tidak sedang menyambung ulang, tidak ditandai mati. */
export const usable = (s) => !!s && !s.__dead && !s.isReconnecting && s.isConnected();
