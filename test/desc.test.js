import test from 'node:test';
import assert from 'node:assert/strict';

// clipDesc disalin dari src/worker/core.js (core memuat library Telegram yang berat untuk tes)
import { readFileSync } from 'node:fs';
const src = readFileSync(new URL('../src/worker/core.js', import.meta.url), 'utf8');
const body = src.slice(src.indexOf('export function clipDesc'), src.indexOf('function parseMeta'));
const clipDesc = new Function(body.replace('export ', '') + '; return clipDesc;')();

test('deskripsi dirapikan dan dibatasi 300 karakter', () => {
  assert.equal(clipDesc('  halo   dunia \r\n\n\n\nbaris  '), 'halo dunia\n\nbaris');
  assert.equal(clipDesc(null), '');
  assert.equal(clipDesc('x'.repeat(500)).length, 300);
});
