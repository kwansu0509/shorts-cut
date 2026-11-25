import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { tempRoot } from './helpers.mjs';

let st;
beforeEach(async () => {
  tempRoot();
  st = await import('../tools/status.mjs');
});

test('init: 모든 단계 waiting, running, url/creator_id 저장', () => {
  const s = st.initStatus('p1', { url: 'https://youtu.be/x', creatorId: 'c1' });
  assert.equal(st.STAGES.length, 10);
  for (const k of st.STAGES) assert.equal(s.stages[k].state, 'waiting');
  assert.equal(s.project_state, 'running');
  const r = st.readStatus('p1');
  assert.equal(r.url, 'https://youtu.be/x');
  assert.equal(r.creator_id, 'c1');
});

test('nextStage: 첫 번째 done 아닌 단계', () => {
  st.initStatus('p1', { url: 'u', creatorId: 'c' });
  assert.equal(st.nextStage('p1'), 'source');
  st.setStage('p1', 'source', 'done');
  assert.equal(st.nextStage('p1'), 'transcript');
  for (const k of st.STAGES) st.setStage('p1', k, 'done');
  assert.equal(st.nextStage('p1'), null);
});

test('알 수 없는 단계/상태는 throw', () => {
  st.initStatus('p1', { url: 'u', creatorId: 'c' });
  assert.throws(() => st.setStage('p1', 'nope', 'done'), /알 수 없는 단계/);
  assert.throws(() => st.setStage('p1', 'source', 'nope'), /알 수 없는 상태/);
  assert.throws(() => st.setProjectState('p1', 'nope'), /알 수 없는 프로젝트 상태/);
});

test('rejected는 rework_count 증가', () => {
  st.initStatus('p1', { url: 'u', creatorId: 'c' });
  st.setStage('p1', 'commentary', 'rejected');
  const s = st.setStage('p1', 'commentary', 'rejected');
  assert.equal(s.stages.commentary.rework_count, 2);
});

test('setProjectState: waiting_choice 허용', () => {
  st.initStatus('p1', { url: 'u', creatorId: 'c' });
  assert.equal(st.setProjectState('p1', 'waiting_choice').project_state, 'waiting_choice');
});
