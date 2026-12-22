import test from 'node:test';
import assert from 'node:assert/strict';
import { parseTimed, parseAss, guessLang, pickSource, targetName, batches, buildFile, fitAnswer, cueTexts, srtTime } from '../src/subtr.js';
import { findSubs } from '../src/subs.js';
import { readAnswer, SYSTEM } from '../api/translate.js';
import handler from '../api/translate.js';

const SRT = `\uFEFF1\r\n00:00:01,000 --> 00:00:02,500\r\n<i>Are you okay?</i>\r\n\r\n2\r\n00:00:03,000 --> 00:00:04,000\r\nI don't know.\r\nLet's go!\r\n\r\n3\r\n00:00:05,000 --> 00:00:06,000\r\nWhat is this?\r\n`;
const VTT = 'WEBVTT\n\nNOTE catatan\n\n01:02.500 --> 01:03.000 align:start\nHello there\n\n00:01:04.000 --> 00:01:05.250\nYou and me\n';
const ASS = `[Script Info]
Title: x
ScriptType: v4.00+

[V4+ Styles]
Format: Name, Fontname, Fontsize
Style: Default,Arial,20

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,{\\an8\\c&H00FFFF&}Hello, my friend\\NHow are you?
Dialogue: 0,0:00:03.00,0:00:04.00,Sign,,0,0,0,,{\\p1}m 0 0 l 10 10{\\p0}
Dialogue: 0,0:00:05.00,0:00:06.00,Default,,0,0,0,,{\\b1}Run away!
Dialogue: 0,0:01:00.00,0:01:04.00,OP Romaji,,0,0,0,,{\\an8\\pos(640,40)\\k20}kon{\\k30}bi{\\k25}ni
Dialogue: 0,0:01:00.00,0:01:04.00,OP English,,0,0,0,,{\\an8\\pos(640,40)}I'll settle for convenience store pudding
Dialogue: 0,0:01:00.00,0:01:04.00,OP Kanji,,0,0,0,,{\\an8}コンビニのプリン
Comment: 0,0:00:07.00,0:00:08.00,Default,,0,0,0,,not me`;

test('urai SRT dan VTT jadi baris bersih', () => {
  const s = parseTimed(SRT);
  assert.equal(s.length, 3);
  assert.deepEqual(s[0], { a: 1000, b: 2500, text: 'Are you okay?' });
  assert.equal(s[1].text, "I don't know.\nLet's go!");
  const v = parseTimed(VTT);
  assert.deepEqual(v.map((c) => [c.a, c.b, c.text]), [[62500, 63000, 'Hello there'], [64000, 65250, 'You and me']]);
  assert.equal(srtTime(3723004), '01:02:03,004');
});

test('urai ASS: koma di teks utuh, gambar vektor dilewati, tag posisi disimpan', () => {
  const { cues } = parseAss(ASS);
  assert.deepEqual(cues.map((c) => c.text), ['Hello, my friend\nHow are you?', 'Run away!', "I'll settle for convenience store pudding"]);
  assert.equal(cues[0].lead, '{\\an8}');
  assert.equal(cues[1].lead, '');
  // Lirik lagu: karaoke romaji & kanji tidak diterjemahkan; \pos lirik dibuang supaya tidak menimpa romaji
  assert.equal(cues[2].song, true);
  assert.equal(cues[2].lead, '{\\an8}');
});

