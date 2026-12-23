// Penerjemah lewat Gemini API Google (kunci gratis dari Google AI Studio, tanpa kartu kredit).
// Dipakai server penerjemah massal di GitHub Actions (secret GEMINI_API_KEY) dan, kalau env yang sama diisi
// di Vercel, juga oleh /api/translate. Model "flash" terbaru dipilih otomatis dari daftar model kunci itu.
import { SYSTEM, readAnswer } from './_prompt.js';

const API = 'https://generativelanguage.googleapis.com/v1beta';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Galat 429 yang tidak akan pulih dalam beberapa menit: jatah harian, atau model tanpa jatah gratis (limit 0). */
export function quotaGone(raw) {
  return /PerDay|per ?day|daily/i.test(raw) || /"quotaValue":"0"|limit: ?0\b/.test(raw);
}

/** Urutan pilihan model: Flash versi tertinggi, lalu Flash Lite. Nama di luar pola dilewati. */
export function rankModels(names) {
  const ver = (n) => (n.match(/gemini-(\d+(?:\.\d+)?)-flash/) || [])[1];
  const ok = names.filter((n) => /^gemini-\d+(\.\d+)?-flash(-lite)?(-latest)?$/.test(n));
  return ok.sort((a, b) => (/lite/.test(a) - /lite/.test(b)) || parseFloat(ver(b)) - parseFloat(ver(a)));
}

export function makeGemini({ key, model = '', fetchFn = fetch, wait = sleep, onModel = null } = {}) {
  let models = model ? [model] : null;
  const dead = new Set(); // model yang jatahnya habis (atau tidak ada jatah gratis) selama sesi ini
  const list = async () => {
    if (models) return models;
    const r = await fetchFn(`${API}/models?pageSize=200`, { headers: { 'x-goog-api-key': key } });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(`Gemini: ${j?.error?.message || r.status}`), { stop: true });
    const names = (j.models || []).filter((m) => (m.supportedGenerationMethods || []).includes('generateContent')).map((m) => String(m.name).replace(/^models\//, ''));
    models = rankModels(names);
    if (!models.length) throw Object.assign(new Error('Gemini: tidak ada model Flash untuk kunci ini'), { stop: true });
    return models;
  };
  return async (body) => {
    const n = body.lines.length;
    const prompt = JSON.stringify({ ...(body.title ? { judul: body.title } : {}), ...(body.ctx?.length ? { konteks_sebelumnya: body.ctx } : {}), lines: body.lines, ...(body.after?.length ? { konteks_sesudahnya: body.after } : {}) });
    let last = null;
    for (const m of (await list()).filter((x) => !dead.has(x))) {
      for (let a = 0; a < 6; a++) {
        const r = await fetchFn(`${API}/models/${m}:generateContent`, {
          method: 'POST',
          headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: SYSTEM }] },
            contents: [{ role: 'user', parts: [{ text: prompt }] }],
            generationConfig: { temperature: 0.6, responseMimeType: 'application/json' },
          }),
        }).catch((e) => ({ ok: false, status: 0, json: async () => ({ error: { message: e.message } }) }));
        const j = await r.json().catch(() => ({}));
        if (r.ok) {
          const text = (j.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('');
          const t = readAnswer(text, n);
          if (t) return { t, model: m };
          last = new Error('Gemini: jawaban tidak cocok');
          continue;
        }
        const msg = j?.error?.message || `HTTP ${r.status}`;
        if (r.status === 429) {
          // Jatah harian habis, atau model ini tidak punya jatah gratis (limit 0): pakai model berikutnya.
          // Jatah per menit: tunggu sebentar lalu ulangi.
          const raw = JSON.stringify(j);
          if (quotaGone(raw) || a >= 3) { dead.add(m); last = Object.assign(new Error(`Gemini: jatah habis (${msg.slice(0, 160)})`), { stop: true, quota: true }); onModel?.(m, 'jatah habis'); break; }
          const d = Number(raw.match(/"retryDelay":"(\d+)/)?.[1] || 20);
          await wait((d + 2) * 1000);
          continue;
        }
        if (r.status >= 500 || r.status === 0) { await wait(5000 * (a + 1)); last = new Error(`Gemini: ${msg}`); continue; }
        if (/api key|API_KEY/i.test(msg)) throw Object.assign(new Error(`Gemini: kunci tidak berlaku (${msg.slice(0, 120)})`), { stop: true });
        if (r.status === 400 || r.status === 404) { dead.add(m); onModel?.(m, msg.slice(0, 80)); last = new Error(`Gemini: ${msg}`); break; } // model ini tidak bisa: coba berikutnya
        throw Object.assign(new Error(`Gemini: ${msg}`), { stop: true }); // 401/403: kunci salah
      }
    }
    throw last || new Error('Gemini gagal');
  };
}
