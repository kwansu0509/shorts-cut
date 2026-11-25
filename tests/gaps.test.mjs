import test from 'node:test';
import assert from 'node:assert/strict';
import { findGaps } from '../tools/gaps.mjs';

const speech = [{ start: 1, end: 3 }, { start: 5, end: 9 }];
const g = (arr) => arr.map(({ start, end }) => ({ start, end }));

test('클립 전체: 말 사이사이의 틈', () => {
  const r = findGaps(speech, { start: 0, end: 10 });
  assert.deepEqual(g(r), [{ start: 0, end: 1 }, { start: 3, end: 5 }, { start: 9, end: 10 }]);
  assert.deepEqual(r.map((x) => x.length), [1, 2, 1]);
});

test('클립 시작 기준 상대 초', () => {
  assert.deepEqual(g(findGaps(speech, { start: 2, end: 8 })), [{ start: 1, end: 3 }]);
});

test('minGap 미만 틈은 제외', () => {
  assert.deepEqual(g(findGaps(speech, { start: 0, end: 10 }, { minGap: 1.5 })), [{ start: 3, end: 5 }]);
  assert.deepEqual(g(findGaps([{ start: 0, end: 4.7 }], { start: 0, end: 5 })), []);
});

test('말이 쉬지 않으면 빈 배열', () => {
  assert.deepEqual(findGaps([{ start: 0, end: 20 }], { start: 2, end: 8 }), []);
});

test('말이 전혀 없으면 클립 전체가 틈, 소수 3자리 반올림', () => {
  assert.deepEqual(findGaps([], { start: 2, end: 8 }), [{ start: 0, end: 6, length: 6 }]);
  const r = findGaps([{ start: 0.1234, end: 1.0004 }], { start: 0, end: 3 });
  assert.deepEqual(r, [{ start: 1, end: 3, length: 2 }]);
});

test('gaps.mjs CLI: --min-gap 0이면 짧은 틈도, --start/--end가 없거나 숫자가 아니면 한국어 오류', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { execFileSync } = await import('node:child_process');
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'gaps-')), 't.json');
  fs.writeFileSync(f, JSON.stringify({ speech: [{ start: 1, end: 3 }, { start: 3.2, end: 9 }] }));
  const run = (...a) => { try { return JSON.parse(execFileSync(process.execPath, ['tools/gaps.mjs', f, ...a], { encoding: 'utf8' })); } catch (e) { return JSON.parse(e.stdout); } };
  assert.deepEqual(g(run('--start', '0', '--end', '10').gaps), [{ start: 0, end: 1 }, { start: 9, end: 10 }]);
  assert.deepEqual(g(run('--start', '0', '--end', '10', '--min-gap', '0').gaps), [{ start: 0, end: 1 }, { start: 3, end: 3.2 }, { start: 9, end: 10 }]);
  for (const args of [[], ['--start', '0'], ['--start', 'x', '--end', '10'], ['--start', '5', '--end', '2']]) {
    const r = run(...args);
    assert.equal(r.ok, false, JSON.stringify(args));
    assert.match(r.error, /--start.*--end/, JSON.stringify(args));
  }
  const r = run('--start', '0', '--end', '10', '--min-gap', 'abc');
  assert.equal(r.ok, false);
  assert.match(r.error, /--min-gap/);
});
