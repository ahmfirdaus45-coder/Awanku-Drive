import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nyambung, bagi, sambung } from '../src/sambung.js';

test('potongan satu kalimat dikenali; kalimat utuh, dua pembicara, dan suara efek tidak disatukan', () => {
  assert.ok(nyambung('I was waiting', 'for you all day.'));
  assert.ok(nyambung('When you come home,', 'I will make tea.'));
  assert.ok(nyambung('If you like it…', '…come again.'));
  assert.ok(!nyambung('Good evening.', 'come in.'));
  assert.ok(!nyambung('Good evening', 'Welcome home'));
  assert.ok(!nyambung('- Hello', 'there'));
  assert.ok(!nyambung('(soft breathing)', 'and then'));
});
test('kalimat dikirim utuh lalu dibagi lagi: jumlah baris tetap, tidak ada kata yang hilang', async () => {
  const sent = [];
  const kamus = { 'I was waiting for you all day.': 'Aku menunggumu di sini sepanjang hari.', 'Welcome home.': 'Selamat datang.' };
  const t = await sambung(async ({ lines }) => { sent.push(...lines); return { t: lines.map((x) => kamus[x] || x) }; })({ lines: ['I was waiting', 'for you\nall day.', 'Welcome home.'] });
  assert.deepEqual(sent, ['I was waiting for you all day.', 'Welcome home.']);
  assert.equal(t.t.length, 3);
  assert.equal(t.t.slice(0, 2).join(' '), kamus['I was waiting for you all day.']);
  assert.ok(t.t[0] && t.t[1]);
  assert.equal(t.t[2], 'Selamat datang.');
});
test('hasil terlalu pendek untuk dibagi tampil utuh; jawaban cacat tidak dipakai', async () => {
  assert.equal(bagi('Ya', [5, 5]), null);
  assert.deepEqual((await sambung(async () => ({ t: ['Ya'] }))({ lines: ['well then,', 'yes'] })).t, ['Ya', 'Ya']);
  assert.equal((await sambung(async () => ({ t: [] }))({ lines: ['a b', 'c'] })).t, null);
});
