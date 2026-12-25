import test from 'node:test';
import assert from 'node:assert/strict';

// Tiruan kecil document/window: cukup EventTarget + visibilityState
globalThis.document = Object.assign(new EventTarget(), { visibilityState: 'visible' });
globalThis.window = new EventTarget();
const { onAppBack } = await import('../src/appback.js');

const vis = (s) => { document.visibilityState = s; document.dispatchEvent(new Event('visibilitychange')); };
const app = (s) => window.dispatchEvent(new CustomEvent('awk-app', { detail: s }));

test('kembali lewat visibilitychange atau awk-app resume', () => {
  let n = 0;
  const off = onAppBack(() => n++, 0);
  vis('hidden');
  assert.equal(n, 0);
  vis('visible');
  assert.equal(n, 1);
  app('pause');
  assert.equal(n, 1);
  app('resume'); // APK saat ada transfer: hanya sinyal ini yang muncul
  assert.equal(n, 2);
  off();
  app('resume');
  vis('visible');
  assert.equal(n, 2);
});

test('keduanya muncul untuk kepulangan yang sama: dipanggil sekali', () => {
  let n = 0;
  const off = onAppBack(() => n++);
  app('resume');
  vis('visible');
  assert.equal(n, 1);
  off();
});
