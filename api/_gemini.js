// Penerjemah lewat Gemini API Google (kunci gratis dari Google AI Studio, tanpa kartu kredit).
// Dipakai server penerjemah massal di GitHub Actions (secret GEMINI_API_KEY) dan, kalau env yang sama diisi
// di Vercel, juga oleh /api/translate. Model "flash" terbaru dipilih otomatis dari daftar model kunci itu.
import { SYSTEM, readAnswer } from './_prompt.js';

/** Petunjuk OCR subtitel gambar (PGS/VobSub): salin teksnya apa adanya, jangan diterjemahkan. */
export const OCR_SYSTEM = `Kamu membaca teks subtitle film/anime dari gambar (OCR). Tiap gambar berisi satu subtitle.
Tulis teks di tiap gambar PERSIS seperti tertulis, dalam bahasa aslinya. JANGAN menerjemahkan, jangan meringkas, jangan menambah apa pun.
Pisahkan baris dengan \\n sesuai baris di gambar. Tanda baca dan huruf besar-kecil ikuti gambar. Huruf miring tidak perlu ditandai.
Kalau gambar tidak berisi tulisan yang bisa dibaca, isi "".
Jawab HANYA JSON: {"t": [...]} dengan jumlah item persis sama dengan jumlah gambar, urut sesuai nomor gambar.`;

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
  let quotaHit = false;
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
  /** Tanya model (urut dari yang terbaik, lewati yang mati). parts: isi pesan; n: jumlah jawaban yang diharapkan. */
  const ask = async (system, parts, n, temperature) => {
    let last = null;
    for (const m of (await list()).filter((x) => !dead.has(x))) {
      for (let a = 0; a < 6; a++) {
        const r = await fetchFn(`${API}/models/${m}:generateContent`, {
          method: 'POST',
          headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: system }] },
            contents: [{ role: 'user', parts }],
            generationConfig: { temperature, responseMimeType: 'application/json' },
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
          if (quotaGone(raw) || a >= 3) { dead.add(m); quotaHit = true; last = Object.assign(new Error(`Gemini: jatah habis (${msg.slice(0, 160)})`), { stop: true, quota: true }); onModel?.(m, 'jatah habis'); break; }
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
    // Semua model mati (jatah habis atau tidak tersedia): berhenti di run ini, jangan dihitung sebagai video gagal
    if ((await list()).every((x) => dead.has(x))) throw Object.assign(new Error(`Gemini: jatah gratis semua model habis untuk hari ini${quotaHit ? '' : ' (tidak ada model yang bisa dipakai)'}`), { stop: true, quota: quotaHit });
    throw last || new Error('Gemini gagal');
  };
  const translate = async (body) => {
    const prompt = JSON.stringify({ ...(body.title ? { judul: body.title } : {}), ...(body.ctx?.length ? { konteks_sebelumnya: body.ctx } : {}), lines: body.lines, ...(body.after?.length ? { konteks_sesudahnya: body.after } : {}) });
    return ask(SYSTEM, [{ text: prompt }], body.lines.length, 0.6);
  };
  /** Baca teks subtitel dari gambar PNG (OCR), tanpa diterjemahkan. -> { t: [...] } satu teks per gambar. */
  translate.ocr = async (pngs) => {
    const parts = [];
    pngs.forEach((b, i) => { parts.push({ text: `Gambar ${i + 1}:` }, { inlineData: { mimeType: 'image/png', data: Buffer.from(b).toString('base64') } }); });
    parts.push({ text: `Ada ${pngs.length} gambar. Jawab {"t": [...]} berisi ${pngs.length} teks, urut sesuai nomor gambar.` });
    return ask(OCR_SYSTEM, parts, pngs.length, 0);
  };
  return translate;
}
