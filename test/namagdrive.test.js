import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gPublicInfo } from '../server/sources.js';

const jawab = (h) => async () => ({ headers: new Headers(h) });
test('nama & ukuran file Google Drive publik dibaca dari jawaban unduhan', async () => {
  assert.deepEqual(await gPublicInfo('x', { f: jawab({ 'content-disposition': 'attachment; filename="Film 01.mp4"', 'content-range': 'bytes 0-0/313373361' }) }), { name: 'Film 01.mp4', size: 313373361 });
  const utf = Buffer.from('映画.mp4').toString('latin1');
  assert.equal((await gPublicInfo('x', { f: jawab({ 'content-disposition': `attachment; filename="${utf}"` }) })).name, '映画.mp4');
  assert.equal((await gPublicInfo('x', { f: jawab({ 'content-disposition': "attachment; filename=\"a\"; filename*=UTF-8''%E6%98%A0.mkv" }) })).name, '映.mkv');
  assert.equal(await gPublicInfo('x', { f: jawab({ 'content-type': 'text/html' }) }), null); // halaman batas unduhan / tidak dibuka
  assert.equal(await gPublicInfo('x', { f: async () => { throw new Error('putus'); } }), null);
});
