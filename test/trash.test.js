import test from 'node:test';
import assert from 'node:assert/strict';
import { trashPatch, untrashPatch, daysLeft, leftText, sortTrash, TRASH_DAYS } from '../src/trash.js';

const DAY = 864e5;
const now = Date.UTC(2026, 11, 18);

test('buang dan pulihkan mengisi/menghapus tanggal', () => {
  assert.deepEqual(trashPatch(now), { t: true, td: now });
  assert.deepEqual(untrashPatch(), { t: false, td: 0 });
});

test('sisa hari', () => {
  assert.equal(daysLeft({ t: true, td: now }, now), 30);
  assert.equal(daysLeft({ t: true, td: now - 29.5 * DAY }, now), 1);
  assert.equal(daysLeft({ t: true, td: now - 40 * DAY }, now), 0);
  assert.equal(daysLeft({ t: true }, now), null);
  assert.equal(daysLeft({ t: false, td: now }, now), null);
  assert.equal(leftText({ t: true, td: now - 29.5 * DAY }, now), 'Dihapus otomatis besok');
  assert.equal(leftText({ t: true, td: now - 10 * DAY }, now), 'Dihapus otomatis 20 hari lagi');
});

test('hanya yang lewat 30 hari kedaluwarsa, yang tanpa tanggal tidak dihapus', () => {
  const a = { id: 'a', t: true, td: now - TRASH_DAYS * DAY };
  const b = { id: 'b', t: true, td: now - 5 * DAY };
  const c = { id: 'c', t: true };
  const d = { id: 'd', t: false, td: now - 99 * DAY };
  const r = sortTrash([a, b, c, d], now);
  assert.deepEqual(r.expired.map((x) => x.id), ['a']);
  assert.deepEqual(r.undated.map((x) => x.id), ['c']);
});
