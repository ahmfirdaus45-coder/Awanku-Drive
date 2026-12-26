// Penghubung aplikasi <-> GitHub Actions untuk fitur "Pindah dari link".
//
// Aplikasi tidak pernah memegang token GitHub. Semua permintaan ke sini wajib membawa kunci pemindahan
// (header X-Awk-Key) yang sama dengan env AWK_TRANSFER_KEY di Vercel.
//
//   GET  /api/transfer               -> { runs: [...], fatal }   keadaan server pemindahan
//   POST /api/transfer {act:'kick', note, channel}   nyalakan server (kalau belum ada yang menunggu)
//   POST /api/transfer {act:'stop'}                  hentikan run yang sedang jalan/antre
//   POST /api/transfer {act:'setup', session, gkey}  simpan login server / kunci Google API sebagai secret GitHub
//   POST /api/transfer {act:'gstart'}               alamat login Google (izin baca Drive saja), dibuka di browser
//   POST /api/transfer {act:'gstop'}                hapus login Google dari server
//
// Token: env AWK_ACTIONS_TOKEN, atau AWK_GITHUB_TOKEN yang sama dengan fitur update, dengan izin
// Actions: Read and write (+ Secrets: Read and write untuk tombol Sambungkan).
import crypto from 'node:crypto';
import nacl from 'tweetnacl';
import blake from 'blakejs';
import * as G from './_google.js';

const REPO = process.env.AWK_GITHUB_REPO || 'ahmfirdaus45-coder/awanku-drive';
const WF = 'transfer.yml';
const WAITING = ['queued', 'pending', 'waiting', 'requested'];

export function sameKey(a, b) {
  if (!a || !b) return false;
  const h = (s) => crypto.createHash('sha256').update(String(s)).digest();
  return crypto.timingSafeEqual(h(a), h(b));
}

/** Ringkas run GitHub untuk aplikasi. */
export function runInfo(r) {
  const st = r.status === 'completed'
    ? ({ success: 'selesai', cancelled: 'batal', skipped: 'batal' }[r.conclusion] || 'gagal')
    : WAITING.includes(r.status) ? 'antre' : 'jalan';
  return { id: r.id, st, created: r.created_at, started: r.run_started_at, updated: r.updated_at, title: r.display_title };
}

/** Pesan AWK_FATAL terakhir dari log job. */
export function fatalFrom(log) {
  const lines = String(log || '').split('\n').filter((l) => l.includes('AWK_FATAL '));
  const l = lines.pop();
  return l ? l.slice(l.indexOf('AWK_FATAL ') + 10).trim().slice(0, 300) : '';
}

function token() {
  return process.env.AWK_ACTIONS_TOKEN || process.env.AWK_GITHUB_TOKEN || '';
}

export async function gh(path, init = {}) {
  const r = await fetch(`https://api.github.com/repos/${REPO}${path}`, {
    ...init,
    headers: {
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'awanku-drive-transfer',
      Authorization: `Bearer ${token()}`,
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init.headers || {}),
    },
  });
  // 403 karena batas laju GitHub (sementara) bukan masalah izin token: jangan suruh pemilik mengganti token
  const limited = r.status === 429 || (r.status === 403 && (r.headers.get('x-ratelimit-remaining') === '0' || r.headers.get('retry-after')));
  if (limited) throw Object.assign(new Error('batas laju GitHub'), { code: 'github_sibuk' });
  if (r.status === 401 || r.status === 403) throw Object.assign(new Error('izin'), { code: 'izin_token' });
  if (r.status === 404) throw Object.assign(new Error('tidak ada'), { code: 'tidak_ditemukan' });
  if (!r.ok && r.status !== 204 && r.status !== 202) throw new Error(`GitHub ${r.status}`);
  return r;
}

async function listRuns() {
  const j = await (await gh(`/actions/workflows/${WF}/runs?per_page=15`)).json();
  return j.workflow_runs || [];
}

async function lastFatal(runs) {
  const last = runs.find((r) => r.status === 'completed');
  if (!last || last.conclusion !== 'failure') return '';
  try {
    const jobs = await (await gh(`/actions/runs/${last.id}/jobs`)).json();
    const job = jobs.jobs?.[0];
    if (!job) return '';
    const log = await (await gh(`/actions/jobs/${job.id}/logs`)).text();
    return fatalFrom(log);
  } catch {
    return '';
  }
}

/**
 * Enkripsi "sealed box" (crypto_box_seal libsodium) yang diminta GitHub untuk secret:
 * kunci sementara + nonce = BLAKE2b-24(kunci_sementara || kunci_publik).
 */
export function sealedBox(text, pubB64) {
  const pk = Buffer.from(pubB64, 'base64');
  const eph = nacl.box.keyPair();
  const nonce = blake.blake2b(Buffer.concat([Buffer.from(eph.publicKey), pk]), null, 24);
  const box = nacl.box(new TextEncoder().encode(text), nonce, pk, eph.secretKey);
  return Buffer.concat([Buffer.from(eph.publicKey), Buffer.from(box)]).toString('base64');
}

