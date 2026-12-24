import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Drive, ranges } from '../server/drive.js';

test('rentang id menutup semua pesan tepat sekali', () => {
  for (const [top, n] of [[1, 6], [7, 6], [600, 6], [4601, 6], [100, 1]]) {
    const ids = ranges(top, n).flatMap(([lo, hi]) => Array.from({ length: hi - lo }, (_, i) => hi - i));
    assert.deepEqual(ids, Array.from({ length: top }, (_, i) => top - i));
  }
});

test('allMessages: berurutan dari terbaru, sama dengan membaca satu per satu', async () => {
  const all = Array.from({ length: 2345 }, (_, i) => ({ id: i + 1 })).filter((m) => m.id % 7).reverse();
  const client = {
    getMessages: async () => [all[0]],
    async *iterMessages(_, { minId, maxId }) { for (const m of all) if (m.id > minId && m.id < maxId) { if (m.id % 100 === 0) await new Promise((r) => setTimeout(r, 1)); yield m; } },
  };
  const d = Object.assign(Object.create(Drive.prototype), { client, peer: 'x' });
  assert.deepEqual(await d.allMessages(), all);
});
