#!/usr/bin/env python3
"""Suara -> teks berwaktu, tanpa layanan luar (Whisper medium, lisensi MIT, dijalankan faster-whisper di CPU).

  dengar.py siapkan   unduh modelnya sekali
  dengar.py <file>    stdout JSON {"lang", "dur", "seg": [{"a", "b", "t"}]} (milidetik)

Suara Inggris/Indonesia ditulis apa adanya; bahasa lain (hampir selalu Jepang) langsung diterjemahkan ke Inggris,
karena Whisper hanya bisa menerjemahkan ke Inggris. Inggris -> Indonesia dikerjakan offline.py.
"""
import json, os, re, subprocess, sys

MODEL, REV = 'Systran/faster-whisper-medium', '08e178d48790749d25932bbc082711ddcfdfbc4f'
# Kalimat yang dikarang Whisper waktu tidak ada orang bicara (terbawa dari video YouTube)
KARANG = re.compile(r"^\W*((thanks?|thank you)( you)?( so much| very much)? for (watching|viewing|listening)|please subscribe|(like|subscribe) (and|to) .*|subtitles? (by|provided)|(translated|captioned) by|see you (in the )?next (video|time)|www\.|music|applause)\b", re.I)


def model():
    from faster_whisper import WhisperModel
    from huggingface_hub import snapshot_download
    d = snapshot_download(MODEL, revision=REV)
    return WhisperModel(d, device='cpu', compute_type='int8', cpu_threads=max(1, (os.cpu_count() or 2) - 1))


def rapi(seg):
    """Buang karangan dan kalimat yang berulang terus (Whisper macet di bagian berbisik/tanpa suara orang)."""
    out = []
    for s in seg:
        t = re.sub(r'\s+', ' ', s['t']).strip()
        # "ah, ah, ah, ah, ..." cukup beberapa kali
        t = re.sub(r'\b(\w+(?:\W+\w+){0,3}?)(?:\W+\1\b){3,}', r'\1, \1, \1', t, flags=re.I)
        if not re.search(r'\w', t) or KARANG.match(t):
            continue
        k = re.sub(r'\W+', '', t).lower()
        if len(out) >= 2 and all(o['k'] == k for o in out[-2:]):
            out[-1]['b'] = s['b']
            continue
        out.append({'a': s['a'], 'b': max(s['b'], s['a'] + 700), 't': t, 'k': k})
    return [{'a': o['a'], 'b': o['b'], 't': o['t']} for o in out]


def pas(seg, suara):
    """Waktu dari Whisper sering melompati jeda sunyi (kalimat berikutnya dimulai sebelum jedanya). Geser ke bagian yang ada suaranya."""
    out = []
    for s in seg:
        x, y = s['a'], s['b']
        for (_, e), (n, _) in zip(suara, suara[1:]):  # jeda sunyi e..n
            if n - e < 1500:
                continue
            if x >= e - 1000 and x < n < y:
                x = n
            elif x < e < y <= n + 1000 and y > e + 1000:
                y = e + 300
        out.append({'a': x, 'b': max(y, x + 500), 't': s['t']})
    return out


def pecah(seg, n=90):
    """Baris panjang dibagi per kalimat (atau per koma), waktunya menurut panjang teks."""
    out = []
    for s in seg:
        t = s['t'].strip()
        bits, cur = [], ''
        for w in re.split(r'(?<=[.!?…])\s+' if len(t) > n else r'$^', t):
            for v in re.split(r'(?<=,)\s+', w) if len(w) > n else [w]:
                if cur and len(cur) + len(v) + 1 > n:
                    bits.append(cur)
                    cur = v
                else:
                    cur = f'{cur} {v}'.strip()
        bits.append(cur)
        x, tot = s['a'], sum(map(len, bits)) or 1
        for v in bits:
            y = x + (s['b'] - s['a']) * len(v) / tot
            out.append({'a': round(x), 'b': round(y), 't': v})
            x = y
    return out


def main(f):
    import numpy as np
    from faster_whisper.vad import VadOptions, get_speech_timestamps
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-nostdin', '-i', f, '-map', '0:a:0', '-ac', '1', '-ar', '16000', '-f', 'f32le', '-'], stdout=subprocess.PIPE, check=True).stdout
    a = np.frombuffer(raw, np.float32)
    del raw
    dur = len(a) / 16000
    if dur < 1:
        return json.dump({'lang': '', 'dur': 0, 'seg': []}, sys.stdout)
    # Bisikan sering jauh lebih pelan dari suara biasa: naikkan dulu, tanpa ikut menaikkan satu bunyi keras
    top = float(np.percentile(np.abs(a[:: max(1, len(a) // 2_000_000)]), 99.5))
    if 0 < top < 0.3:
        a = np.clip(a * min(8.0, 0.3 / top), -1, 1)
    w = model()
    vad = dict(threshold=0.3, min_silence_duration_ms=700, speech_pad_ms=300)
    _, i = w.transcribe(a[: 16000 * 600], beam_size=1, vad_filter=True, vad_parameters=vad, language_detection_segments=5)
    lang = i.language if i.language_probability >= 0.6 else 'ja'
    seg, _ = w.transcribe(a, language=lang, task='transcribe' if lang in ('en', 'id') else 'translate', beam_size=3,
                          condition_on_previous_text=False, vad_filter=True, vad_parameters=vad, no_speech_threshold=0.6)
    L = [{'a': round(s.start * 1000), 'b': round(s.end * 1000), 't': s.text} for s in seg]
    suara = [(v['start'] / 16, v['end'] / 16) for v in get_speech_timestamps(a, VadOptions(**vad))] if L else []
    json.dump({'lang': lang, 'dur': round(dur), 'seg': rapi(pecah(pas(L, suara)))}, sys.stdout)


if __name__ == '__main__':
    model() if sys.argv[1] == 'siapkan' else main(sys.argv[1])
