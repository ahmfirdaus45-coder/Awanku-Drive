// Info karya & sampul ASMR dari DLsite (permintaan Iyos 31 Des), untuk karya yang sudah ada di Drive dan memuat kode RJ/VJ/BJ.
// Disimpan sekali sebagai info.txt dan cover.jpg di folder karyanya, bentuk yang sudah dibaca AniDrive; milik sendiri tidak pernah ditimpa.
// Aturan DLsite untuk akses otomatis (https://www.dlsite.com/llms.txt): paling banyak 2 permintaan/detik dan 120/menit, halaman
// pencarian tidak boleh dibuka. Karya tanpa kode jadi tidak dicari, dan karya yang ditutup untuk wilayah server ini dilewati.
import fs from 'node:fs/promises';
import path from 'node:path';

const CODE = /(?<![a-z0-9])([RVB]J)(\d{6}|\d{8})(?!\d)/gi;
const IMG = /\.(jpe?g|png|webp|gif|bmp|avif|heic)$/i;
const MEDIA = /\.(mp3|m4a|aac|opus|ogg|oga|flac|wav|mkv|mp4|m4v|webm|avi|mov)$/i;
const DAY = 86400000;
const AGAIN = 30; // hari sebelum karya yang tidak ketemu dicari lagi
const BLN = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];

export const codesOf = (s) => [...new Set([...String(s || '').matchAll(CODE)].map((m) => (m[1] + m[2]).toUpperCase()))];
/** Karya dewasa yang tokohnya anak-anak menurut genrenya: tidak diambil apa pun. */
const minor = (w) => w.age_category !== 1 && (w.genres || []).some((g) => /\b(loli|shota)/i.test(g.name) || /ロリ|ショタ/.test(g.name));

/** Karya = folder tepat di bawah kategori ASMR. Hasil: { jobs: [{ dir, code, info, cover, mark }], tanpaKode }. */
export function planDlsite(files, folders, inCat, now = Date.now()) {
  const works = new Map();
  for (const f of files) {
    if (!f.n || f.broken || !inCat(f)) continue;
    const up = [];
    for (let d = folders.get(f.p), i = 0; d && i < 30; d = folders.get(d.p), i++) up.unshift(d);
    const below = up.slice(up.findIndex((d) => /asmr/i.test(d.n || '')) + 1);
    if (!below.length || below.some((d) => d.t)) continue; // file lepas: tidak punya folder untuk info & sampulnya
    const dir = below[0];
    if (!works.has(dir.id)) works.set(dir.id, { dir, files: [], names: new Set() });
    const w = works.get(dir.id);
    w.files.push(f);
    if (!f.t) w.names.add(f.n);
    below.slice(1).forEach((d) => w.names.add(d.n));
  }
  const jobs = [];
  let tanpaKode = 0;
  for (const w of works.values()) {
    const media = w.files.filter((f) => !f.t && MEDIA.test(f.n)).sort((a, b) => a.s - b.s);
    if (!media.length) continue;
    // Yang sudah pernah dibuang ke Sampah tidak dibuat lagi
    const info = !w.files.some((f) => f.p === w.dir.id && /^info\.txt$/i.test(f.n.trim()));
    const cover = !w.files.some((f) => IMG.test(f.n) && (!f.t || /^cover\.jpg$/i.test(f.n)));
    if (!info && !cover) continue;
    const own = codesOf(w.dir.n), code = own.length ? own : codesOf([...w.names].join('\n'));
    if (code.length !== 1) { tanpaKode++; continue; }
    if (media.some((f) => f.meta?.dl && now / DAY - f.meta.dl < AGAIN)) continue;
    jobs.push({ dir: w.dir, code: code[0], info, cover, mark: media[0] });
  }
  return { jobs, tanpaKode };
}

