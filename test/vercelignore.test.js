import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, writeFileSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const cfg = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url)));
const script = resolve(new URL('../scripts/vercel-ignore.sh', import.meta.url).pathname);

test('ignoreCommand muat batas Vercel 256 karakter', () => {
  assert.ok(cfg.ignoreCommand.length <= 256, `${cfg.ignoreCommand.length} karakter`);
});

test('langkah lewati build: hanya keluar 0 atau 1, commit lama hilang = bangun', () => {
  const dir = mkdtempSync(join(tmpdir(), 'vign-'));
  const git = (...a) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8' }).trim();
  git('init', '-q');
  git('commit', '-q', '--allow-empty', '-m', 'a');
  git('commit', '-q', '--allow-empty', '-m', 'b');
  const run = (prev) => spawnSync('sh', [script], { cwd: dir, env: { ...process.env, VERCEL_GIT_PREVIOUS_SHA: prev, VERCEL_GIT_COMMIT_SHA: 'x' } }).status;
  assert.equal(run('d5bff3a99f2421b6f07e0234a5c13a4ec48531ca'), 1); // tidak ada di salinan: bangun, bukan gagal
  assert.equal(run(git('rev-parse', 'HEAD^')), 0); // tanpa perubahan: lewati
  writeFileSync(join(dir, 'f.js'), 'x');
  git('add', 'f.js');
  git('commit', '-q', '-m', 'c');
  assert.equal(run(git('rev-parse', 'HEAD^')), 1); // ada perubahan: bangun
  writeFileSync(join(dir, 'README.md'), 'x');
  git('add', 'README.md');
  git('commit', '-q', '-m', 'd');
  assert.equal(run(git('rev-parse', 'HEAD^')), 0); // hanya README: lewati
});
