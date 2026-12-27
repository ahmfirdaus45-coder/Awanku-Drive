import { test } from 'node:test';
import assert from 'node:assert/strict';
import { listItems } from '../server/claude.js';
import { hardsubTitles, hardsubText } from '../src/hardlist.js';

const d = (id, n, p, x = {}) => ({ id, n, p, k: 'folder', ...x });
const f = (id, n, p, x = {}) => ({ id, n, p, k: 'file', s: 9, ...x });
const base = [d('ad', 'AniDrive', 'root'), d('an', 'Anime', 'ad'), d('mv', 'Movie', 'ad'), d('hn', 'Anime Hentai', 'ad'), d('ot', 'Anime', 'root')];

test('judul hardsub: pasti, belum dicek, dan yang tidak ikut', () => {
  const L = hardsubTitles([...base,
    d('a', 'Judul A', 'an'), d('a1', 'Season 1', 'a'),
    f('1', 'Ep 10.mkv', 'a1', { sb: 1, si: 1, hs: 2 }), f('2', 'Ep 2.mkv', 'a1', { sb: 1, si: 1 }), f('2s', 'Ep 10.hardsub.srt', 'a1'),
    d('b', 'Judul B', 'an'), f('3', 'Ep 1.mp4', 'b', { sb: 1 }), f('4', 'Ep 2.mkv', 'b', { sb: 1 }), // 4: subtitle gambar belum dicek
    d('c', 'Softsub', 'an'), f('5', 'Ep 1.mkv', 'c'), f('6', 'Ep 2.mkv', 'c', { sb: 1, si: 1 }), f('6s', 'Ep 2.id.srt', 'c'),
    d('e', 'Tanpa tulisan', 'an'), f('7', 'Ep 1.mp4', 'e', { sb: 1, hs: 1 }),
    d('t', 'Sampah', 'an', { t: true }), f('8', 'Ep 1.mp4', 't', { sb: 1, hs: 2 }),
    d('h', 'X', 'hn'), f('9', 'Ep 1.mp4', 'h', { sb: 1, hs: 2 }), d('o', 'Luar', 'ot'), f('10', 'Ep 1.mp4', 'o', { sb: 1, hs: 2 }),
    f('11', 'Film.mp4', 'mv', { sb: 1, hs: 2 }), f('11s', 'Film.hardsub.srt', 'mv'),
  ]);
  assert.deepEqual(L.map((t) => [t.cat, t.title, t.sure, t.eps.length, t.total]), [['Anime', 'Judul A', true, 2, 2], ['Anime', 'Judul B', false, 1, 2], ['Movie', 'Film', true, 1, 1]]);
  assert.deepEqual(L[0].eps.map((e) => e.n), ['Season 1 / Ep 2.mkv', 'Season 1 / Ep 10.mkv']);
  assert.equal(hardsubText(L), 'Anime:\n- Judul A (2 dari 2 video)\n- Judul B (1 dari 2 video, belum dicek)\n\nMovie:\n- Film (1 dari 1 video)');
});

test('folder yang induknya melingkar tidak membuat macet', () => {
  assert.deepEqual(hardsubTitles([d('x', 'Anime', 'y'), d('y', 'AniDrive', 'x'), f('1', 'a.mp4', 'x', { sb: 1 })]), []);
});

test('daftar yang sama bisa disusun server dari Drive', () => {
  const drive = { folders: new Map([['ad', { n: 'AniDrive', p: 'root' }], ['an', { n: 'Anime', p: 'ad' }], ['a', { n: 'Judul', p: 'an' }]]), files: new Map([['1', { id: '1', n: 'Ep 1.mp4', p: 'a', s: 9, meta: { sb: 1, hs: 2 } }]]) };
  assert.deepEqual(hardsubTitles(listItems(drive)).map((t) => [t.title, t.sure]), [['Judul', true]]);
});
