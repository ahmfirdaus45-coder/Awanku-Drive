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

// Server penerjemah massal (GitHub Actions repo ini, branch main) masuk dengan token OIDC GitHub, bukan
// kunci pemindahan: token itu ditandatangani GitHub dan menyebut repo serta branch asalnya, jadi fork atau
// branch lain tidak bisa memakainya, dan tidak perlu secret tambahan.
const GH_ISS = 'https://token.actions.githubusercontent.com';
export const GH_AUD = 'awanku-drive-translate';
const REPO = () => (process.env.AWK_GITHUB_REPO || 'ahmfirdaus45-coder/awanku-drive').toLowerCase();
let jwks = null; // { at, keys }
const b64u = (s) => Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64');

/** Periksa token OIDC GitHub Actions. keys: daftar JWK (untuk tes); kalau kosong diambil dari GitHub. */
export async function githubOk(token, { keys = null, now = Date.now() } = {}) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) return false;
  let head, claims;
  try { head = JSON.parse(b64u(parts[0])); claims = JSON.parse(b64u(parts[1])); } catch { return false; }
  if (head.alg !== 'RS256') return false;
  if (!keys) {
    if (!jwks || now - jwks.at > 3600e3 || !jwks.keys.some((k) => k.kid === head.kid)) {
      const r = await fetch(`${GH_ISS}/.well-known/jwks`, { signal: AbortSignal.timeout(8000) });
      jwks = { at: now, keys: (await r.json()).keys || [] };
    }
    keys = jwks.keys;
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

export const SYSTEM = `Kamu penerjemah fansub Indonesia yang berpengalaman. Tugasmu menerjemahkan baris subtitle anime, film, dan drama ke bahasa Indonesia obrolan sehari-hari, persis seperti fansub Indonesia yang enak ditonton, bukan terjemahan buku pelajaran.

Gaya bahasa (paling penting):
- Santai dan luwes, seperti orang Indonesia ngobrol beneran. Pakai kata sehari-hari: nggak, udah, aja, banget, kok, sih, dong, deh, kan, ya, lho, gimana, kenapa, makasih, bentar, kayak, emang, cuma, terus, soalnya.
- Kata ganti: "aku/kamu" untuk obrolan biasa; "gue/lo" kalau karakternya kasar, preman, atau gaul banget; "saya/Anda" HANYA kalau memang sangat resmi (ke raja, atasan, pelanggan).
- JANGAN pakai gaya baku/kaku: hindari "Anda" (selain sangat resmi), "engkau", "tidaklah", "-lah" di kata kerja perintah (contoh: "Puaslah", "Pergilah"), "apakah kamu", "akan" yang nggak perlu, "sangat", "adalah", "dapat", "mengapa", "bagaimana", "tidak", "sudah", "telah", "saja", "hanya", "seperti" (pakai versi santainya).
- Ikuti makna dan nada, bukan kata per kata. Ungkapan dan idiom diganti padanan Indonesia yang wajar.
- Lirik lagu: terjemahkan luwes dan enak dibaca, nggak harus harfiah.
- Singkat seperti subtitle. Jangan menambah penjelasan, catatan, tanda kutip, atau sensor.
- Nama orang, tempat, jurus, judul, dan honorifik Jepang (-san, -kun, -chan, -sama, senpai, sensei, onii-chan) dibiarkan apa adanya.
- Kalau sebuah baris bukan bahasa asing yang perlu diterjemahkan (romaji lirik Jepang, nama, suara efek), kembalikan apa adanya.

Contoh:
"Are you okay?" -> "Kamu nggak apa-apa?"
"I don't know." -> "Nggak tahu."
"What are you doing here?" -> "Ngapain kamu di sini?"
"I'll settle for convenience store pudding." -> "Puding minimarket juga udah cukup kok."
"Leave me alone!" -> "Jangan ganggu aku!"
"That's not what I meant." -> "Bukan gitu maksudku."
"Seriously? You're kidding me." -> "Serius? Bercanda, kan?"
"Thank you for the meal." -> "Makasih makanannya."
"We have no choice but to go." -> "Mau nggak mau kita harus pergi."
"Shut up and get out of my way!" (karakter kasar) -> "Diem lo, minggir!"

Masukan berupa JSON: "lines" = baris yang harus diterjemahkan; "konteks_sebelumnya" dan "konteks_sesudahnya" = baris di sekitarnya, hanya untuk memahami alur (JANGAN diterjemahkan dan jangan dimasukkan ke jawaban).
Pertahankan pemisah baris (\\n) di dalam tiap item kalau ada.
Jawab HANYA JSON: {"t": [...]} berisi terjemahan dengan jumlah item persis sama dan urutan sama dengan "lines".`;

export function token(req) {
  return process.env.AI_GATEWAY_API_KEY || req.headers['x-vercel-oidc-token'] || process.env.VERCEL_OIDC_TOKEN || '';
}

/** Ambil {"t": [...]} dari jawaban model (kadang dibungkus ```json). */
export function readAnswer(text, n) {
  const s = String(text || '');
  const a = s.indexOf('{'), b = s.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  try {
    const j = JSON.parse(s.slice(a, b + 1));
    const t = Array.isArray(j) ? j : j.t;
    if (!Array.isArray(t) || t.length !== n) return null;
    return t.map((x) => (typeof x === 'string' ? x : String(x ?? '')));
  } catch { return null; }
}

async function ask(model, key, body) {
  const r = await fetch('https://ai-gateway.vercel.sh/v1/chat/completions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model,
      temperature: 0.6,
      response_format: { type: 'json_object' },
      messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: JSON.stringify(body) }],
    }),
    signal: AbortSignal.timeout(45000),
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

  const key = token(req);
  if (!key) return res.status(503).json({ error: 'ai_belum_aktif' });

  const body = { ...(title ? { judul: title } : {}), ...(ctx.length ? { konteks_sebelumnya: ctx } : {}), lines, ...(after.length ? { konteks_sesudahnya: after } : {}) };
  let last = null;
  for (const model of MODELS()) {
    for (let tryNo = 0; tryNo < 2; tryNo++) {
      try {
        const t = readAnswer(await ask(model, key, body), lines.length);
        if (t) return res.status(200).json({ t, model });
        last = { status: 502, error: 'jawaban_tidak_cocok' };
      } catch (e) {
        last = { status: e.status || 502, error: e.status === 429 ? 'sibuk' : e.status === 401 || e.status === 403 ? 'ai_ditolak' : 'ai_gagal', detail: String(e.message || e).slice(0, 200) };
        if (e.status === 429) return res.status(429).json(last);
        break; // model ini tidak bisa dipakai (mis. bukan model paket gratis): coba model berikutnya
      }
    }
  }
  return res.status(last?.status === 401 || last?.status === 403 ? 503 : 502).json(last || { error: 'ai_gagal' });
}
