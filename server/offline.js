// Penerjemah cadangan: model terbuka yang jalan di server sendiri (server/offline.py), dipakai hanya untuk video yang
// gagal diterjemahkan Gemini di kategori yang dipilih (permintaan Iyos 27 Des: Hentai). Hasilnya lebih kaku dari Gemini.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const PY = fileURLToPath(new URL('./offline.py', import.meta.url));

export function run(cmd, args, { input, signal, ms }) {
  return new Promise((ok, no) => {
    const p = spawn(cmd, args, { signal, timeout: ms, stdio: ['pipe', 'pipe', 'pipe'], env: { PATH: process.env.PATH, HOME: process.env.HOME, PYTHONUNBUFFERED: '1' } });
    const out = [], err = [];
    p.stdout.on('data', (b) => out.push(b));
    p.stderr.on('data', (b) => { err.push(b); if (err.length > 50) err.shift(); });
    p.stdin.on('error', () => {});
    p.on('error', (e) => no(e.name === 'AbortError' ? new Error('CANCELLED') : e));
    p.on('close', (c, s) => (c === 0 ? ok(Buffer.concat(out).toString('utf8')) : no(new Error(`penerjemah cadangan berhenti (${s || c}): ${Buffer.concat(err).toString('utf8').trim().split('\n').pop().slice(0, 160)}`))));
    p.stdin.end(input || '');
  });
}

/** Penerjemah cadangan; alat dan modelnya baru dipasang waktu pertama kali dipakai. Panggilan: ({ lines }) -> { t }. */
export function makeOffline({ dir, signal, exec = run, log = () => {} }) {
  let ready = null;
  const setup = () => (ready ||= (async () => {
    log('Penerjemah cadangan disiapkan');
    const pip = ['-m', 'pip', 'install', '--quiet', 'ctranslate2==4.*', 'sentencepiece', 'numpy', 'pyyaml'];
    await exec('python3', [...pip, '--break-system-packages'], { signal, ms: 5 * 60 * 1000 }).catch((e) => { if (e.message === 'CANCELLED') throw e; return exec('python3', pip, { signal, ms: 5 * 60 * 1000 }); });
    await exec('python3', [PY, 'siapkan', dir], { signal, ms: 10 * 60 * 1000 });
  })());
  return async ({ lines }) => {
    // Gagal dipasang: jangan dihitung sebagai kesalahan videonya
    try { await setup(); } catch (e) { throw e.message === 'CANCELLED' ? e : Object.assign(e, { setup: true }); }
    const j = JSON.parse(await exec('python3', [PY, dir], { input: JSON.stringify({ lines }), signal, ms: 15 * 60 * 1000 }));
    if (!Array.isArray(j.t) || j.t.length !== lines.length) throw new Error('penerjemah cadangan: jumlah baris tidak sama');
    return j;
  };
}
