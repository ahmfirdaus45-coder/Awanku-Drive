// Patroli Gemini tiap jam (Iyos 31 Des): kode dibaca menyeluruh bergilir, laporan dikumpulkan untuk diolah Claude.
import test from 'node:test';
import assert from 'node:assert/strict';
import { pilihFile, bagi, baca, gabung, tandai, tulis, TANDA } from '../.github/scripts/gemini-patroli.mjs';

test('semua baris terbaca, tiap bagian dalam batas', () => {
  const f = [['a.js', Array.from({ length: 900 }, (_, i) => `baris ${i} ${'x'.repeat(40)}`).join('\n')], ['b.js', 'pendek']];
  const B = bagi(f, 5000);
  assert.ok(B.length > 5 && B.every(x => x.length <= 5000));
  const s = B.join('');
  for (let i = 0; i < 900; i++) assert.ok(s.includes(`baris ${i} x`));
  assert.match(s, /===== b\.js \(mulai baris 1\)/);
  assert.deepEqual(pilihFile(['index.html', 'a.png', 'tests/x.js', 'test/x.js', 'tg-worker.js', 'package-lock.json', 'src/app.js']), ['index.html', 'src/app.js']);
});
const kode = 'const a = hitung(jumlah);\nfetch(alamat).then(simpan);\nkirim(token, tujuan);', T = (k, o) => ({ jenis: 'bug', tingkat: 'penting', file: 'a.js', kutipan: k, masalah: 'salah <b> @orang', saran: 'betulkan', ...o });
const info = { waktu: '12-31 20:00', bagian: '1/3', model: 'm' };
test('temuan karangan dan ulangan dibuang; isi issue bisa dibaca kembali', () => {
  let d = gabung(baca(''), [T('const a = hitung(jumlah);'), T('tidak ada di kode ini'), T('const a =  hitung(jumlah);')], kode, info);
  assert.equal(d.temuan.length, 1); assert.equal(d.putaran[0].buang, 1);
  const isi = tulis(d);
  assert.ok(isi.startsWith(TANDA)); assert.match(isi, /Belum diolah: 1/); assert.doesNotMatch(isi, /<b>|@orang/);
  d = baca(isi); assert.equal(d.temuan[0].masalah, 'salah <b> @orang');
  d = baca(tulis(tandai(d, [d.temuan[0].id + '=diperbaiki:PR 1'])));
  assert.equal(gabung(d, [T('const a = hitung(jumlah);')], kode, info).temuan.length, 1, 'yang sudah selesai tidak dilaporkan lagi');
  assert.match(tulis(d), /Belum diolah: 0[\s\S]*✅/);
  assert.throws(() => tandai(d, ['deadbeef=diperbaiki']));
});
test('rincian keamanan tidak ditulis di issue publik', () => {
  const d = gabung(baca(''), [T('kirim(token, tujuan);', { jenis: 'keamanan', masalah: 'token bocor lewat X' })], kode, info);
  assert.doesNotMatch(tulis(d) + JSON.stringify(d), /lewat X/);
});
test('laporan penuh tetap muat di batas GitHub', () => {
  const d = baca(''), acak = n => { let o = ''; while (o.length < n) o += Math.random().toString(36).slice(2, 9) + ' '; return o.slice(0, n); };
  for (let i = 0; i < 34; i++) d.temuan.push({ id: String(i).padStart(8, '0'), jenis: 'bug', tingkat: 'sedang', file: acak(60), kutipan: acak(110), masalah: acak(330), saran: acak(200), waktu: 'x', status: 'baru' });
  for (let i = 0; i < 700; i++) d.temuan.push({ id: Math.random().toString(16).slice(2, 10).padEnd(8, '0'), status: 'diperbaiki', masalah: acak(300), catatan: acak(150) });
  const o = tulis(d); assert.ok(o.length < 65000); assert.equal(baca(o).temuan.filter(x => x.status === 'baru').length, 34); assert.equal(baca(o).temuan.length, 534);
});
