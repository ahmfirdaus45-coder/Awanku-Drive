// Terjemahkan baris subtitel ke bahasa Indonesia santai lewat Vercel AI Gateway.
//
//   POST /api/translate  (X-Awk-Key)  { lines: [teks], ctx?: [3 baris sebelumnya], after?: [3 baris sesudahnya], title?: nama video }
//     -> { t: [terjemahan], model }   jumlah & urutan sama dengan lines
//
// Tidak perlu kunci API: di Vercel, fungsi ini otomatis membawa token OIDC proyek (header
// x-vercel-oidc-token) yang diterima AI Gateway. Biayanya memakai kredit AI Gateway tim (paket gratis
// $5 per bulan; tanpa kredit dibeli, permintaan ditolak, bukan ditagih). AI_GATEWAY_API_KEY dipakai kalau diisi.
// Model bisa diganti lewat env AWK_TRANSLATE_MODEL (beberapa dipisah koma, dicoba berurutan).
import crypto from 'node:crypto';
import { sameKey } from './transfer.js';
import { SYSTEM, readAnswer } from './_prompt.js';
import { makeGemini } from './_gemini.js';

export { SYSTEM, readAnswer };

// Server penerjemah massal (GitHub Actions repo ini, branch main) masuk dengan token OIDC GitHub, bukan
// kunci pemindahan: token itu ditandatangani GitHub dan menyebut repo serta branch asalnya, jadi fork atau
// branch lain tidak bisa memakainya, dan tidak perlu secret tambahan.
const GH_ISS = 'https://token.actions.githubusercontent.com';
export const GH_AUD = 'awanku-drive-translate';
const REPO = () => (process.env.AWK_GITHUB_REPO || 'ahmfirdaus45-coder/awanku-drive').toLowerCase();
let jwks = null; // { at, keys }
let jwksTry = 0; // waktu terakhir JWKS diambil ulang karena kunci (kid) tak dikenal atau sudah lama, berhasil atau tidak
const JWKS_RETRY = 5 * 60e3;
const b64u = (s) => Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64');

/** Periksa token OIDC GitHub Actions. keys: daftar JWK (untuk tes); kalau kosong diambil dari GitHub. */
export async function githubOk(token, { keys = null, now = Date.now() } = {}) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) return false;
  let head, claims;
  try { head = JSON.parse(b64u(parts[0])); claims = JSON.parse(b64u(parts[1])); } catch { return false; }
  if (head.alg !== 'RS256') return false;
  if (!keys) {
    // Sudah punya salinan: kid tak dikenal (bisa token palsu) atau salinan lebih dari 1 jam hanya memicu
    // pengambilan ulang paling sering sekali per 5 menit, supaya token acak tidak membanjiri GitHub.
    const want = !jwks || ((now - jwks.at > 3600e3 || !jwks.keys.some((k) => k.kid === head.kid)) && now - jwksTry > JWKS_RETRY);
    if (want) {
      if (jwks) jwksTry = now;
      try {
        const r = await fetch(`${GH_ISS}/.well-known/jwks`, { signal: AbortSignal.timeout(8000) });
        const j = r.ok ? await r.json().catch(() => null) : null;
        // Salinan hanya diganti dengan daftar kunci yang benar; galat atau daftar kosong tidak menghapus kunci lama
        if (Array.isArray(j?.keys) && j.keys.length) jwks = { at: now, keys: j.keys };
      } catch (e) {
        if (!jwks) throw e;
      }
    }
    keys = jwks?.keys || [];
  }
  const jwk = keys.find((k) => k.kid === head.kid);
  if (!jwk) return false;
  const ok = crypto.verify('RSA-SHA256', Buffer.from(`${parts[0]}.${parts[1]}`), crypto.createPublicKey({ key: jwk, format: 'jwk' }), b64u(parts[2]));
  if (!ok) return false;
  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  return claims.iss === GH_ISS && aud.includes(GH_AUD) && claims.exp * 1000 > now
    && String(claims.repository || '').toLowerCase() === REPO() && claims.ref === 'refs/heads/main';
}

const MODELS = () => (process.env.AWK_TRANSLATE_MODEL || 'google/gemini-3.8-flash,google/gemini-3-flash,deepseek/deepseek-v4-flash,google/gemini-3.5-flash-lite')
  .split(',').map((s) => s.trim()).filter(Boolean);
