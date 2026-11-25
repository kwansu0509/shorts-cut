import test from 'node:test';
import assert from 'node:assert/strict';
import { fitLine, planFit, commentaryRatio } from '../tools/fit.mjs';

const L = (o = {}) => ({ id: 'a', gap: { start: 0, end: 3 }, required: false, mode: 'auto', rewrite_count: 0, ...o });
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} != ${b}`);

test('틈이 충분하면 fits', () => assert.equal(fitLine(L(), 2).status, 'fits'));
test('짧은 틈 + required → freeze', () => {
  const r = fitLine(L({ gap: { start: 1, end: 1.6 }, required: true }), 2);
  assert.equal(r.status, 'freeze'); near(r.freeze_sec, 1.6);
});
test('틈 없음 + required → freeze 2.2', () => {
  const r = fitLine(L({ gap: { start: 4, end: 4 }, required: true }), 2);
  assert.equal(r.status, 'freeze'); near(r.freeze_sec, 2.2);
});
test('auto: 길면 rewrite, 2회 후 freeze', () => {
  assert.equal(fitLine(L({ gap: { start: 0, end: 2 } }), 3).status, 'rewrite');
  assert.equal(fitLine(L({ gap: { start: 0, end: 2 }, rewrite_count: 2 }), 3).status, 'freeze');
});
test('강제 A: 길면 항상 rewrite, needs_rewrite 포함', () => {
  const line = L({ id: 'x', mode: 'A', gap: { start: 0, end: 2 }, rewrite_count: 2 });
  assert.equal(fitLine(line, 3).status, 'rewrite');
  const p = planFit({ lines: [line, L({ id: 'y' })] }, { x: 3, y: 1 });
  assert.deepEqual(p.needs_rewrite, ['x']);
  assert.equal(p.lines[0].mode, 'A');
  assert.equal(p.lines[1].status, 'fits');
});
test('강제 B → freeze', () => {
  const r = fitLine(L({ mode: 'B' }), 2);
  assert.equal(r.status, 'freeze'); near(r.freeze_sec, 0.2);
  const p = planFit({ lines: [L({ mode: 'B' })] }, { a: 5 });
  assert.equal(p.lines[0].mode, 'B'); near(p.lines[0].freeze_sec, 2.2);
});
test('commentaryRatio', () => {
  const plan = { lines: [{ id: 'a' }, { id: 'b' }] };
  assert.equal(commentaryRatio(plan, { a: 5, b: 7 }, 40), 0.3);
  assert.equal(commentaryRatio(plan, { a: 5, b: 7 }, 0), 0);
});
