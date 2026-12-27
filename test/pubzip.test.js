import test from 'node:test';
import assert from 'node:assert/strict';
import { crc32, buildZip, textLike, previewText } from '../server/pubzip.js';
import { zipList, jsonTag, PUB_JS, ZIP_MAX } from '../server/pubpage.js';

test('crc32 sesuai nilai baku', () => {
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
});

test('ZIP: header lokal, direktori pusat, dan akhir sesuai format', () => {
  const enc = new TextEncoder();
  const parts = buildZip([{ name: 'a.txt', data: enc.encode('halo') }, { name: 'Sub/é.txt', data: enc.encode('xy') }], new Date(2026, 11, 27, 10, 30));
  const buf = Buffer.concat(parts.map((p) => Buffer.from(p)));
  assert.equal(buf.readUInt32LE(0), 0x04034b50);
  const end = buf.length - 22;
  assert.equal(buf.readUInt32LE(end), 0x06054b50);
  assert.equal(buf.readUInt16LE(end + 10), 2);
  const cdOff = buf.readUInt32LE(end + 16);
  assert.equal(buf.readUInt32LE(cdOff), 0x02014b50);
  assert.equal(buf.readUInt16LE(cdOff + 8) & 0x0800, 0x0800); // nama UTF-8
  assert.equal(buf.slice(30, 35).toString(), 'a.txt');
});

test('daftar ZIP memuat subfolder dengan jalur relatif dan menolak yang terlalu besar', () => {
  const man = { f: { 'x.jpg': ['a', 5], 'Bab/y.pdf': ['b', 7], 'Bab/z/w.txt': ['c', 1], 'Lain/q': ['d', 2] } };
  const z = zipList(man, 'Bab');
  assert.deepEqual(z.list.map((f) => f.p), ['y.pdf', 'z/w.txt']);
  assert.equal(z.total, 8);
  assert.equal(z.tooBig, false);
  assert.equal(zipList({ f: { a: ['x', ZIP_MAX + 1] } }, '').tooBig, true);
});

test('JSON di tag script tidak bisa menutup tag', () => {
  assert.doesNotMatch(jsonTag('d', { n: '</script><b>' }), /<\/script><b>/);
});

test('skrip halaman folder bisa diurai', () => {
  assert.doesNotThrow(() => new Function(PUB_JS.replace(/^<script>/, '').replace(/<\/script>$/, '').replace(/\(function pubMain/, '(0, function pubMain').replace(/\}\)\(\);$/, '})')));
});

test('jenis teks dan potongan pratinjau', () => {
  assert.ok(textLike('Catatan.TXT') && textLike('sub.srt') && textLike('main.py'));
  assert.ok(!textLike('foto.jpg') && !textLike('arsip.zip'));
  const r = previewText(new TextEncoder().encode('\uFEFFsatu\ndua\ntiga'), 12);
  assert.deepEqual(r, { text: 'satu\ndua', cut: true });
  assert.deepEqual(previewText(new TextEncoder().encode('ok'), 9), { text: 'ok', cut: false });
});
