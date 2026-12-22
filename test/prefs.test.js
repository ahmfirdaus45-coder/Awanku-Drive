import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normPrefs, readPrefs, writePrefs, schemeOf, applyTheme, themeVars, wifiHold, knowsNetType, DEFAULTS, PREF_KEY } from '../src/prefs.js';

const mem = () => {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), m };
};

test('isi rusak atau kosong kembali ke bawaan', () => {
  assert.deepEqual(normPrefs(null), { ...DEFAULTS });
  assert.deepEqual(normPrefs({ theme: 'ungu', upMax: 99, wifiOnly: 'ya', resume: 0, autoUpd: null, autoNext: 'x' }), { ...DEFAULTS });
  const ls = mem();
  ls.setItem(PREF_KEY, '{rusak');
  assert.deepEqual(readPrefs(ls), { ...DEFAULTS });
});

test('simpan sebagian, sisanya tetap', () => {
  const ls = mem();
  writePrefs({ theme: 'dark' }, ls);
  writePrefs({ upMax: 5, wifiOnly: true }, ls);
  assert.deepEqual(readPrefs(ls), { ...DEFAULTS, theme: 'dark', upMax: 5, wifiOnly: true });
  writePrefs({ upMax: 4 }, ls); // bukan pilihan: diabaikan
  assert.equal(readPrefs(ls).upMax, 3);
});

test('tema jadi color-scheme', () => {
  assert.equal(schemeOf('light'), 'light');
  assert.equal(schemeOf('dark'), 'dark');
  assert.equal(schemeOf('system'), 'light dark');
});

test('hanya Wi-Fi: menahan upload cuma saat pakai data seluler', () => {
  const on = { ...DEFAULTS, wifiOnly: true };
  assert.equal(wifiHold(on, { type: 'cellular' }), true);
  assert.equal(wifiHold(on, { type: 'wifi' }), false);
  assert.equal(wifiHold(on, { type: 'ethernet' }), false);
  // jenis koneksi tidak diketahui (desktop/iPhone): jangan pernah menahan selamanya
  assert.equal(wifiHold(on, undefined), false);
  assert.equal(wifiHold(on, {}), false);
  assert.equal(wifiHold({ ...DEFAULTS }, { type: 'cellular' }), false);
  assert.equal(knowsNetType({ type: 'wifi' }), true);
  assert.equal(knowsNetType({ effectiveType: '4g' }), false);
});

test('tema Terang/Gelap mengisi variabel light-dark() hasil build, Sistem menghapusnya', () => {
  const props = new Map();
  const doc = { documentElement: { style: { colorScheme: '', setProperty: (k, v) => props.set(k, v), removeProperty: (k) => props.delete(k) } } };
  applyTheme('dark', doc);
  assert.equal(doc.documentElement.style.colorScheme, 'dark');
  assert.equal(props.get('--lightningcss-dark'), 'initial');
  assert.equal(props.get('--lightningcss-light'), ' ');
  applyTheme('light', doc);
  assert.equal(props.get('--lightningcss-light'), 'initial');
  assert.equal(props.get('--lightningcss-dark'), ' ');
  applyTheme('system', doc);
  assert.equal(props.size, 0);
  assert.equal(themeVars('system'), null);
});
