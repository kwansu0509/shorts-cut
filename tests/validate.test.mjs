import test from 'node:test';
import assert from 'node:assert/strict';
import { validateArtifact } from '../tools/validate.mjs';

const cand = (i, s = 0, e = 40) => ({ index: i, start: s, end: e, title: 't', why: 'w', hook: 'h' });
const line = { id: 'l1', text: '해설', onscreen_text: '', at: 1, gap: { start: 1, end: 3 }, required: true, mode: 'auto', rewrite_count: 0 };

test('후보 정상', () => assert.equal(validateArtifact('candidates', { candidates: [cand(1), cand(2, 10, 69)] }).ok, true));
test('후보 29초 → 에러', () => assert.equal(validateArtifact('candidates', { candidates: [cand(1, 0, 29)] }).ok, false));
test('후보 60초 → 에러', () => assert.equal(validateArtifact('candidates', { candidates: [cand(1, 0, 60)] }).ok, false));
test('후보 6개 → 에러', () => {
  const r = validateArtifact('candidates', { candidates: [1, 2, 3, 4, 5, 6].map((i) => cand(i)) });
  assert.equal(r.ok, false);
});
test('후보 index 중복 → 에러', () => assert.equal(validateArtifact('candidates', { candidates: [cand(1), cand(1)] }).ok, false));
test('해설 비어 있음', () => {
  const r = validateArtifact('commentary', { clip: { start: 0, end: 40 }, lines: [] });
  assert.equal(r.ok, false); assert.ok(r.errors.includes('해설이 하나도 없음'));
});
test('해설 정상', () => assert.equal(validateArtifact('commentary', { clip: { start: 0, end: 40 }, lines: [line] }).ok, true));
test('번역·리뷰·메타데이터', () => {
  assert.equal(validateArtifact('translation', { lines: [{ start: 0, end: 1, source_text: 'a', ko_text: '가' }] }).ok, true);
  assert.equal(validateArtifact('review', { verdict: 'pass', return_to: null, reasons: [] }).ok, true);
  assert.equal(validateArtifact('review', { verdict: 'maybe', return_to: null, reasons: [] }).ok, false);
  assert.equal(validateArtifact('metadata', { title: 'x'.repeat(101), description: '', tags: [], lang: 'ko' }).ok, false);
  assert.equal(validateArtifact('metadata', { title: '제목', description: 'd', tags: ['a'], lang: 'ko' }).ok, true);
});
test('알 수 없는 이름', () => assert.throws(() => validateArtifact('nope', {})));
