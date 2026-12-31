import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { planDlsite, dlsiteAll, codesOf } from '../server/dlsite.js';
import { categoryOf } from '../server/claude.js';

const W = { workno: 'RJ01014447', work_name: 'Nao Kodato', maker_name: 'CANDY VOICE', regist_date: '2023-01-16 00:00:00', age_category: 1, intro_s: 'A calm night. Rest well.', genres: [{ name: 'Bisikan' }], creaters: { voice_by: [{ name: '佐倉' }] }, image_main: { url: '//img.dlsite.jp/a.jpg' } };
const mk = (dirs, list) => {
  const folders = new Map([['a', 'AniDrive', 'root'], ['k', 'ASMR', 'a'], ...dirs].map(([id, n, p]) => [id, { id, n, p }]));
  const files = new Map(list.map(([id, n, p, t, meta = {}]) => [id, { id, n, p, s: 10, t: !!t, meta }]));
  const up = [];
  const drive = { files, folders, setMeta: async (f, p) => { f.meta = { ...f.meta, ...p }; }, uploadFile: async (f, o) => { up.push([o.parent, o.name, await readFile(f)]); files.set('u' + up.length, { id: 'u' + up.length, n: o.name, p: o.parent, s: 1, meta: {} }); } };
  return { drive, files, folders, up, inCat: categoryOf(drive, /asmr/i, null) };
};
const web = (map, seen = []) => async (u) => { seen.push(u); const c = /workno=(\w+)/.exec(u)?.[1]; return c ? { ok: true, json: async () => (map[c] ? [map[c]] : []) } : { ok: true, headers: new Headers({ 'content-type': 'image/jpeg' }), arrayBuffer: async () => new ArrayBuffer(5000) }; };
const opt = { offline: async ({ lines }) => ({ t: lines.map((x) => 'ID ' + x) }), log: () => {}, work: '/tmp/awk-test-dls', gap: 0 };

test('kode karya dibaca dari nama folder', () => {
  assert.deepEqual(codesOf('[RJ01014447] Judul rj252835'), ['RJ01014447', 'RJ252835']);
  assert.deepEqual(codesOf('XRJ123456 RJ1234567'), []);
});
test('info & sampul diisi sekali, folder berupa kode mendapat judul, milik sendiri tidak ditimpa', async () => {
  const { drive, up, inCat } = mk([['w1', 'RJ01014447', 'k'], ['w2', 'Judulku (RJ01014447)', 'k'], ['w3', 'Tanpa kode', 'k'], ['w4', 'Lain', 'k'], ['s', 'mp3 RJ01014447', 'w4']],
    [['1', '01.mp3', 'w1'], ['2', '01.mp3', 'w2'], ['g', 'foto.png', 'w2'], ['3', '01.mp3', 'w3'], ['4', '01.mp3', 's'], ['i', 'info.txt', 'w4'], ['c', 'cover.jpg', 'w4', true]]);
  const r = await dlsiteAll(drive, { ...opt, inCat, get: web({ RJ01014447: W }) });
  assert.deepEqual(up.map((x) => x.slice(0, 2)), [['w1', 'info.txt'], ['w1', 'cover.jpg'], ['w2', 'info.txt']]);
  assert.match(String(up[0][2]), /^Judul: Nao Kodato\n\nID A calm night\. ID Rest well\.\n\nCircle: CANDY VOICE\nPengisi suara: 佐倉\nRilis: 16 Januari 2023\nGenre: Bisikan/);
  assert.doesNotMatch(String(up[2][2]), /^Judul:/m);
  assert.equal(r.tanpa_kode, 1);
  assert.equal((await dlsiteAll(drive, { ...opt, inCat, get: web({}) })).karya, 0);
});
test('tidak ada di DLsite: ditandai, dicari lagi setelah 30 hari; genre anak-anak pada karya dewasa dilewati', async () => {
  const { drive, files, folders, up, inCat } = mk([['w1', 'RJ111111', 'k'], ['w2', 'RJ222222', 'k']], [['1', '01.mp3', 'w1'], ['2', '01.mp3', 'w2']]);
  const r = await dlsiteAll(drive, { ...opt, inCat, get: web({ RJ222222: { ...W, age_category: 3, genres: [{ name: 'Loli' }] } }) });
  assert.deepEqual([r.tidak_ada, r.dilewati, up.length], [1, 1, 0]);
  assert.equal(planDlsite(files.values(), folders, inCat).jobs.length, 0);
  assert.equal(planDlsite(files.values(), folders, inCat, Date.now() + 31 * 86400000).jobs.length, 2);
});
test('DLsite menolak: berhenti, tidak dipaksa', async () => {
  const { drive, inCat } = mk([['w1', 'RJ111111', 'k'], ['w2', 'RJ222222', 'k']], [['1', '01.mp3', 'w1'], ['2', '01.mp3', 'w2']]);
  let n = 0;
  await dlsiteAll(drive, { ...opt, inCat, get: async () => { n++; return { ok: false, status: 403 }; } });
  assert.equal(n, 1);
});
