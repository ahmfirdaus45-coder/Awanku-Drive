import test from 'node:test';
import assert from 'node:assert/strict';
import { docType, safeHref } from '../src/docview.js';

test('jenis dokumen yang dipratinjau', () => {
  assert.equal(docType({ n: 'a.pdf', m: 'application/octet-stream' }), 'pdf');
  assert.equal(docType({ n: 'x', m: 'application/pdf' }), 'pdf');
  assert.equal(docType({ n: 'Skripsi Bab 1.DOCX', m: '' }), 'docx');
  assert.equal(docType({ n: 'lama.doc', m: 'application/msword' }), null);
  assert.equal(docType({ n: 'foto.jpg', m: 'image/jpeg' }), null);
});

test('tautan di dokumen Word hanya web/email', () => {
  assert.equal(safeHref('https://a.b'), 'https://a.b');
  assert.equal(safeHref('mailto:x@y.z'), 'mailto:x@y.z');
  assert.equal(safeHref('javascript:alert(1)'), null);
  assert.equal(safeHref(' JaVaScRiPt:x'), null);
  assert.equal(safeHref('file:///etc'), null);
});
