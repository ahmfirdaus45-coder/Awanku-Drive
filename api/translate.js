// Terjemahkan baris subtitel ke bahasa Indonesia santai lewat Vercel AI Gateway.
//
//   POST /api/translate  (X-Awk-Key)  { lines: [teks], ctx?: [teks sebelumnya], title?: nama video }
//     -> { t: [terjemahan], model }   jumlah & urutan sama dengan lines
//
// Tidak perlu kunci API: di Vercel, fungsi ini otomatis membawa token OIDC proyek (header
// x-vercel-oidc-token) yang diterima AI Gateway. Biayanya memakai kredit AI Gateway tim (paket gratis
// $5 per bulan; tanpa kredit dibeli, permintaan ditolak, bukan ditagih). AI_GATEWAY_API_KEY dipakai kalau diisi.
// Model bisa diganti lewat env AWK_TRANSLATE_MODEL (beberapa dipisah koma, dicoba berurutan).
import { sameKey } from './transfer.js';

const MODELS = () => (process.env.AWK_TRANSLATE_MODEL || 'google/gemini-3.5-flash-lite,deepseek/deepseek-v4-flash,alibaba/qwen3.7-flash')
  .split(',').map((s) => s.trim()).filter(Boolean);
const MAX_LINES = 80;
const MAX_CHARS = 400;

export const SYSTEM = `Kamu penerjemah subtitle film, drama, dan anime ke bahasa Indonesia sehari-hari, seperti fansub Indonesia yang enak dibaca.
Aturan:
- Bahasanya santai dan natural, tidak kaku dan tidak terlalu formal. Pakai "aku/kamu" untuk obrolan biasa, "gue/lo" kalau karakternya memang gaul atau kasar, dan bahasa sopan hanya kalau situasinya formal (atasan, raja, guru).
- Hindari kata baku yang terasa seperti terjemahan mesin: "Anda" (kecuali sangat formal), "engkau", "tidaklah", "apakah kamu", "adalah" yang tidak perlu. Contoh: "Are you okay?" -> "Kamu nggak apa-apa?", "I don't know" -> "Nggak tahu", "Let's go!" -> "Ayo!".
- Singkat seperti subtitle: jangan menambah penjelasan, jangan menyensor, jangan menambah tanda kutip.
- Nama orang, nama tempat, nama jurus, dan honorifik Jepang (-san, -kun, -chan, senpai, sensei) dibiarkan.
- Pertahankan pemisah baris (\\n) di dalam tiap item kalau ada.
- Jawab HANYA JSON: {"t": [...]} berisi terjemahan dengan jumlah item persis sama dan urutan sama dengan "lines".`;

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
      temperature: 0.4,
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
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Awk-Key');
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'metode' });

  const want = process.env.AWK_TRANSFER_KEY || '';
  if (!want) return res.status(503).json({ error: 'kunci_belum_diatur' });
  if (!sameKey(req.headers['x-awk-key'], want)) return res.status(401).json({ error: 'kunci_salah' });

  let b = req.body;
  if (typeof b === 'string') { try { b = JSON.parse(b); } catch { b = null; } }
  const lines = Array.isArray(b?.lines) ? b.lines.slice(0, MAX_LINES).map((x) => String(x ?? '').slice(0, MAX_CHARS)) : [];
  if (!lines.length) return res.status(400).json({ error: 'kosong' });
  const ctx = Array.isArray(b?.ctx) ? b.ctx.slice(-3).map((x) => String(x ?? '').slice(0, MAX_CHARS)) : [];
  const title = String(b?.title || '').slice(0, 200);

  const key = token(req);
  if (!key) return res.status(503).json({ error: 'ai_belum_aktif' });

  const body = { ...(title ? { judul: title } : {}), ...(ctx.length ? { konteks_sebelumnya: ctx } : {}), lines };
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
