import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Drive } from '../server/drive.js';
import { caption } from '../server/meta.js';

const doc = (size) => ({ document: { size, attributes: [], thumbs: [] } });
const msg = (id, meta, size = 10) => ({ id, message: caption(meta), media: doc(size) });
const jam3 = Date.now() - 3 * 3600e3;
const buat = (ms, files = []) => {
  const hapus = [];
  const d = Object.assign(Object.create(Drive.prototype), {
    folders: new Map(), files: new Map(files.map((f) => [f.id, f])), topId: 5, peer: 'x', log() {},
    client: { async *iterMessages(_p, { minId }) { for (const m of ms) if (m.id > minId) yield m; } },
    removeItem: async (id) => { hapus.push(id); },
  });
  return { d, hapus };
};
const F = (i, x = {}) => ({ k: 'f', id: 'besar', n: 'Film.mkv', p: 'a', s: 20, c: 2, i, cr: jam3, e: jam3, ...x });

test('file besar yang diunggah dari HP saat server menyala dikenali utuh dan tidak dibersihkan', async () => {
  const utuh = { id: 'lama', n: 'Film.mkv', p: 'a', parts: [{ i: 0, msgId: 1 }], meta: {}, c: 1 };
  const { d, hapus } = buat([msg(7, F(1)), msg(6, F(0))], [utuh]); // terbaru dulu, seperti Telegram
  await d.catchUp();
  const f = d.files.get('besar');
  assert.equal(f.broken, false);
  assert.deepEqual(f.parts.map((p) => p.msgId), [6, 7]);
  assert.equal(await d.dropBroken('a', 'Film.mkv', 'lama'), 0);
  assert.deepEqual(hapus, []);
});
test('bagian yang datang belakangan melengkapi file; file yang sudah dikenal tidak diubah', async () => {
  const ms = [msg(6, F(0))];
  const { d } = buat(ms, [{ id: 'server', n: 'x', parts: [{ i: 0, msgId: 9 }], c: 1 }]);
  await d.catchUp();
  assert.equal(d.files.get('besar').broken, true);
  ms.unshift(msg(8, F(1)), msg(9, F(0, { id: 'server', c: 1 })));
  await d.catchUp();
  assert.equal(d.files.get('besar').broken, false);
  assert.equal(d.files.get('server').parts.length, 1);
});
