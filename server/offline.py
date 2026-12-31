#!/usr/bin/env python3
"""Penerjemah Inggris -> Indonesia tanpa layanan luar (model Opus-MT en-id, Apache 2.0 / CC BY 4.0, dijalankan CTranslate2 di CPU).

  offline.py siapkan <folder>   unduh model (diperiksa sidik jarinya) dan ubah ke bentuk ringan, sekali saja
  offline.py <folder>           stdin JSON {"lines": [...]} -> stdout JSON {"t": [...]}
"""
import hashlib, json, os, re, shutil, subprocess, sys, urllib.request, zipfile

URL = 'https://object.pouta.csc.fi/OPUS-MT-models/en-id/opus-2019-12-18.zip'
# Yang diperiksa berkas model di dalamnya, bukan zip-nya: 28 Des 2026 pembuatnya menambah berkas lisensi, jadi sidik jari zip
# berubah padahal modelnya sama persis, dan penerjemahnya menolak dipasang. Hanya berkas di daftar ini yang dikeluarkan.
SHA = {
    'opus.spm32k-spm32k.transformer-align.model1.npz.best-perplexity.npz': 'b26de8ffd141b0996bff4922a0c30b0458eb26e7048151f9639b51df9d5f87f7',
    'opus.spm32k-spm32k.vocab.yml': '738b824fa7da9da30209e4790ecb713ee22b22079d92ac0871cf95ed503655bc',
    'decoder.yml': '29ddfbbf6e9e97f160da3dfb0854d32069af9cddca00cf45eaffd2c44c6a619d',
    'source.spm': 'e88300911c2c573ec5526777a1e84bae698d20925b82dcef9c7248bb0e537ed0',
    'target.spm': '2a8fefe71c7f26cb0c6aa1b9f0cc0f8d18006b20fe41c547af7f25b9c8333465',
}


def siapkan(d):
    if os.path.exists(os.path.join(d, 'model', 'model.bin')) and os.path.exists(os.path.join(d, 'target.spm')):
        return
    shutil.rmtree(d, ignore_errors=True)
    raw = os.path.join(d, 'raw')
    os.makedirs(raw)
    z = os.path.join(d, 'm.zip')
    with urllib.request.urlopen(URL, timeout=60) as r, open(z, 'wb') as f:
        while True:
            b = r.read(1 << 20)
            if not b:
                break
            f.write(b)
    with zipfile.ZipFile(z) as q:
        for n, sha in SHA.items():
            h = hashlib.sha256()
            with q.open(n) as a, open(os.path.join(raw, n), 'wb') as f:
                while b := a.read(1 << 20):
                    h.update(b)
                    f.write(b)
            if h.hexdigest() != sha:
                raise SystemExit('model tidak sama dengan yang diharapkan')
    subprocess.run([sys.executable, '-c', 'from ctranslate2.converters.opus_mt import main; main()', '--model_dir', raw,
                    '--output_dir', os.path.join(d, 'model.tmp'), '--quantization', 'int8', '--force'], check=True, stdout=subprocess.DEVNULL)
    for n in ('source.spm', 'target.spm'):
        shutil.copy(os.path.join(raw, n), d)
    os.replace(os.path.join(d, 'model.tmp'), os.path.join(d, 'model'))
    shutil.rmtree(raw)
    os.remove(z)


# Model ini sering membuang kalimat kedua, jadi tiap kalimat diterjemahkan sendiri lalu disambung lagi
SPLIT = re.compile(r'(?<=[.!?…])["\')\]]*\s+(?=["\'(\[]*[A-Z0-9])')
ABBR = re.compile(r'\b(Mr|Mrs|Ms|Dr|St|Prof|No)\.$')


def pecah(t):
    out, a = [], 0
    for m in SPLIT.finditer(t):
        if ABBR.search(t[a:m.start()]):
            continue
        s = t[a:m.end()].strip()
        if s:
            out.append(s)
        a = m.end()
    s = t[a:].strip()
    return out + [s] if s else out


def lipat(t, n=42):
    """Baris panjang dibagi dua di spasi terdekat ke tengah."""
    if len(t) <= n:
        return t
    sp = [i for i, c in enumerate(t) if c == ' ']
    if not sp:
        return t
    k = min(sp, key=lambda i: abs(i - len(t) / 2))
    return t[:k] + '\n' + t[k + 1:]


def main(d):
    import ctranslate2, sentencepiece as sp
    src = sp.SentencePieceProcessor(os.path.join(d, 'source.spm'))
    tgt = sp.SentencePieceProcessor(os.path.join(d, 'target.spm'))
    tr = ctranslate2.Translator(os.path.join(d, 'model'), compute_type='int8')
    lines = json.load(sys.stdin)['lines']
    jobs, rows = [], []
    for x in lines:
        # Dua pembicara ("- ...") tetap per baris; selain itu baris yang dilipat disatukan dulu supaya kalimatnya utuh
        ls = [l.strip() for l in x.split('\n') if l.strip()]
        talk = len(ls) > 1 and all(re.match(r'[-–—]', l) for l in ls)
        row = []
        for l in ls if talk else [' '.join(ls)]:
            dash = '- ' if talk else ''
            parts = pecah(re.sub(r'^[-–—]\s*', '', l) if talk else l)
            row.append((dash, [len(jobs) + i if re.search(r'[A-Za-z]', p) else p for i, p in enumerate(parts)]))
            jobs += parts
        rows.append((talk, row))
    ask = [i for i, p in enumerate(jobs) if re.search(r'[A-Za-z]', p)]
    res = tr.translate_batch([src.encode(jobs[i], out_type=str) for i in ask], beam_size=4, repetition_penalty=1.1,
                             max_batch_size=1024, batch_type='tokens', max_decoding_length=200) if ask else []
    got = {i: tgt.decode(r.hypotheses[0]).strip() or jobs[i] for i, r in zip(ask, res)}
    out = []
    for talk, row in rows:
        ls = [dash + ' '.join(got[p] if isinstance(p, int) else p for p in parts) for dash, parts in row]
        out.append('\n'.join(ls) if talk else lipat(' '.join(ls)))
    json.dump({'t': out}, sys.stdout)


if __name__ == '__main__':
    siapkan(sys.argv[2]) if sys.argv[1] == 'siapkan' else main(sys.argv[1])
