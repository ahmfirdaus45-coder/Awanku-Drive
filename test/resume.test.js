import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rememberPos, resumeAt } from '../src/resume.js';
import { videoMime } from '../src/mime.js';

test('posisi lanjut nonton', () => {
  let m = rememberPos({}, 'a', 120000, 3600000);
  assert.equal(resumeAt(m, 'a'), 117000);
  m = rememberPos(m, 'a', 3590000, 3600000); // hampir selesai
  assert.equal(resumeAt(m, 'a'), 0);
  m = rememberPos(m, 'b', 5000, 3600000); // baru mulai
  assert.equal(resumeAt(m, 'b'), 0);
  let big = {};
  for (let i = 0; i < 250; i++) big = rememberPos(big, 'v' + i, 60000, 0);
  assert.equal(Object.keys(big).length, 200);
  assert.equal(resumeAt(big, 'v249'), 57000);
});

test('tipe <video> untuk MKV di browser', () => {
  const none = () => '';
  const yes = (t) => (t === 'video/x-matroska' ? 'maybe' : '');
  assert.equal(videoMime({ n: 'Film.MKV', m: 'video/x-matroska' }, none), 'video/webm');
  assert.equal(videoMime({ n: 'Film.mkv' }, yes), 'video/x-matroska');
  assert.equal(videoMime({ n: 'a.mp4', m: 'video/mp4' }, none), 'video/mp4');
});
