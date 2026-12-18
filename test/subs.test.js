import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findSubs, srtToVtt, assToVtt, toVtt, langOf, subMime, isSub } from '../src/subs.js';

const f = (id, n, extra = {}) => ({ id, n, k: 'file', s: 1000, ...extra });

test('findSubs: nama depan sama, Indonesia didahulukan', () => {
  const v = f('v', 'Ep 01.mkv');
  const sibs = [v, f('a', 'Ep 01.eng.srt'), f('b', 'Ep 01.id.ass'), f('c', 'Ep 01.srt'), f('d', 'Ep 02.srt'), f('e', 'Ep 010.srt'), f('g', 'Ep 01.txt')];
  const r = findSubs(v, sibs);
  assert.deepEqual(r.map((x) => x.item.id), ['b', 'c', 'a']);
  assert.equal(r[0].lang, 'id');
  assert.equal(r[0].label, 'Indonesia');
  assert.equal(r[2].label, 'English');
});

test('findSubs: lewati sampah, rusak, terlalu besar, versi lama', () => {
  const v = f('v', 'Film.mp4');
  const sibs = [f('a', 'Film.srt', { t: 1 }), f('b', 'Film.srt', { broken: true }), f('c', 'film.SRT', { s: 9e9 }), f('d', 'Film.vtt', { vh: 'x' }), f('e', 'FILM.Srt')];
  assert.deepEqual(findSubs(v, sibs).map((x) => x.item.id), ['e']);
});

test('srtToVtt', () => {
  const srt = '\uFEFF1\r\n00:00:01,500 --> 00:00:03,000\r\nHalo\r\n<i>dunia</i>\r\n\r\n2\r\n00:01:02,05 --> 00:01:04,100\r\nLagi\r\n';
  const v = srtToVtt(srt);
  assert.match(v, /^WEBVTT\n/);
  assert.match(v, /00:00:01\.500 --> 00:00:03\.000\nHalo\n<i>dunia<\/i>/);
  assert.match(v, /00:01:02\.050 --> 00:01:04\.100\nLagi/);
});

test('assToVtt: tag gaya dibuang, \\N jadi baris baru, koma di teks aman', () => {
  const ass = `[Script Info]
Title: x

[V4+ Styles]
Format: Name, Fontname
Style: Default,Arial

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:05.10,0:00:07.00,Default,,0,0,0,,{\\an8}Halo, apa kabar?\\NBaik <ya>
Dialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,Pertama
Comment: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,abaikan
`;
  const v = assToVtt(ass);
  const i1 = v.indexOf('Pertama'), i2 = v.indexOf('Halo');
  assert.ok(i1 > 0 && i2 > i1, 'diurutkan menurut waktu');
  assert.match(v, /00:00:05\.100 --> 00:00:07\.000\nHalo, apa kabar\?\nBaik &lt;ya&gt;/);
  assert.doesNotMatch(v, /abaikan|an8/);
});

test('toVtt, langOf, subMime, isSub', () => {
  assert.equal(toVtt('\uFEFFWEBVTT\n\n', 'vtt'), 'WEBVTT\n\n');
  assert.equal(langOf('indo').lang, 'id');
  assert.equal(langOf('sub_eng').lang, 'en');
  assert.equal(langOf('').lang, '');
  assert.equal(subMime('ass'), 'text/x-ssa');
  assert.ok(isSub('a.SRT') && !isSub('a.mkv'));
});
