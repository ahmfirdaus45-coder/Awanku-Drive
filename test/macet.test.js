import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { watch, run } from '../server/sources.js';

test('unduhan yang diam dihentikan, yang masih jalan dibiarkan', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'awk-'));
  const jalan = watch(dir, { stall: 400, step: 40 });
  await run('bash', ['-c', `for i in 1 2 3 4 5 6 7 8; do head -c 9000 /dev/zero >> ${dir}/a; sync ${dir}/a; sleep 0.15; done`], { signal: jalan.signal, quiet: true });
  jalan.check(); jalan.stop();
  const t = Date.now();
  const macet = watch(dir, { stall: 400, step: 40 });
  await run('sleep', ['20'], { signal: macet.signal, quiet: true });
  assert.ok(Date.now() - t < 5000);
  assert.throws(() => macet.check(), /macet/);
  macet.stop();
  const batal = new AbortController(); batal.abort();
  const w = watch(dir, { signal: batal.signal, step: 40 });
  assert.throws(() => w.check(), /CANCELLED/);
  w.stop();
  const t2 = Date.now();
  await run('sleep', ['20'], { signal: batal.signal, quiet: true }); // sudah dibatalkan sebelum mulai
  assert.ok(Date.now() - t2 < 5000);
  await fs.rm(dir, { recursive: true, force: true });
});