const MAX_LINES = 80;
const MAX_CHARS = 400;
// Fungsi ini dibatasi 60 dtk (vercel.json maxDuration). Terjemahan berhenti rapi sekitar 45 dtk dengan jawaban
// 429 "sibuk" (app menunggu lalu mencoba lagi), daripada diputus Vercel tanpa jawaban JSON.
export const DEADLINE_MS = 45000;
const busy = (res, detail) => res.status(429).json({ error: 'sibuk', detail: String(detail || 'waktu server hampir habis').slice(0, 200) });



export function token(req) {
  return process.env.AI_GATEWAY_API_KEY || req.headers['x-vercel-oidc-token'] || process.env.VERCEL_OIDC_TOKEN || '';
}


async function ask(model, key, body, ms = 45000) {
  const r = await fetch('https://ai-gateway.vercel.sh/v1/chat/completions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model,
      temperature: 0.6,
      response_format: { type: 'json_object' },
      messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: JSON.stringify(body) }],
    }),
    signal: AbortSignal.timeout(ms),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const e = new Error(j?.error?.message || `AI Gateway ${r.status}`);
    e.status = r.status;
    throw e;
  }
  return j?.choices?.[0]?.message?.content || '';
}

export default async function handler(req, res) {
  const deadline = Date.now() + DEADLINE_MS;
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Awk-Key, Authorization');
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'metode' });

  const bearer = /^Bearer (.+)$/i.exec(req.headers.authorization || '')?.[1];
  if (bearer) {
    if (!(await githubOk(bearer).catch(() => false))) return res.status(401).json({ error: 'token_github_salah' });
  } else {
    const want = process.env.AWK_TRANSFER_KEY || '';
    if (!want) return res.status(503).json({ error: 'kunci_belum_diatur' });
    if (!sameKey(req.headers['x-awk-key'], want)) return res.status(401).json({ error: 'kunci_salah' });
  }

  let b = req.body;
  if (typeof b === 'string') { try { b = JSON.parse(b); } catch { b = null; } }
  const lines = Array.isArray(b?.lines) ? b.lines.slice(0, MAX_LINES).map((x) => String(x ?? '').slice(0, MAX_CHARS)) : [];
  if (!lines.length) return res.status(400).json({ error: 'kosong' });
  const ctx = Array.isArray(b?.ctx) ? b.ctx.slice(-3).map((x) => String(x ?? '').slice(0, MAX_CHARS)) : [];
  const after = Array.isArray(b?.after) ? b.after.slice(0, 3).map((x) => String(x ?? '').slice(0, MAX_CHARS)) : [];
  const title = String(b?.title || '').slice(0, 200);

  // Kunci Gemini (Google AI Studio, gratis) didahulukan kalau diisi di Vercel
  if (process.env.GEMINI_API_KEY) {
    try {
      const r = await makeGemini({ key: process.env.GEMINI_API_KEY, model: process.env.AWK_GEMINI_MODEL || '', deadline })({ lines, ctx, after, title });
      return res.status(200).json(r);
    } catch (e) {
      // Tenggat tercapai: tidak ada waktu untuk mencoba AI Gateway
      if (e.busy) return busy(res, e.message);
      if (!token(req)) return res.status(e.quota ? 429 : 502).json({ error: e.quota ? 'sibuk' : 'ai_gagal', detail: String(e.message).slice(0, 200) });
    }
  }
  const key = token(req);
  if (!key) return res.status(503).json({ error: 'ai_belum_aktif' });

  const body = { ...(title ? { judul: title } : {}), ...(ctx.length ? { konteks_sebelumnya: ctx } : {}), lines, ...(after.length ? { konteks_sesudahnya: after } : {}) };
  let last = null;
  for (const model of MODELS()) {
    for (let tryNo = 0; tryNo < 2; tryNo++) {
      const left = deadline - Date.now();
      if (left < 3000) return busy(res);
      try {
        const t = readAnswer(await ask(model, key, body, Math.min(45000, left)), lines.length);
        if (t) return res.status(200).json({ t, model });
        last = { status: 502, error: 'jawaban_tidak_cocok' };
      } catch (e) {
        if (!e.status && Date.now() >= deadline - 1000) return busy(res);
        last = { status: e.status || 502, error: e.status === 429 ? 'sibuk' : e.status === 401 || e.status === 403 ? 'ai_ditolak' : 'ai_gagal', detail: String(e.message || e).slice(0, 200) };
        if (e.status === 429) return res.status(429).json(last);
        break; // model ini tidak bisa dipakai (mis. bukan model paket gratis): coba model berikutnya
      }
    }
  }
  return res.status(last?.status === 401 || last?.status === 403 ? 503 : 502).json(last || { error: 'ai_gagal' });
}
