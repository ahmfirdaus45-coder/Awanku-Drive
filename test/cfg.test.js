import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCfg, cfgText, planSync, CFG_TAG } from '../src/cfg.js';
import { parseJob } from '../src/jobs.js';
import { parseMeta } from '../server/meta.js';

test('catatan pengaturan terbaca balik dan tidak terbaca sebagai item Drive atau pemindahan', () => {
  const t = cfgText({ tkey: 'awk_abc', set: { theme: 'dark' }, pref: { view: 'list' } });
  assert.ok(t.includes(CFG_TAG));
  const c = parseCfg(t);
  assert.equal(c.tkey, 'awk_abc');
  assert.equal(c.set.theme, 'dark');
  assert.equal(parseJob(t), null);
  assert.equal(parseMeta(t), null);
});

test('pasang ulang: pengaturan dari Drive dipulihkan', () => {
  const saved = { tkey: 'awk_lama', set: { theme: 'dark' }, pref: { view: 'list' } };
  const r = planSync({ tkey: null, set: null, pref: null }, saved);
  assert.deepEqual(r.restore, saved);
  assert.equal(r.push, null);
});

test('belum ada catatan: pengaturan HP disimpan; beda: kunci tidak ditimpa, pengaturan ikut HP', () => {
  assert.deepEqual(planSync({ tkey: 'awk_a', set: { theme: 'light' }, pref: null }, null).push, { tkey: 'awk_a', set: { theme: 'light' } });
  const r = planSync({ tkey: 'awk_baru', set: { theme: 'light' }, pref: null }, { tkey: 'awk_lama', set: { theme: 'dark' } });
  assert.deepEqual(r.restore, {});
  assert.equal(r.push.tkey, 'awk_lama');
  assert.equal(r.push.set.theme, 'light');
});
