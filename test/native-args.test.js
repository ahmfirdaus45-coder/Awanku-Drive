// Penjaga: plugin Android tidak boleh membaca angka dari JavaScript dengan call.getLong/getDouble/getFloat.
// Di Capacitor fungsi itu hanya menerima tipe yang persis sama, padahal angka kecil dari JavaScript sampai
// sebagai Integer. Akibatnya nilainya diam-diam jadi bawaan (misal panjang baca 0), seperti bug
// "File sumber terputus" yang membuat semua upload dari HP gagal. Pakai call.getData().optLong(...).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const dir = new URL('../android/app/src/main/java/com/awanku/drive/', import.meta.url).pathname;

test('plugin Android membaca angka dengan optLong, bukan call.getLong', () => {
  const bad = [];
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.java'))) {
    readFileSync(join(dir, f), 'utf8').split('\n').forEach((line, i) => {
      if (/\bcall\.get(Long|Double|Float)\s*\(/.test(line) && !line.trim().startsWith('//')) bad.push(`${f}:${i + 1}`);
    });
  }
  assert.deepEqual(bad, []);
});
