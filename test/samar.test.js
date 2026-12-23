import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { samar, bersih } from '../server/samar.js';

test('nama file tidak muncul di log, ekstensi tetap, nomor konsisten', () => {
  const a = samar('Judul Rahasia [1080p].mkv');
  assert.match(a, /^file \d+ \.mkv$/);
  assert.equal(samar('Judul Rahasia [1080p].mkv'), a);
  assert.notEqual(samar('Judul Lain.mkv'), a);
  assert.match(samar('Folder Rahasia', 'folder'), /^folder \d+$/);
  assert.equal(samar(''), 'file');
});

test('pesan galat disaring dari nama, jalur kerja, dan isi alamat', () => {
  samar('Judul Rahasia.mkv');
  const s = bersih('gagal Judul Rahasia.mkv di /mnt/awk/dl/0-1/Nama Asing (2).mkv\nhttps://drive.google.com/uc?id=ABC https://1drv.ms/f/s!XYZ');
  assert.doesNotMatch(s, /Rahasia|Asing|XYZ|uc\?id/);
  assert.match(s, /https:\/\/1drv\.ms\/…/);
  assert.equal(bersih('Login server dicabut'), 'Login server dicabut');
});

test('tidak ada log server yang menulis nama mentah', () => {
  for (const f of ['transfer', 'drive', 'sources', 'subs']) {
    const src = fs.readFileSync(new URL(`../server/${f}.js`, import.meta.url), 'utf8');
    for (const l of src.split('\n').filter((x) => /\blog\(|console\./.test(x))) {
      const rest = l.slice(l.search(/\blog\(|console\./)).split(/;\s/)[0].replace(/samar\([^)]*\)/g, '');
      assert.doesNotMatch(rest, /\$\{(name|fixed|f\.n|d\.n|title|root\.name|src\.title)\}|, (name|f\.n|link|e\.name)\b/, l.trim());
    }
  }
});
