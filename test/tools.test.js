import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { toolsReady } from '../server/tools.js';
import { permanent } from '../server/sources.js';

test('alat unduh ditunggu sampai selesai dipasang, dan kegagalannya dilaporkan', async () => {
  const busy = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'awk-')), 'alat');
  await toolsReady({ busy }); // tanpa penanda: langsung lanjut
  fs.writeFileSync(busy, '');
  let ok = false;
  const p = toolsReady({ busy, step: 5 }).then(() => { ok = true; });
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(ok, false);
  fs.rmSync(busy);
  await p;
  fs.writeFileSync(`${busy}.gagal`, '');
  await assert.rejects(toolsReady({ busy }), /gagal dipasang/);
});

test('galat tetap tidak diulang, gangguan sementara tetap diulang', () => {
  for (const m of ['File Google Drive ini ditutup pemiliknya (tidak untuk "siapa saja yang punya link")', 'Pemilik menutup file Google Drive di balik Acefile ini. Coba unduh', 'File Acefile tidak ditemukan atau sudah dihapus', 'Link tidak dikenali']) assert.ok(permanent(m), m);
  for (const m of ['fetch failed', 'Unduhan gagal: timeout', 'HTTP 503', '']) assert.ok(!permanent(m), m);
});