test('susun file terjemahan SRT dan ASS', () => {
  const srt = buildFile(SRT, 'srt', ['Kamu nggak apa-apa?', 'Nggak tahu.\nAyo!', 'Ini apa?']);
  assert.ok(srt.startsWith('\uFEFF1\r\n00:00:01,000 --> 00:00:02,500\r\nKamu nggak apa-apa?\r\n'));
  assert.equal(parseTimed(srt).length, 3);
  assert.equal(parseTimed(srt)[1].text, 'Nggak tahu.\nAyo!');
  const vtt = buildFile(VTT, 'vtt', ['Halo', 'Kamu dan aku']);
  assert.match(vtt, /00:01:02,500 --> 00:01:03,000\r\nHalo/);
  const ass = buildFile(ASS, 'ass', ['Halo, temanku\nApa kabar?', 'Kabur!', 'Puding minimarket juga udah cukup kok']);
  assert.match(ass, /Dialogue: 0,0:00:01\.00,0:00:02\.00,Default,,0,0,0,,\{\\an8\}Halo, temanku\\NApa kabar\?/);
  assert.match(ass, /,,\{\\p1\}m 0 0 l 10 10/); // gambar tetap
  assert.match(ass, /,,Kabur!/);
  assert.match(ass, /Language: id/);
  assert.match(ass, /Translation: Awanku Drive otomatis v2/);
  assert.match(ass, /OP Romaji,,0,0,0,,\{\\an8\\pos\(640,40\)\\k20\}kon/); // karaoke tetap
  assert.match(ass, /OP English,,0,0,0,,\{\\an8\}Puding minimarket/); // \pos dibuang
  assert.match(ass, /OP Kanji,,0,0,0,,\{\\an8\}コンビニのプリン/);
  assert.deepEqual(parseAss(ass).cues.map((c) => c.text), ['Halo, temanku\nApa kabar?', 'Kabur!', 'Puding minimarket juga udah cukup kok']);
});

test('tebak bahasa dan pilih sumber terjemahan', () => {
  assert.equal(guessLang(cueTexts(SRT, 'srt').concat(['You know what I mean, it is the one we have.'])), 'en');
  assert.equal(guessLang(['Aku nggak tahu apa yang kamu mau.', 'Ini dia, ayo kita pergi dari sini sekarang juga ya']), 'id');
  assert.equal(guessLang(['こんにちは']), '');
  const en = { ext: 'srt', lang: 'en', text: SRT };
  const unk = { ext: 'srt', lang: '', text: '1\n00:00:01,000 --> 00:00:02,000\nこんにちは\n\n2\n00:00:03,000 --> 00:00:04,000\nありがとう\n\n3\n00:00:05,000 --> 00:00:06,000\nさようなら\n\n4\n00:00:07,000 --> 00:00:08,000\nはい\n' };
  const id = { ext: 'srt', lang: '', text: '1\n00:00:01,000 --> 00:00:02,000\nAku nggak tahu apa yang kamu mau, ini dia ya\n\n2\n00:00:03,000 --> 00:00:04,000\nKita pergi dari sini sekarang juga\n\n3\n00:00:05,000 --> 00:00:06,000\nYang itu tidak ada\n' };
  assert.equal(pickSource([unk, en]), en); // Inggris didahulukan walau barisnya lebih sedikit
  assert.equal(pickSource([unk]), unk); // bahasa lain tetap diterjemahkan
  assert.equal(pickSource([en, id]), null); // isinya sudah Indonesia
  assert.equal(pickSource([{ ...en, lang: 'id' }]), null);
  assert.equal(pickSource([{ ext: 'srt', lang: 'en', text: '1\n00:00:01,000 --> 00:00:02,000\nHi\n' }]), null); // terlalu sedikit
  assert.equal(pickSource([]), null);
});

test('nama file hasil dikenali lagi sebagai subtitel Indonesia', () => {
  assert.equal(targetName('Ep 01.mkv', 'srt'), 'Ep 01.id.srt');
  assert.equal(targetName('Ep 01.mkv', 'ass'), 'Ep 01.id.ass');
  assert.equal(targetName('Ep 01.mkv', 'vtt'), 'Ep 01.id.srt');
  const v = { id: 'v', n: 'Ep 01.mkv', k: 'file' };
  const L = findSubs(v, [v, { id: 'a', n: 'Ep 01.en.srt', k: 'file', s: 10 }, { id: 'b', n: targetName(v.n, 'srt'), k: 'file', s: 10 }]);
  assert.equal(L[0].lang, 'id');
});

