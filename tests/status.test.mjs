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

test('makeProjectId: YYYYMMDD-HHmm-<영상ID> (현지 시각)', () => {
  assert.equal(st.makeProjectId('dQw4w9WgXcQ', new Date(2026, 10, 5, 9, 7)), '20261105-0907-dQw4w9WgXcQ');
});

test('CLI newid: 링크에서 프로젝트 ID, 링크가 아니면 오류', async () => {
  const { execFileSync } = await import('node:child_process');
  const run = (...a) => { try { return JSON.parse(execFileSync(process.execPath, ['tools/status.mjs', 'newid', ...a], { encoding: 'utf8' })); } catch (e) { return JSON.parse(e.stdout); } };
  const r = run('https://youtu.be/dQw4w9WgXcQ');
  assert.equal(r.ok, true);
  assert.match(r.id, /^\d{8}-\d{4}-dQw4w9WgXcQ$/);
  assert.equal(r.video_id, 'dQw4w9WgXcQ');
  assert.equal(run('https://example.com/x').ok, false);
});

test('CLI project: uploading·uploaded는 거절 (대시보드만), 모듈 함수 setProjectState는 그대로 쓸 수 있음', async () => {
  const { execFileSync } = await import('node:child_process');
  st.initStatus('p1');
  const run = (...a) => { try { return JSON.parse(execFileSync(process.execPath, ['tools/status.mjs', ...a], { encoding: 'utf8', env: process.env })); } catch (e) { return JSON.parse(e.stdout.trim().split('\n').pop()); } };
  for (const s of ['uploading', 'uploaded']) {
    const r = run('project', 'p1', s, '--note', 'x');
    assert.equal(r.ok, false, s);
    assert.match(r.error, /업로드 상태는 대시보드만 바꿀 수 있습니다/);
    assert.equal(st.readStatus('p1').project_state, 'running', '바뀌지 않음');
  }
  assert.equal(run('project', 'p1', 'awaiting_approval').status.project_state, 'awaiting_approval');
  assert.equal(st.setProjectState('p1', 'uploading').project_state, 'uploading');
});
