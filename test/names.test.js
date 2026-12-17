import { test } from 'node:test';
import assert from 'node:assert/strict';
import { uniqueName, splitExt } from '../src/names.js';

test('nama baru dipakai apa adanya', () => {
  assert.equal(uniqueName(new Set(), 'Laporan.pdf'), 'Laporan.pdf');
});

test('nama bentrok diberi nomor, tidak peka huruf besar', () => {
  const used = new Set(['laporan.pdf']);
  assert.equal(uniqueName(used, 'LAPORAN.pdf'), 'LAPORAN (1).pdf');
  assert.equal(uniqueName(used, 'Laporan.pdf'), 'Laporan (2).pdf');
});

test('nomor dilanjutkan, bukan ditumpuk', () => {
  const used = new Set(['foto (1).jpg', 'foto.jpg']);
  assert.equal(uniqueName(used, 'foto (1).jpg'), 'foto (2).jpg');
});

test('folder dan nama tanpa ekstensi', () => {
  const used = new Set(['foto 2024', '.env']);
  assert.equal(uniqueName(used, 'Foto 2024', true), 'Foto 2024 (1)');
  assert.equal(uniqueName(used, '.env'), '.env (1)');
  assert.deepEqual(splitExt('arsip.tar.gz'), ['arsip.tar', '.gz']);
  assert.deepEqual(splitExt('Versi 1.0 final', true), ['Versi 1.0 final', '']);
});

import { copyName } from '../src/names.js';
test('copyName memberi akhiran Salinan dan nomor', () => {
  const used = new Set(['laporan.pdf', 'laporan - salinan.pdf']);
  assert.equal(copyName(used, 'laporan.pdf'), 'laporan - Salinan (1).pdf');
  assert.equal(copyName(new Set(), 'catatan'), 'catatan - Salinan');
});