const clean = (s) => String(s || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
/** Isi info.txt. "Judul:" hanya kalau nama foldernya cuma kode; nama yang sudah diberikan sendiri tetap dipakai. */
export function infoText(w, ja, dirName, syn) {
  const by = (k) => (Array.isArray(w.creaters?.[k]) ? w.creaters[k] : []).map((x) => clean(x.name)).filter(Boolean).slice(0, 6).join(', ');
  const d = String(w.regist_date || '').match(/^(\d{4})-(\d\d)-(\d\d)/);
  const bare = !dirName.replace(CODE, '').replace(/[\s_\-.()[\]【】]+/g, '');
  const title = clean(w.work_name), orig = clean(ja?.work_name);
  const rows = [
    ['Circle', clean(w.maker_name)], ['Pengisi suara', by('voice_by')], ['Naskah', by('scenario_by')], ['Ilustrasi', by('illust_by')],
    ['Rilis', d ? `${+d[3]} ${BLN[d[2] - 1]} ${d[1]}` : ''], ['Genre', (w.genres || []).map((g) => clean(g.name)).filter(Boolean).slice(0, 12).join(', ')],
    [bare ? 'Nama asli' : 'Nama di DLsite', bare ? (orig !== title ? orig : '') : title], ['Kode DLsite', w.workno],
  ].filter((r) => r[1]).map((r) => `${r[0]}: ${r[1]}`);
  return [bare && title ? `Judul: ${title.slice(0, 120)}` : '', syn.slice(0, 700), rows.join('\n')].filter(Boolean).join('\n\n') + '\n';
}

/** Isi info & sampul yang belum ada. offline: penerjemah Inggris -> Indonesia untuk sinopsis. Hasil hanya angka. */
export async function dlsiteAll(drive, { inCat, offline, budget = 30 * 60000, log = console.log, signal, work = '/tmp/awk/dlsite', get = fetch, gap = 700 }) {
  const { jobs, tanpaKode } = planDlsite([...drive.files.values()], drive.folders, inCat);
  const S = { karya: jobs.length, info: 0, sampul: 0, tidak_ada: 0, dilewati: 0, gagal: 0, tanpa_kode: tanpaKode };
  log(`DLsite: ${jobs.length} karya ASMR belum lengkap, ${tanpaKode} karya tanpa kode yang jelas`);
  if (!jobs.length) return S;
  await fs.mkdir(work, { recursive: true });
  const t0 = Date.now();
  let last = 0;
  const ask = async (url) => {
    const w = last + gap - Date.now();
    if (w > 0) await new Promise((r) => setTimeout(r, w));
    last = Date.now();
    const r = await get(url, { headers: { 'user-agent': 'AwankuDrive/1.0 (koleksi pribadi)' }, signal: AbortSignal.any([AbortSignal.timeout(30000), ...(signal ? [signal] : [])]) });
    if (!r.ok) throw Object.assign(new Error('DLsite ' + r.status), { status: r.status });
    return r;
  };
  const product = async (code, locale) => { const d = await (await ask(`https://www.dlsite.com/maniax/api/=/product.json?workno=${code}&locale=${locale}`)).json(); return Array.isArray(d) ? d[0] : null; };
  const put = async (dir, name, data, mime) => { const f = path.join(work, name); await fs.writeFile(f, data); await drive.uploadFile(f, { name, parent: dir.id, mime, signal }); };
  let row = 0;
  for (const j of jobs) {
    if (signal?.aborted || Date.now() - t0 > budget || row >= 4) break;
    try {
      const w = await product(j.code, 'id_ID'); // genre berbahasa Indonesia; judul & sinopsis Inggris kalau ada, kalau tidak Jepang
      const no = !w?.work_name || minor(w);
      if (no) { S[w?.work_name ? 'dilewati' : 'tidak_ada']++; await drive.setMeta(j.mark, { dl: Math.floor(Date.now() / DAY) }); row = 0; continue; }
      if (j.info) {
        const ja = await product(j.code, 'ja_JP').catch(() => null);
        let syn = clean(w.intro_s);
        if (syn && !/[\u3040-\u30ff\u4e00-\u9fff]/.test(syn)) {
          const lines = syn.split(/(?<=[.!?])\s+/).flatMap((x) => x.match(/.{1,380}(?:\s|$)/g) || [x]).map((x) => x.trim()).filter(Boolean);
          syn = await offline({ lines }).then((r) => r.t.join(' '), () => syn); // penerjemah tidak bisa dipasang: Inggrisnya tetap berguna
        }
        await put(j.dir, 'info.txt', infoText(w, ja, j.dir.n, syn), 'text/plain');
        S.info++;
      }
      if (j.cover) {
        const u = w.image_main?.url ? new URL(w.image_main.url, 'https://img.dlsite.jp') : null;
        if (u && u.protocol === 'https:' && /(^|\.)dlsite\.(jp|com)$/.test(u.hostname)) {
          const r = await ask(u.href);
          const b = Buffer.from(await r.arrayBuffer());
          if (/^image\/jpe?g/i.test(r.headers.get('content-type') || '') && b.length > 1000 && b.length < 8e6) { await put(j.dir, 'cover.jpg', b, 'image/jpeg'); S.sampul++; }
        }
      }
      row = 0;
    } catch (e) {
      if (signal?.aborted) break;
      S.gagal++; row++; // empat kali berturut-turut: DLsite sedang menolak atau mati, lanjut run berikutnya
      log(`DLsite gagal: ${e.errorMessage || e.message}`);
      if ([401, 403, 429].includes(e.status)) break;
    }
  }
  await fs.rm(work, { recursive: true, force: true });
  log(`DLsite selesai: ${S.info} info, ${S.sampul} sampul, ${S.tidak_ada} tidak ada/dibatasi wilayah, ${S.dilewati} dilewati, ${S.gagal} gagal`);
  return S;
}