export async function setSecret(name, value) {
  const key = await (await gh('/actions/secrets/public-key')).json();
  await gh(`/actions/secrets/${name}`, {
    method: 'PUT',
    body: JSON.stringify({ encrypted_value: sealedBox(value, key.key), key_id: key.key_id }),
  });
}

function body(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  try { return JSON.parse(req.body || '{}'); } catch { return {}; }
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Awk-Key');
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') return res.status(204).end();

  const want = process.env.AWK_TRANSFER_KEY || '';
  if (!want) return res.status(503).json({ error: 'kunci_belum_diatur' });
  if (!sameKey(req.headers['x-awk-key'], want)) return res.status(401).json({ error: 'kunci_salah' });
  if (!token()) return res.status(503).json({ error: 'token_belum_diatur' });

  try {
    if (req.method === 'GET') {
      const runs = await listRuns();
      // Nama secret saja (isinya tidak bisa dibaca siapa pun), untuk tahu login server sudah tersambung
      let ready = null;
      try {
        const names = ((await (await gh('/actions/secrets?per_page=100')).json()).secrets || []).map((x) => x.name);
        ready = { session: names.includes('AWK_TG_SESSION'), session2: names.includes('AWK_TG_SESSION2'), gkey: names.includes('GDRIVE_API_KEY'), google: names.includes(G.SECRET_NAME), gcfg: G.configured() };
      } catch {}
      return res.status(200).json({ runs: runs.slice(0, 10).map(runInfo), fatal: await lastFatal(runs), ready });
    }
    if (req.method !== 'POST') return res.status(405).json({ error: 'method' });
    const b = body(req);

    if (b.act === 'kick') {
      const runs = await listRuns();
      // Sudah ada run yang menunggu giliran: run itu yang akan mengambil antrean terbaru.
      if (runs.some((r) => WAITING.includes(r.status))) return res.status(200).json({ ok: true, already: true });
      // Dijalankan otomatis dari aplikasi (pemindahan tertunda lewat waktunya): jangan antre di belakang run yang jalan.
      if (b.ifIdle && runs.some((r) => r.status !== 'completed')) return res.status(200).json({ ok: true, busy: true });
      const inputs = {
        channel: /^\d+:-?\d+$/.test(String(b.channel || '')) ? String(b.channel) : '',
        note: /^\d{1,12}$/.test(String(b.note || '')) ? String(b.note) : '',
        lanjut: '0',
      };
      await gh(`/actions/workflows/${WF}/dispatches`, { method: 'POST', body: JSON.stringify({ ref: 'main', inputs }) });
      return res.status(202).json({ ok: true });
    }

    if (b.act === 'stop') {
      const runs = await listRuns();
      let n = 0;
      for (const r of runs.filter((x) => x.status !== 'completed')) {
        await gh(`/actions/runs/${r.id}/cancel`, { method: 'POST' }).catch(() => {});
        n++;
      }
      return res.status(200).json({ ok: true, stopped: n });
    }

    if (b.act === 'gstart') {
      if (!G.configured()) return res.status(503).json({ error: 'google_belum_diatur' });
      return res.status(200).json({ ok: true, url: G.authUrl(G.signState(want)) });
    }

    if (b.act === 'helperstop') {
      await gh('/actions/secrets/AWK_TG_SESSION2', { method: 'DELETE' }).catch((e) => { if (e.code !== 'tidak_ditemukan') throw e; });
      return res.status(200).json({ ok: true });
    }

    if (b.act === 'gstop') {
      await gh(`/actions/secrets/${G.SECRET_NAME}`, { method: 'DELETE' }).catch((e) => { if (e.code !== 'tidak_ditemukan') throw e; });
      return res.status(200).json({ ok: true });
    }

    if (b.act === 'setup') {
      const done = [];
      if (b.session) {
        const s = String(b.session);
        // StringSession GramJS: diawali "1" lalu base64
        if (!/^1[A-Za-z0-9+/=_-]{100,}$/.test(s) || s.length > 2000) return res.status(400).json({ error: 'sesi_tidak_valid' });
        await setSecret('AWK_TG_SESSION', s);
        done.push('session');
      }
      if (b.session2) {
        const s = String(b.session2);
        if (!/^1[A-Za-z0-9+/=_-]{100,}$/.test(s) || s.length > 2000) return res.status(400).json({ error: 'sesi_tidak_valid' });
        await setSecret('AWK_TG_SESSION2', s);
        done.push('session2');
      }
      if (b.gkey) {
        const k = String(b.gkey).trim();
        if (!/^[\w-]{30,60}$/.test(k)) return res.status(400).json({ error: 'kunci_google_tidak_valid' });
        await setSecret('GDRIVE_API_KEY', k);
        done.push('gkey');
      }
      return res.status(200).json({ ok: true, done });
    }
    return res.status(400).json({ error: 'aksi' });
  } catch (e) {
    return res.status(e.code === 'izin_token' ? 403 : e.code === 'github_sibuk' ? 503 : 502).json({ error: e.code || 'gagal', detail: String(e?.message || e).slice(0, 200) });
  }
}
