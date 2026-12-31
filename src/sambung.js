// Satu kalimat sering terbagi ke beberapa baris subtitel ("I was waiting" / "for you all day."). Penerjemah cadangan tidak
// melihat baris lain, jadi potongannya diterjemahkan sendiri-sendiri dan artinya tidak nyambung (Iyos 31 Des).
// Di sini potongan satu kalimat disatukan, diterjemahkan utuh, lalu dibagi lagi ke baris-baris semula.

const END = /[.!?。！？♪~〜]["'”’)\]]*$/;
const CONT = /(?:,|\b(?:and|or|but|so|because|if|when|while|that|than|to|of|in|on|at|for|with|from|by|the|a|an|my|your|his|her|our|their|is|are|was|were|be|will|would|can|could|should|have|has|had|not|very|just|i|you|we|they))$/i;
const MAX = 4, LEN = 260;
const flat = (t) => t.replace(/\s*\n\s*/g, ' ').trim();
const talk = (t) => /^\s*[-–—]/.test(t) || /^\s*[([♪]/.test(t);

/** Baris k menyambung ke baris berikutnya? */
export function nyambung(a, b) {
  a = flat(a); b = flat(b);
  if (!a || !b || talk(a) || talk(b) || !/[A-Za-z]/.test(a) || !/[A-Za-z]/.test(b)) return false;
  const kecil = /^["'“‘]?[a-z]/.test(b) || /^(?:\.\.\.|…)\s*[a-z]/.test(b);
  if (/(?:\.\.\.|…)$/.test(a)) return kecil; // "If you… / come closer": ditandai bersambung
  if (END.test(a)) return false;
  return kecil || CONT.test(a);
}

/** Bagi terjemahan `t` ke n baris sebanding panjang baris aslinya, di batas kata; tanda baca di dekatnya didahulukan. */
export function bagi(t, lens) {
  const w = t.split(/\s+/).filter(Boolean), n = lens.length;
  if (w.length < n) return null;
  const tot = lens.reduce((a, b) => a + b, 0) || 1, all = w.join(' ').length;
  const out = [];
  let at = 0, acc = 0;
  for (let k = 0; k < n - 1; k++) {
    acc += lens[k];
    const want = acc / tot * all;
    let best = at + 1, score = Infinity;
    for (let i = at + 1; i <= w.length - (n - 1 - k); i++) {
      const pos = w.slice(0, i).join(' ').length;
      const s = Math.abs(pos - want) - (/[,;:.!?…]$/.test(w[i - 1]) ? 8 : 0);
      if (s < score) { score = s; best = i; }
    }
    out.push(w.slice(at, best).join(' '));
    at = best;
  }
  out.push(w.slice(at).join(' '));
  return out;
}

/** Bungkus penerjemah per baris ({ lines } -> { t }) supaya kalimat yang terpotong diterjemahkan utuh. Jumlah baris tetap. */
export function sambung(call) {
  return async (body) => {
    const L = body.lines, G = [];
    for (let i = 0; i < L.length;) {
      let j = i + 1, len = L[i].length;
      while (j < L.length && j - i < MAX && len + L[j].length < LEN && nyambung(L[j - 1], L[j])) len += L[j++].length;
      G.push([i, j]);
      i = j;
    }
    const lines = G.map(([a, b]) => (b - a === 1 ? L[a] : L.slice(a, b).map((x) => flat(x).replace(/(?:\.\.\.|…)$/, '').replace(/^(?:\.\.\.|…)\s*/, '')).join(' ')));
    const r = await call({ ...body, lines });
    if (!Array.isArray(r?.t) || r.t.length !== lines.length) return { ...r, t: null };
    const t = new Array(L.length);
    G.forEach(([a, b], k) => {
      if (b - a === 1) { t[a] = r.t[k]; return; }
      const s = flat(String(r.t[k] || '')), parts = bagi(s, L.slice(a, b).map((x) => flat(x).length));
      // Hasilnya lebih pendek dari jumlah barisnya: kalimat utuh tampil di tiap baris daripada kosong
      for (let i = a; i < b; i++) t[i] = parts ? parts[i - a] : s;
    });
    return { ...r, t };
  };
}
