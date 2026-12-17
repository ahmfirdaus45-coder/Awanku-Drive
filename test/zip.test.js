import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createZip, crc32, uniqueIn, zipSafe, zipSize } from '../src/zip.js';

const enc = new TextEncoder();
const sha = (u) => createHash('sha256').update(u).digest('hex');
async function* chunks(buf, n = 7) { for (let i = 0; i < buf.length; i += n) yield buf.subarray(i, i + n); }

async function build(force64) {
  const parts = [];
  const z = createZip((b) => { parts.push(Buffer.from(b)); }, { force64 });
  const a = enc.encode('halo dunia\n'.repeat(50));
  const b = new Uint8Array(3000).map((_, i) => i * 7);
  await z.addDir('Folder/');
  await z.addFile('Folder/catatan.txt', a.length, Date.UTC(2026, 11, 17), chunks(a));
  await z.addFile('Folder/sub/data é.bin', b.length, Date.now(), chunks(b, 1000));
  await z.addDir('Folder/kosong');
  const total = await z.finish();
  return { zip: Buffer.concat(parts), a, b, total };
}

const hasPy = (() => { try { execFileSync('python3', ['--version']); return true; } catch { return false; } })();

for (const force64 of [false, true]) {
  test(`zip ${force64 ? 'ZIP64' : 'biasa'} bisa dibaca dan isinya cocok`, { skip: !hasPy && 'python3 tidak ada' }, async () => {
    const { zip, a, b, total } = await build(force64);
    assert.equal(total, zip.length);
    const dir = mkdtempSync(join(tmpdir(), 'awkzip-'));
    try {
      const p = join(dir, 't.zip');
      writeFileSync(p, zip);
      const py = 'import zipfile,sys,hashlib,json\nz=zipfile.ZipFile(sys.argv[1])\nassert z.testzip() is None\nprint(json.dumps({i.filename:[i.file_size,hashlib.sha256(z.read(i)).hexdigest()] for i in z.infolist()}))';
      const r = JSON.parse(execFileSync('python3', ['-I', '-c', py, p]).toString());
      assert.deepEqual(Object.keys(r).sort(), ['Folder/', 'Folder/catatan.txt', 'Folder/kosong/', 'Folder/sub/data é.bin']);
      assert.equal(r['Folder/catatan.txt'][0], a.length);
      assert.equal(r['Folder/catatan.txt'][1], sha(a));
      assert.equal(r['Folder/sub/data é.bin'][1], sha(b));
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
}

test('perkiraan ukuran tidak lebih kecil dari hasil', async () => {
  const { total, a, b } = await build(false);
  const est = zipSize([{ path: 'Folder', dir: true }, { path: 'Folder/catatan.txt', size: a.length }, { path: 'Folder/sub/data é.bin', size: b.length }, { path: 'Folder/kosong', dir: true }]);
  assert.ok(est >= total, `${est} < ${total}`);
});

test('crc32 standar', () => {
  assert.equal(crc32(enc.encode('123456789')), 0xcbf43926);
  const s = enc.encode('Awanku Drive');
  assert.equal(crc32(s.subarray(5), crc32(s.subarray(0, 5))), crc32(s));
});

test('ukuran tidak cocok dianggap gagal', async () => {
  const z = createZip(() => {});
  await assert.rejects(z.addFile('x', 10, 0, chunks(new Uint8Array(5))));
});

test('nama unik dan aman', () => {
  const used = new Set();
  assert.equal(uniqueIn(used, 'a.txt'), 'a.txt');
  assert.equal(uniqueIn(used, 'A.txt'), 'A (1).txt');
  assert.equal(uniqueIn(used, 'a.txt'), 'a (2).txt');
  assert.equal(uniqueIn(used, 'Foto.2024', true), 'Foto.2024');
  assert.equal(zipSafe('a/b:c'), 'a_b_c');
  assert.equal(zipSafe('..'), '_');
  assert.equal(zipSafe(''), 'tanpa nama');
});
