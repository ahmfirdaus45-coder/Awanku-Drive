import { test } from 'node:test';
import assert from 'node:assert/strict';
import { whenLabel, groupByWhen } from '../src/when.js';

const now = new Date(2026, 11, 18, 1, 30).getTime(); // Jumat 18 Des 2026 01.30
const at = (y, m, d, h = 12) => new Date(y, m, d, h).getTime();

test('label waktu', () => {
  assert.equal(whenLabel(at(2026, 11, 18, 0), now), 'Hari ini');
  assert.equal(whenLabel(at(2026, 11, 17, 23), now), 'Kemarin');
  assert.equal(whenLabel(at(2026, 11, 14), now), 'Minggu ini');
  assert.equal(whenLabel(at(2026, 11, 3), now), 'Bulan ini');
  assert.equal(whenLabel(at(2026, 4, 3), now), 'Tahun ini');
  assert.equal(whenLabel(at(2025, 11, 30), now), 'Lebih lama');
  assert.equal(whenLabel(0, now), 'Lebih lama');
});

test('kelompok berurutan', () => {
  const L = [{ e: at(2026, 11, 18, 1) }, { e: at(2026, 11, 14) }, { e: at(2026, 11, 13) }, { e: at(2025, 1, 1) }];
  const g = groupByWhen(L, (x) => x.e, now);
  assert.deepEqual(g.map((x) => [x.label, x.items.length]), [['Hari ini', 1], ['Minggu ini', 2], ['Lebih lama', 1]]);
});

test('saringan Diubah: hari ini, 7 hari, 30 hari, tahun ini', async () => {
  const { inDateFilter } = await import('../src/when.js');
  const now = new Date(2026, 11, 19, 12).getTime(), D = 86400000;
  assert.equal(inDateFilter(now - 3600e3, 'd1', now), true);
  assert.equal(inDateFilter(now - D, 'd1', now), false);
  assert.equal(inDateFilter(now - 6 * D, 'd7', now), true);
  assert.equal(inDateFilter(now - 8 * D, 'd7', now), false);
  assert.equal(inDateFilter(now - 29 * D, 'd30', now), true);
  assert.equal(inDateFilter(now - 40 * D, 'd30', now), false);
  assert.equal(inDateFilter(new Date(2026, 0, 2).getTime(), 'y', now), true);
  assert.equal(inDateFilter(new Date(2025, 11, 30).getTime(), 'y', now), false);
  assert.equal(inDateFilter(0, '', now), true);
  assert.equal(inDateFilter(0, 'd7', now), false);
});
