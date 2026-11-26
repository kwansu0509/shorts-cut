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

// 해설 자리 검사: 원본 기준 말 구간 → 구간(clip 10~45초) 기준으로는 말 0~2, 5~10, 10~15 / 틈 2~5, 15~35
const speech = [{ start: 10, end: 12 }, { start: 15, end: 20 }, { start: 20, end: 25 }];
const clip = { start: 10, end: 45 };
const cm = (over) => ({ clip, lines: [{ ...line, id: 'c1', required: false, at: 2.5, gap: { start: 2, end: 5 }, ...over }] });
const place = (over) => validateArtifact('commentary', cm(over), { speech });

test('해설 자리: 틈 안이면 통과, 0.05초 오차 허용', () => {
  assert.deepEqual(place({}).errors, []);
  assert.deepEqual(place({ at: 15, gap: { start: 15, end: 35 } }).errors, []);
  assert.deepEqual(place({ at: 1.97, gap: { start: 1.97, end: 5.03 } }).errors, []);
});

test('해설 자리: 틈이 구간 밖이면 오류 (줄 id 포함)', () => {
  const r = place({ at: 30, gap: { start: 30, end: 36 } });
  assert.equal(r.ok, false);
  assert.match(r.errors.join(), /해설 c1: 틈\(30~36초\)이 구간\(0~35초\) 밖입니다/);
});

test('해설 자리: at이 틈 밖이면 오류', () => {
  const r = place({ at: 6 });
  assert.equal(r.ok, false);
  assert.match(r.errors.join(), /해설 c1: 시작 시각 at 6초가 틈\(2~5초\) 밖입니다/);
});

test('해설 자리: 말하는 구간과 0.05초 넘게 겹치면 오류', () => {
  const r = place({ at: 1, gap: { start: 1, end: 5 } });
  assert.equal(r.ok, false);
  assert.match(r.errors.join(), /해설 c1: 틈\(1~5초\)이 말하는 구간과 겹칩니다/);
});

test('해설 자리: 길이 0초 틈은 말 경계 + required:true 일 때만 (정지 화면 B)', () => {
  // 10초: 말과 말이 쉬지 않고 이어지는 경계
  assert.deepEqual(place({ at: 10, gap: { start: 10, end: 10 }, required: true }).errors, []);
  let r = place({ at: 10, gap: { start: 10, end: 10 }, required: false });
  assert.equal(r.ok, false);
  assert.match(r.errors.join(), /해설 c1: 길이 0초 틈은 required: true일 때만/);
  // 말 한가운데(7초)는 경계가 아님
  r = place({ at: 7, gap: { start: 7, end: 7 }, required: true });
  assert.equal(r.ok, false);
  assert.match(r.errors.join(), /해설 c1: 틈\(7~7초\)이 말하는 구간과 겹칩니다/);
});

test('validate.mjs CLI: 같은 폴더의 02_transcript.json으로 해설 자리를 검사', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { execFileSync } = await import('node:child_process');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'val-'));
  fs.writeFileSync(path.join(dir, '02_transcript.json'), JSON.stringify({ speech }));
  fs.writeFileSync(path.join(dir, '05_commentary.json'), JSON.stringify(cm({ at: 1, gap: { start: 1, end: 5 } })));
  const run = () => { try { return execFileSync(process.execPath, ['tools/validate.mjs', 'commentary', path.join(dir, '05_commentary.json')], { encoding: 'utf8' }); } catch (e) { return e.stdout; } };
  assert.match(run(), /"ok":false.*말하는 구간과 겹칩니다/);
  fs.writeFileSync(path.join(dir, '05_commentary.json'), JSON.stringify(cm({})));
  assert.match(run(), /"ok":true/);
});

test('review return_to는 translation·commentary·render·null만', () => {
  for (const r of ['translation', 'commentary', 'render', null]) assert.equal(validateArtifact('review', { verdict: 'reject', return_to: r, reasons: ['x'] }).ok, true, String(r));
  for (const r of ['voice', 'metadata', 'source', '']) assert.equal(validateArtifact('review', { verdict: 'reject', return_to: r, reasons: ['x'] }).ok, false, r);
});
test('해설 줄 id는 영문·숫자·_·- 1~40자만 (경로로 쓰이므로)', () => {
  const c = (id) => validateArtifact('commentary', { clip: { start: 0, end: 40 }, lines: [{ ...line, id }] });
  for (const bad of ['../../x', 'a/b', 'a\\b', '', 'x'.repeat(41), '한글']) assert.equal(c(bad).ok, false, bad);
  for (const good of ['l1', 'line_2-b', 'x'.repeat(40)]) assert.equal(c(good).ok, true, good);
});
