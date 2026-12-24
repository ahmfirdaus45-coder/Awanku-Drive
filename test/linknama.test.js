import { test } from 'node:test';
import assert from 'node:assert/strict';
import { splitLinks, classify, brokenDriveName } from '../server/links.js';
import { freeName } from '../server/meta.js';
import { pixelList } from '../server/sources.js';

const ID = '1wSUMMV0CG_eNBFPWClV7pHghv95slQ-_';
test('link dipisah koma, titik koma, atau garis tidak ada yang hilang; koma di dalam link tetap utuh', () => {
  assert.deepEqual(splitLinks('https://acefile.co/f/2,https://acefile.co/f/3; https://acefile.co/f/4|https://acefile.co/f/5,'), [2, 3, 4, 5].map((n) => `https://acefile.co/f/${n}`));
  assert.deepEqual(splitLinks('https://a.com/film,1.mp4?u=https://b.com/x'), ['https://a.com/film,1.mp4?u=https://b.com/x']);
});
test('folder Drive model lama dan daftar Pixeldrain dikenali', () => {
  assert.equal(classify(`https://drive.google.com/folderview?id=${ID}`).kind, 'gdrive-folder');
  assert.equal(classify('https://pixeldrain.com/l/abcd1234').kind, 'pixeldrain-list');
  assert.equal(classify('https://pixeldrain.com/u/abcd1234').kind, 'direct');
});
test('nama rusak dikenali ID-nya, nama biasa dibiarkan', () => {
  for (const n of [`download?id=${ID}&confirm=t&uuid=cb776a1c-deee.mp4`, `download_id=${ID}_confirm=t_uuid=cb77`, `uc?id=${ID}`, `uc?export=download&id=${ID}`, `download?id=${ID}.mkv`]) assert.equal(brokenDriveName(n), ID, n);
  for (const n of ['download.mp4', 'Film id=1.mp4', 'download id manual.pdf', 'download?id=12', '']) assert.equal(brokenDriveName(n), '', n);
});
test('nama yang sudah dipakai diberi nomor', () => {
  const ada = new Set(['a.mp4', 'a (2).mp4']);
  assert.equal(freeName('a.mp4', (n) => ada.has(n)), 'a (3).mp4');
  assert.equal(freeName('b.mp4', (n) => ada.has(n)), 'b.mp4');
});
test('daftar Pixeldrain jadi satu entri per file', async () => {
  const f = async () => ({ ok: true, status: 200, json: async () => ({ title: 'Seri', files: [{ id: 'x1', name: '01.mkv', size: 5 }, { id: 'x2', name: '02.mkv', size: 6 }] }) });
  const r = await pixelList('u', { f });
  assert.deepEqual([r.title, r.entries.map((e) => [e.name, e.size])], ['Seri', [['01.mkv', 5], ['02.mkv', 6]]]);
  await assert.rejects(pixelList('u', { f: async () => ({ status: 404 }) }), /sudah dihapus/);
});
