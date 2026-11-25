import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { tempRoot } from './helpers.mjs';

const FAKE = fileURLToPath(new URL('./fixtures/fake-claude.mjs', import.meta.url));
let root, st, runner;
const waitIdle = async (ms = 10000) => {
  const t0 = Date.now();
  while (runner.isRunning() && Date.now() - t0 < ms) await new Promise((r) => setTimeout(r, 50));
  assert.equal(runner.isRunning(), false, '실행이 끝나야 함');
};

before(async () => {
  root = tempRoot();
  process.env.CUT_CLAUDE_CMD = `node ${FAKE}`;
  process.env.MARK = path.join(root, 'mark.txt');
  st = await import('../tools/status.mjs');
  runner = await import('../dashboard/runner.mjs');
  for (const id of ['ok1', 'bad1', 'busy1', 'busy2']) st.initStatus(id);
});

test('성공 스크립트 → 로그 파일 생성, 상태 유지, 프롬프트 정확', async () => {
  process.env.FAKE_EXIT = '0';
  const r = runner.startResume('ok1', { reason: '구간 선택' });
  assert.deepEqual(r, { started: true });
  assert.equal(runner.isRunning('ok1'), true);
  await waitIdle();
  const logs = fs.readdirSync(path.join(root, 'projects/ok1/logs'));
  assert.equal(logs.length, 1);
  assert.match(logs[0], /^resume-.+\.log$/);
  assert.match(fs.readFileSync(path.join(root, 'projects/ok1/logs', logs[0]), 'utf8'), /가짜 claude 실행/);
  assert.equal(st.readStatus('ok1').project_state, 'running');
  const call = JSON.parse(fs.readFileSync(process.env.MARK, 'utf8').trim().split('\n').pop());
  assert.deepEqual(call.args, ['-p', '.claude/skills/cut/SKILL.md를 읽고 프로젝트 ok1를 이어서 진행해. 이유: 구간 선택', '--permission-mode', 'acceptEdits']);
});

test('exit 1 → failed, note에 /cut resume', async () => {
  process.env.FAKE_EXIT = '1';
  assert.equal(runner.startResume('bad1', { reason: 'x' }).started, true);
  await waitIdle();
  const s = st.readStatus('bad1');
  assert.equal(s.project_state, 'failed');
  assert.ok(s.log.at(-1).note.includes('/cut resume'));
  assert.ok(s.log.at(-1).note.includes('bad1'));
});

test('spawn 오류(없는 명령) → failed', async () => {
  const prev = process.env.CUT_CLAUDE_CMD;
  process.env.CUT_CLAUDE_CMD = 'no-such-claude-cmd-xyz';
  try {
    const r = runner.startResume('ok1', { reason: 'x' });
    assert.equal(r.started, true);
    await waitIdle();
    assert.equal(st.readStatus('ok1').project_state, 'failed');
  } finally { process.env.CUT_CLAUDE_CMD = prev; }
});

test('실행 중 두 번째 startResume → started:false (프로젝트가 달라도)', async () => {
  process.env.FAKE_EXIT = '0';
  process.env.FAKE_SLEEP = '800';
  try {
    assert.equal(runner.startResume('busy1', { reason: 'x' }).started, true);
    assert.deepEqual(runner.startResume('busy1', { reason: 'x' }), { started: false, error: '다른 작업이 실행 중' });
    assert.equal(runner.startResume('busy2', { reason: 'x' }).started, false);
    assert.equal(runner.isRunning('busy2'), false);
    await waitIdle();
  } finally { delete process.env.FAKE_SLEEP; }
});
