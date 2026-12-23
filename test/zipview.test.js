import test from 'node:test';
import assert from 'node:assert/strict';
import { readZipIndex, extractEntry, zipTree } from '../src/zipview.js';

// Dibuat dengan Python zipfile: folder/, folder/halo.txt (deflate), kosong.bin, mentah.txt (tanpa kompresi)
const ZIP = Uint8Array.from(Buffer.from('UEsDBBQAAAAIADcGl10AAAAAAgAAAAAAAAAHAAAAZm9sZGVyLwMAUEsDBBQAAAAIADcGl13l9OwcEQAAAPAAAAAPAAAAZm9sZGVyL2hhbG8udHh080jMyVdIKc3LTFRU8BgBbABQSwMEFAAAAAgANwaXXQAAAAACAAAAAAAAAAoAAABrb3NvbmcuYmluAwBQSwMEFAAAAAAANwaXXcJBJDUDAAAAAwAAAAoAAABtZW50YWgudHh0YWJjUEsBAhQDFAAAAAgANwaXXQAAAAACAAAAAAAAAAcAAAAAAAAAAAAQAP1BAAAAAGZvbGRlci9QSwECFAMUAAAACAA3Bpdd5fTsHBEAAADwAAAADwAAAAAAAAAAAAAAgAEnAAAAZm9sZGVyL2hhbG8udHh0UEsBAhQDFAAAAAgANwaXXQAAAAACAAAAAAAAAAoAAAAAAAAAAAAAAIABZQAAAGtvc29uZy5iaW5QSwECFAMUAAAAAAA3BpddwkEkNQMAAAADAAAACgAAAAAAAAAAAAAAgAGPAAAAbWVudGFoLnR4dFBLBQYAAAAABAAEAOIAAAC6AAAAAAA=', 'base64'));
let reads = 0;
const read = async (off, len) => { reads++; return ZIP.slice(off, off + len); };

test('ZIP: daftar isi dari ujung file, lalu ambil satu file', async () => {
  const L = await readZipIndex(read, ZIP.length);
  assert.deepEqual(L.map((e) => e.name), ['folder/', 'folder/halo.txt', 'kosong.bin', 'mentah.txt']);
  const T = zipTree(L);
  assert.deepEqual(T.map((e) => e.path), ['folder/halo.txt', 'kosong.bin', 'mentah.txt']);
  const halo = T.find((e) => e.base === 'halo.txt');
  assert.equal(halo.method, 8);
  assert.equal(new TextDecoder().decode(await extractEntry(read, halo)), 'Halo dunia! '.repeat(20));
  assert.equal(new TextDecoder().decode(await extractEntry(read, T.find((e) => e.base === 'mentah.txt'))), 'abc');
  assert.equal((await extractEntry(read, T.find((e) => e.base === 'kosong.bin'))).length, 0);
});

test('ZIP: bukan ZIP atau dikunci memberi pesan yang jelas; jalur ../ disaring', async () => {
  const junk = new Uint8Array(100).fill(7);
  await assert.rejects(readZipIndex(async (o, l) => junk.slice(o, o + l), 100), /Bukan file ZIP/);
  await assert.rejects(extractEntry(read, { enc: true, method: 8 }), /kata sandi/);
  assert.equal(zipTree([{ name: '../jahat.sh', dir: false }, { name: '__MACOSX/a', dir: false }]).length, 0);
});
