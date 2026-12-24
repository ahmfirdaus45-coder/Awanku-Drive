import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Drive, ranges } from '../server/drive.js';

test('kelompok nomor pesan menutup semuanya tepat sekali, maksimal 100 per permintaan', () => {
  for (const top of [1, 7, 100, 101, 4601]) {
    const cuts = ranges(top);
    assert.ok(cuts.every((c) => c.length <= 100));
    assert.deepEqual(cuts.flat(), Array.from({ length: top }, (_, i) => top - i));
  }
});

test('allMessages: urut terbaru dulu, pesan terhapus dilewati', async () => {
  const all = Array.from({ length: 2345 }, (_, i) => ({ id: i + 1 })).filter((m) => m.id % 7).reverse();
  const client = {
    async getMessages(_, { ids }) {
      if (!ids) return [all[0]];
      await new Promise((r) => setTimeout(r, ids[0] % 5)); // balasan datang tidak berurutan
      return ids.map((id) => (id % 7 ? { id } : id % 2 ? undefined : { id, className: 'MessageEmpty' }));
    },
  };
  const d = Object.assign(Object.create(Drive.prototype), { client, peer: 'x' });
  assert.deepEqual(await d.allMessages(), all);
});
