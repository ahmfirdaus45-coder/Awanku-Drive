// Daftar judul yang subtitlenya menempel di gambar (hardsub), supaya pemilik Drive bisa mengganti filenya.
// Sumbernya tanda dari server di tiap video (lihat planHardsub di server/subs.js): sb 1 = tidak punya subtitle teks,
// si 1 = MKV juga tidak punya subtitle gambar, hs 2 = tulisan di gambarnya sudah terbaca, hs 1 = tidak ada tulisan.
//   pasti: tulisannya sudah dibaca server (hs 2; tanda ini milik videonya, jadi hilang sendiri kalau filenya diganti)
//   duga:  tidak punya subtitle terpisah sama sekali, tapi gambarnya belum dibaca server
import { findSubs } from './subs.js';

const VIDEO = /\.(mkv|mp4|m4v|mov|webm|avi|ts)$/i;
const byName = (a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });

/** Wilayahnya sama dengan server: kategori Anime dan Movie di dalam folder AniDrive. */
export function hardsubTitles(items) {
  const list = [...items];
  const dirs = new Map(list.filter((x) => x.k === 'folder').map((x) => [x.id, x]));
  const memo = new Map();
  // Folder dari akar sampai `id`, atau null kalau ada yang di sampah / induknya hilang
  const chain = (id) => {
    if (!id || id === 'root') return [];
    if (memo.has(id)) return memo.get(id);
    memo.set(id, null); // induk melingkar dianggap hilang
    const d = dirs.get(id);
    const up = d && !d.t ? chain(d.p) : null;
    const r = up ? [...up, d] : null;
    memo.set(id, r);
    return r;
  };
  const sib = new Map();
  const live = list.filter((x) => x.k === 'file' && !x.t && !x.vh && !x.broken && x.n);
  for (const x of live) { const l = sib.get(x.p); if (l) l.push(x); else sib.set(x.p, [x]); }
  const out = new Map();
  for (const f of live) {
    if (!VIDEO.test(f.n)) continue;
    const c = chain(f.p);
    if (!c) continue;
    const a = c.findIndex((d) => /^\s*anidrive\s*$/i.test(d.n));
    const k = a < 0 ? -1 : c.findIndex((d, i) => i > a && /anime|movie/i.test(d.n) && !/hentai/i.test(d.n));
    if (k < 0) continue;
    const top = c[k + 1]; // folder judul; video yang langsung di folder kategori = judul sendiri
    const key = top ? top.id : f.id;
    let t = out.get(key);
    if (!t) out.set(key, (t = { id: key, cat: c[k].n.trim(), title: (top ? top.n : f.n.replace(VIDEO, '')).trim(), total: 0, eps: [] }));
    t.total++;
    const subs = findSubs(f, sib.get(f.p));
    const read = f.hs === 2;
    // Tidak punya subtitle terpisah, tidak ada di dalam filenya, dan belum dibaca server
    const guess = !read && !subs.length && f.sb === 1 && f.hs !== 1 && (!/\.mkv$/i.test(f.n) || f.si === 1);
    if (read || guess) t.eps.push({ n: [...c.slice(k + 2).map((d) => d.n), f.n].join(' / '), sure: read });
  }
  return [...out.values()].filter((t) => t.eps.length).map((t) => {
    t.eps.sort((x, y) => byName(x.n, y.n));
    return { ...t, sure: t.eps.some((e) => e.sure) };
  }).sort((x, y) => byName(x.cat, y.cat) || (y.sure - x.sure) || byName(x.title, y.title));
}

/** Teks daftar untuk disalin (mis. ke catatan atau chat). */
export function hardsubText(titles) {
  const L = [];
  let cat = null;
  for (const t of titles) {
    if (t.cat !== cat) { if (cat != null) L.push(''); cat = t.cat; L.push(`${cat}:`); }
    L.push(`- ${t.title} (${t.eps.length} dari ${t.total} video${t.sure ? '' : ', belum dicek'})`);
  }
  return L.join('\n');
}
