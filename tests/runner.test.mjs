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

test('성공 스크립트(상태를 넘김) → 로그 파일 생성, 넘긴 상태 유지, 프롬프트 정확, 표시 파일 삭제', async () => {
  process.env.FAKE_EXIT = '0';
  process.env.FAKE_STATE = 'awaiting_approval';
  process.env.SHORTS_UPLOAD_NONCE = 'should-not-leak';
  let r;
  try {
    r = runner.startResume('ok1', { reason: '구간 선택' });
    assert.deepEqual(r, { started: true });
    assert.equal(runner.isRunning('ok1'), true);
    const pend = JSON.parse(fs.readFileSync(path.join(root, 'projects/ok1/logs/resume.pending'), 'utf8'));
    assert.ok(pend.started_at);
    assert.ok('pid' in pend);
    await waitIdle();
  } finally { delete process.env.FAKE_STATE; delete process.env.SHORTS_UPLOAD_NONCE; }
  assert.ok(!fs.existsSync(path.join(root, 'projects/ok1/logs/resume.pending')));
  const logs = fs.readdirSync(path.join(root, 'projects/ok1/logs'));
  assert.equal(logs.length, 1);
  assert.match(logs[0], /^resume-.+\.log$/);
  assert.match(fs.readFileSync(path.join(root, 'projects/ok1/logs', logs[0]), 'utf8'), /가짜 claude 실행/);
  assert.equal(st.readStatus('ok1').project_state, 'awaiting_approval');
  const call = JSON.parse(fs.readFileSync(process.env.MARK, 'utf8').trim().split('\n').pop());
  assert.equal(call.has_upload_nonce, false, '업로드 확인값은 claude에게 넘기지 않음');
  assert.deepEqual(call.args, ['-p', '.claude/skills/cut/SKILL.md를 읽고 프로젝트 ok1를 이어서 진행해. 이유: 구간 선택', '--permission-mode', 'acceptEdits']);
});

test('exit 0 인데 상태가 그대로 running → failed', async () => {
  st.initStatus('stuck1');
  process.env.FAKE_EXIT = '0';
  assert.equal(runner.startResume('stuck1', { reason: 'x' }).started, true);
  await waitIdle();
  const s = st.readStatus('stuck1');
  assert.equal(s.project_state, 'failed');
  assert.ok(s.log.at(-1).note.includes('/cut resume stuck1'));
});

test('recoverInterrupted: 표시 파일 있으면 failed + 삭제, 없으면 running 그대로', () => {
  st.initStatus('gone1');
  st.initStatus('manual1');
  fs.mkdirSync(path.join(root, 'projects/gone1/logs'), { recursive: true });
  fs.writeFileSync(path.join(root, 'projects/gone1/logs/resume.pending'), JSON.stringify({ pid: 1, started_at: 'x' }));
  assert.equal(runner.recoverInterrupted('gone1'), true);
  assert.equal(runner.recoverInterrupted('manual1'), false);
  const s = st.readStatus('gone1');
  assert.equal(s.project_state, 'failed');
  assert.equal(s.log.at(-1).note, '대시보드가 꺼져 이어가기가 중단됨 — Claude Code에서 직접 /cut resume gone1 를 실행해 주세요');
  assert.ok(!fs.existsSync(path.join(root, 'projects/gone1/logs/resume.pending')));
  assert.equal(st.readStatus('manual1').project_state, 'running');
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

test('시간 초과 → 프로세스 종료, failed + 시간 초과 안내, 다음 이어가기 가능', async () => {
  st.initStatus('slow1');
  process.env.FAKE_EXIT = '0';
  process.env.FAKE_SLEEP = '20000';
  process.env.FAKE_STATE = 'awaiting_approval';
  process.env.CUT_RESUME_TIMEOUT_MS = '300';
  const t0 = Date.now();
  try {
    assert.equal(runner.startResume('slow1', { reason: 'x' }).started, true);
    await waitIdle(5000);
  } finally {
    delete process.env.FAKE_SLEEP;
    delete process.env.FAKE_STATE;
    delete process.env.CUT_RESUME_TIMEOUT_MS;
  }
  assert.ok(Date.now() - t0 < 5000, '시간 초과로 바로 끝나야 함');
  const s = st.readStatus('slow1');
  assert.equal(s.project_state, 'failed');
  assert.equal(s.log.at(-1).note, '이어가기 시간 초과 — Claude Code에서 직접 /cut resume slow1 를 실행해 주세요');
  assert.ok(!fs.existsSync(path.join(root, 'projects/slow1/logs/resume.pending')));
  // 죽은 프로세스가 나중에 상태를 바꾸지 않는다
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(st.readStatus('slow1').project_state, 'failed');
});
