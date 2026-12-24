import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Drive } from '../server/drive.js';

const all = Array.from({ length: 2345 }, (_, i) => i + 1).filter((id) => id % 7).reverse();
const klien = ({ hilang = () => false, gagal = false } = {}) => {
  const c = { baca: 0 };
  c.getMessages = async (_, { ids }) => (ids ? ids.map((id) => ({ id, media: { document: { milik: 'utama' } } })) : Object.assign([{ id: all[0] }], { total: all.length }));
  c.iterMessages = async function* (_, { minId, maxId }) {
    if (gagal) throw new Error('FLOOD_WAIT');
    for (const id of all) if (id > minId && id < maxId && !hilang(id)) { c.baca++; yield { id }; }
  };
  return c;
};
const drive = (client) => { const log = []; const d = Object.assign(Object.create(Drive.prototype), { client, peer: 'x', log: (...a) => log.push(a.join(' ')) }); return { d, log }; };
const ids = (l) => l.map((m) => m.id);

test('dibagi dua akun: lengkap, urut, dan akun utama hanya membaca sebagian', async () => {
  const a = klien(), b = klien(), { d } = drive(a);
  const got = await d.allMessages({ client: b, peer: 'y' });
  assert.deepEqual(ids(got), all);
  assert.ok(a.baca < all.length / 2 && a.baca + b.baca === all.length);
  assert.equal(got.filter((m) => m.viaSecond).length, b.baca);
});

test('akun kedua gagal atau bacaannya kurang: akun utama melengkapi', async () => {
  for (const o of [{ gagal: true }, { hilang: (id) => id === 100 }]) {
    const { d, log } = drive(klien());
    const got = await d.allMessages({ client: klien(o), peer: 'y' });
    assert.deepEqual(ids(got), all);
    assert.ok(!got.some((m) => m.viaSecond));
    assert.equal(log.length, 1);
  }
});

test('tanpa akun kedua tetap lengkap', async () => { assert.deepEqual(ids(await drive(klien()).d.allMessages()), all); });

test('ownDoc: data unduhan dari akun kedua diambil ulang lewat akun utama', async () => {
  const { d } = drive(klien());
  const f = { foreign: true, doc: { milik: 'kedua' }, parts: [{ msgId: 5 }] };
  assert.equal((await d.ownDoc(f)).milik, 'utama');
  assert.equal(f.foreign, false);
});
