import test from 'node:test';
import assert from 'node:assert/strict';
import { textType, canIndex, tidy, fold, words, hasAll, snippet, extractText, MAX_BYTES } from '../src/docindex.js';

test('jenis file yang dibaca isinya', () => {
  assert.equal(textType({ n: 'Bab 2.PDF', m: '' }), 'pdf');
  assert.equal(textType({ n: 'surat.docx', m: '' }), 'docx');
  assert.equal(textType({ n: 'catatan.txt', m: 'text/plain' }), 'text');
  assert.equal(textType({ n: 'data.csv', m: 'application/octet-stream' }), 'text');
  assert.equal(textType({ n: 'foto.jpg', m: 'image/jpeg' }), null);
  assert.equal(textType({ k: 'folder', n: 'x.pdf' }), null);
  assert.equal(canIndex({ n: 'a.pdf', s: 10 }), true);
  assert.equal(canIndex({ n: 'a.pdf', s: MAX_BYTES + 1 }), false);
  assert.equal(canIndex({ n: 'a.pdf', s: 10, broken: true }), false);
});

test('pencocokan semua kata, tanpa beda huruf besar dan aksen', () => {
  const t = fold(tidy('Hasil   uji\nGelatin dan Eugenol pada suhu 37°C. Café'));
  assert.ok(hasAll(t, words('eugenol GELATIN')));
  assert.ok(hasAll(t, words('cafe')));
  assert.ok(!hasAll(t, words('gelatin kitosan')));
  assert.ok(!hasAll(t, []));
});

test('potongan teks di sekitar kata yang cocok', () => {
  const orig = 'Bab satu membahas latar belakang. ' + 'kata '.repeat(30) + 'Penambahan eugenol meningkatkan kekuatan tarik film gelatin secara nyata pada konsentrasi tertentu dan seterusnya sampai akhir kalimat ini.';
  const s = snippet(orig, fold(orig), words('eugenol'));
  assert.ok(s.includes('eugenol'));
  assert.ok(s.startsWith('…') && s.endsWith('…'));
  assert.ok(s.length < 140);
  assert.equal(snippet(orig, fold(orig), words('tidakada')), '');
});

test('teks biasa dibaca dari blob', async () => {
  const t = await extractText(new Blob(['Halo\n\n  dunia  ']), 'text');
  assert.equal(t, 'Halo dunia');
});

test('Excel dan PowerPoint tidak dibaca sebagai teks', () => {
  assert.equal(textType({ n: 'a.xlsx', m: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), null);
  assert.equal(textType({ n: 'a.pptx', m: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' }), null);
  assert.equal(textType({ n: 'a.svg', m: 'image/svg+xml' }), null);
  assert.equal(textType({ n: 'data', m: 'application/json' }), 'text');
  assert.equal(textType({ n: 'feed', m: 'application/atom+xml' }), 'text');
});

test('fold menjaga panjang teks Jepang/Korea supaya potongan tepat', () => {
  const orig = 'がぎぐげご 한국어 텍스트 target more text after';
  assert.equal(fold(orig).length, orig.length);
  const s = snippet(orig, fold(orig), ['target']);
  assert.ok(s.includes('target'), s);
  assert.equal(fold('Café'), 'cafe');
});
