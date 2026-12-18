import test from 'node:test';
import assert from 'node:assert/strict';
import { folderHex, folderStyle, colorName, FOLDER_COLORS } from '../src/fcolor.js';

test('warna folder: kunci dikenal jadi kode warna, selain itu bawaan', () => {
  assert.equal(folderHex('blue'), '#3e63dd');
  assert.equal(folderHex(''), '');
  assert.equal(folderHex(undefined), '');
  assert.equal(folderHex('"><script>'), '');
  assert.equal(folderStyle('red'), ' style="--fc:#e5484d"');
  assert.equal(folderStyle('x'), '');
  assert.equal(colorName('green'), 'Hijau');
  assert.equal(colorName('aneh'), 'Bawaan');
  assert.ok(FOLDER_COLORS.every(([k, , h]) => !k || /^#[0-9a-f]{6}$/.test(h)));
});