test('kelompok baris membawa konteks dan jawaban dirapikan', () => {
  const t = Array.from({ length: 120 }, (_, i) => 'line ' + i);
  const b = batches(t, 50);
  assert.deepEqual(b.map((x) => [x.at, x.lines.length, x.ctx.length, x.after.length]), [[0, 50, 0, 3], [50, 50, 3, 3], [100, 20, 3, 0]]);
  assert.deepEqual(b[1].ctx, ['line 47', 'line 48', 'line 49']);
  assert.deepEqual(b[0].after, ['line 50', 'line 51', 'line 52']);
  assert.deepEqual(fitAnswer(['a', 'b'], ['x', '']), ['x', 'b']);
  assert.equal(fitAnswer(['a', 'b'], ['x']), null);
  assert.equal(readAnswer('```json\n{"t":["a","b"]}\n```', 2).join(), 'a,b');
  assert.equal(readAnswer('{"t":["a"]}', 2), null);
  assert.equal(readAnswer('bukan json', 1), null);
  assert.match(SYSTEM, /santai/);
});

function mockRes() {
  const r = { code: 0, body: null, headers: {} };
  r.setHeader = (k, v) => { r.headers[k] = v; };
  r.status = (c) => { r.code = c; return r; };
  r.json = (b) => { r.body = b; return r; };
  r.end = () => r;
  return r;
}

test('API terjemahan: kunci wajib, model dicoba berurutan', async () => {
  const env = { ...process.env };
  const realFetch = globalThis.fetch;
  try {
    process.env.AWK_TRANSFER_KEY = 'k1';
    delete process.env.AI_GATEWAY_API_KEY;
    process.env.AWK_TRANSLATE_MODEL = 'm/satu,m/dua';
    let res = mockRes();
    await handler({ method: 'POST', headers: { 'x-awk-key': 'salah' }, body: { lines: ['hi'] } }, res);
    assert.equal(res.code, 401);
    res = mockRes();
    await handler({ method: 'POST', headers: { 'x-awk-key': 'k1' }, body: { lines: ['hi'] } }, res);
    assert.equal(res.code, 503);
    assert.equal(res.body.error, 'ai_belum_aktif');
    const seen = [];
    globalThis.fetch = async (url, init) => {
      const b = JSON.parse(init.body);
      seen.push([b.model, init.headers.Authorization]);
      if (b.model === 'm/satu') return new Response(JSON.stringify({ error: { message: 'not free tier' } }), { status: 403 });
      const lines = JSON.parse(b.messages[1].content).lines;
      return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ t: lines.map((l) => 'ID:' + l) }) } }] }), { status: 200 });
    };
    res = mockRes();
    await handler({ method: 'POST', headers: { 'x-awk-key': 'k1', 'x-vercel-oidc-token': 'oidc' }, body: JSON.stringify({ lines: ['Hi', 'Bye'] }) }, res);
    assert.equal(res.code, 200);
    assert.deepEqual(res.body, { t: ['ID:Hi', 'ID:Bye'], model: 'm/dua' });
    assert.deepEqual(seen, [['m/satu', 'Bearer oidc'], ['m/dua', 'Bearer oidc']]);
    globalThis.fetch = async () => new Response('{}', { status: 429 });
    res = mockRes();
    await handler({ method: 'POST', headers: { 'x-awk-key': 'k1', 'x-vercel-oidc-token': 'oidc' }, body: { lines: ['Hi'] } }, res);
    assert.equal(res.code, 429);
  } finally {
    globalThis.fetch = realFetch;
    for (const k of ['AWK_TRANSFER_KEY', 'AI_GATEWAY_API_KEY', 'AWK_TRANSLATE_MODEL']) { if (k in env) process.env[k] = env[k]; else delete process.env[k]; }
  }
});
