// Penerjemah lewat Gemini API Google (kunci gratis dari Google AI Studio, tanpa kartu kredit).
// Dipakai server penerjemah massal di GitHub Actions (secret GEMINI_API_KEY) dan, kalau env yang sama diisi
// di Vercel, juga oleh /api/translate. Model "flash" terbaru dipilih otomatis dari daftar model kunci itu.
import { SYSTEM_NO, readAnswer, readNumbered } from './_prompt.js';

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

/**
 * deadline: batas waktu (ms epoch, Date.now()) untuk pemanggil yang punya batas durasi, mis. fungsi Vercel.
 * Kalau menunggu jatah per menit atau mengulang galat server akan melewatinya, langsung berhenti dengan galat
 * "sibuk" ({ quota, busy }) daripada fungsi diputus di tengah. Default 0 = tanpa tenggat (server penerjemah massal).
 */
export function makeGemini({ key, model = '', fetchFn = fetch, wait = sleep, onModel = null, deadline = 0, now = Date.now } = {}) {
  let models = model ? [model] : null;
  const left = () => (deadline ? deadline - now() : Infinity);
  const late = () => Object.assign(new Error('Gemini: sibuk, waktu server hampir habis'), { stop: true, quota: true, busy: true });
  // Jeda yang akan melewati tenggat tidak dijalankan
  const pause = async (ms) => { if (ms >= left()) throw late(); await wait(ms); };
  // Permintaan yang masih berjalan saat tenggat diputus, jadi fungsi tetap sempat menjawab
  const opts = (o) => { if (left() <= 0) throw late(); return deadline ? { ...o, signal: AbortSignal.timeout(Math.max(1, left())) } : o; };
  let quotaHit = false;
  const dead = new Set(); // model yang jatahnya habis (atau tidak ada jatah gratis) selama sesi ini
  const list = async () => {
    if (models) return models;
    const r = await fetchFn(`${API}/models?pageSize=200`, opts({ headers: { 'x-goog-api-key': key } })).catch((e) => {
      if (deadline && left() <= 0) throw late();
      throw e;
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(`Gemini: ${j?.error?.message || r.status}`), { stop: true });
    const names = (j.models || []).filter((m) => (m.supportedGenerationMethods || []).includes('generateContent')).map((m) => String(m.name).replace(/^models\//, ''));
    models = rankModels(names);
    if (!models.length) throw Object.assign(new Error('Gemini: tidak ada model Flash untuk kunci ini'), { stop: true });
    return models;
  };
  /** Tanya model (urut dari yang terbaik, lewati yang mati). parts: isi pesan; read(teks) -> hasil, atau null kalau tidak terbaca. */
  const ask = async (system, parts, read, temperature, { lite = false } = {}) => {
    let last = null, miss = 0;
    // lite: Flash Lite didahulukan (jauh lebih cepat untuk tugas sederhana seperti OCR, jatah hariannya lebih besar)
    const all = (await list()).filter((x) => !dead.has(x));
    const order = lite ? [...all.filter((x) => /lite/.test(x)), ...all.filter((x) => !/lite/.test(x))] : all;
    for (const m of order) {
      let here = 0;
      for (let a = 0; a < 6; a++) {
        const r = await fetchFn(`${API}/models/${m}:generateContent`, opts({
          method: 'POST',
          headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: system }] },
            contents: [{ role: 'user', parts }],
            generationConfig: { temperature, responseMimeType: 'application/json' },
          }),
        })).catch((e) => ({ ok: false, status: 0, json: async () => ({ error: { message: e.message } }) }));
        if (!r.ok && deadline && left() <= 0) throw late();
        const j = await r.json().catch(() => ({}));
        if (r.ok) {
          const text = (j.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('');
          const t = read(text);
          if (t) return { t, model: m };
          last = Object.assign(new Error('Gemini: jawaban tidak cocok'), { mismatch: true });
          if (++miss >= 3) throw last; // tetap tidak terbaca di dua model: jangan habiskan jatah
          if (++here >= 2) break; // coba model berikutnya
          continue;
        }
        const msg = j?.error?.message || `HTTP ${r.status}`;
        if (r.status === 429) {
          // Jatah harian habis, atau model ini tidak punya jatah gratis (limit 0): pakai model berikutnya.
          // Jatah per menit: tunggu sebentar lalu ulangi.
          const raw = JSON.stringify(j);
          if (quotaGone(raw) || a >= 3) { dead.add(m); quotaHit = true; last = Object.assign(new Error(`Gemini: jatah habis (${msg.slice(0, 160)})`), { stop: true, quota: true }); onModel?.(m, 'jatah habis'); break; }
          const d = Number(raw.match(/"retryDelay":"(\d+)/)?.[1] || 20);
          await pause((d + 2) * 1000);
          continue;
        }
        if (r.status >= 500 || r.status === 0) { await pause(5000 * (a + 1)); last = new Error(`Gemini: ${msg}`); continue; }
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
    const L = body.lines, N = L.length;
    const got = new Map(); // indeks -> terjemahan
    L.forEach((x, i) => { if (!String(x).trim()) got.set(i, x); });
    let model = '', asked = 0;
    const max = 6 + Math.ceil(N / 50); // batas permintaan untuk satu kiriman
    // Minta sekumpulan baris; yang belum terjawab diminta lagi. Kalau tidak ada satu pun yang terjawab (mis. ada kalimat
    // yang ditolak Gemini), kumpulannya dibelah dua supaya baris lain tetap dapat terjemahan.
    const solve = async (ix) => {
      if (!ix.length || asked >= max) return;
      asked++;
      const a = ix[0], b = ix[ix.length - 1], whole = b - a === N - 1;
      const ctx = whole || a === 0 ? body.ctx || [] : L.slice(Math.max(0, a - 3), a);
      const after = whole || b === N - 1 ? body.after || [] : L.slice(b + 1, b + 4);
      const prompt = JSON.stringify({ ...(body.title ? { judul: body.title } : {}), ...(ctx.length ? { konteks_sebelumnya: ctx } : {}), lines: Object.fromEntries(ix.map((i) => [i + 1, L[i]])), ...(after.length ? { konteks_sesudahnya: after } : {}) });
      let r = null;
      try {
        r = await ask(SYSTEM_NO, [{ text: prompt }], (text) => { const m = readNumbered(text, ix.map((i) => i + 1)); return m.size ? m : null; }, 0.6);
      } catch (e) { if (!e.mismatch) throw e; }
      if (r) { model = r.model; for (const [no, v] of r.t) got.set(no - 1, v); }
      const rest = ix.filter((i) => !got.has(i));
      if (!rest.length) return;
      if (r) return solve(rest);
      if (rest.length === 1) return; // satu baris yang tetap tidak terjawab: dibiarkan aslinya
      const h = Math.ceil(rest.length / 2);
      await solve(rest.slice(0, h));
      await solve(rest.slice(h));
    };
    await solve(L.map((_, i) => i).filter((i) => !got.has(i)));
    // Beberapa baris yang tetap kosong memakai teks aslinya; kalau banyak, hasilnya tidak layak disimpan
    if (N - got.size > Math.max(1, N * 0.05)) throw new Error('Gemini: jawaban tidak cocok');
    return { t: L.map((x, i) => got.get(i) ?? x), model };
  };
  /** Baca teks subtitel dari gambar PNG (OCR), tanpa diterjemahkan. -> { t: [...] } satu teks per gambar. */
  translate.ocr = async (pngs) => {
    const parts = [];
    pngs.forEach((b, i) => { parts.push({ text: `Gambar ${i + 1}:` }, { inlineData: { mimeType: 'image/png', data: Buffer.from(b).toString('base64') } }); });
    parts.push({ text: `Ada ${pngs.length} gambar. Jawab {"t": [...]} berisi ${pngs.length} teks, urut sesuai nomor gambar.` });
    return ask(OCR_SYSTEM, parts, (text) => readAnswer(text, pngs.length), 0, { lite: true });
  };
  return translate;
}
