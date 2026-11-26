// 이어가기 실행기: 대시보드에서 사람이 고른 뒤 Claude Code(claude -p)를 뒤에서 실행해 작업을 이어 간다
import fs from 'node:fs';
import path from 'node:path';
import { REPO_DIR, projectDir, writeJsonAtomic } from '../tools/lib/paths.mjs';
import { spawnProgram, killTree } from '../tools/lib/proc.mjs';
import { readStatus, setProjectState } from '../tools/status.mjs';

/** 한 번에 하나만 (모든 프로젝트 통틀어) */
let current = null; // { id, proc }

const failNote = (id) => `이어가기 실패 — Claude Code에서 직접 /cut resume ${id} 를 실행해 주세요`;
const timeoutNote = (id) => `이어가기 시간 초과 — Claude Code에서 직접 /cut resume ${id} 를 실행해 주세요`;
/** 이어가기 한 번의 최대 시간. 기본 90분 (테스트는 CUT_RESUME_TIMEOUT_MS) */
const timeoutMs = () => Number(process.env.CUT_RESUME_TIMEOUT_MS) || 90 * 60 * 1000;
const stoppedNote = (id) => `대시보드가 꺼져 이어가기가 중단됨 — Claude Code에서 직접 /cut resume ${id} 를 실행해 주세요`;

/** 이어가기 진행 표시 파일: 대시보드가 실행 도중 꺼졌는지 다음 시작 때 알 수 있게 */
export const pendingFile = (id) => path.join(projectDir(id), 'logs', 'resume.pending');

/**
 * 대시보드 시작 시: 표시 파일이 남아 있는데 이 실행기가 모르는 프로젝트는 중단된 것 → failed.
 * 표시 파일이 없는 'running'은 손대지 않는다(사용자가 Claude Code에서 직접 돌리는 중일 수 있음).
 */
export function recoverInterrupted(id) {
  const f = pendingFile(id);
  if (!fs.existsSync(f) || isRunning(id)) return false;
  setProjectState(id, 'failed', stoppedNote(id));
  fs.rmSync(f, { force: true });
  return true;
}

/** 명령 문자열을 공백으로 단순 분리 (config/source.json의 ytdlp 값과 같은 규칙, 경로에 공백이 있으면 안 됨) */
function splitCmd(cmd) {
  const [bin, ...lead] = String(cmd).trim().split(/\s+/);
  return { bin, lead };
}

export const resumePrompt = (id, reason) => `.claude/skills/cut/SKILL.md를 읽고 프로젝트 ${id}를 이어서 진행해. 이유: ${reason}`;

/** id 없이 부르면 무엇이든 실행 중인지, id를 주면 그 프로젝트가 실행 중인지 */
export function isRunning(id) {
  return id === undefined ? current !== null : current?.id === id;
}

export function startResume(id, { reason = '' } = {}) {
  if (current) return { started: false, error: '다른 작업이 실행 중' };
  const dir = projectDir(id);
  const logDir = path.join(dir, 'logs');
  fs.mkdirSync(logDir, { recursive: true });
  // 윈도우 파일 이름에 ':'를 쓸 수 없어 ISO 시각의 ':'와 '.'을 '-'로 바꾼다
  const logFile = path.join(logDir, `resume-${new Date().toISOString().replace(/[:.]/g, '-')}.log`);
  const fd = fs.openSync(logFile, 'a');
  const pending = pendingFile(id);
  const { bin, lead } = splitCmd(process.env.CUT_CLAUDE_CMD ?? 'claude');
  const args = [...lead, '-p', resumePrompt(id, reason)]; // 기본 권한 모드: .claude/settings.json의 허용 목록만 (acceptEdits는 쓰지 않음)

  let finished = false;
  let timer = null;
  const finish = (ok, detail, note = failNote(id)) => {
    if (finished) return;
    finished = true;
    clearTimeout(timer);
    if (current?.id === id) current = null;
    try { fs.writeSync(fd, `\n[이어가기 ${ok ? '끝' : '실패'}] ${detail}\n`); } catch {}
    try { fs.closeSync(fd); } catch {}
    try { fs.rmSync(pending, { force: true }); } catch {}
    // 정상 종료여도 상태가 아직 'running'이면 Claude가 멈출 곳까지 가지 못한 것 → failed
    let stuck = false;
    if (ok) { try { stuck = readStatus(id).project_state === 'running'; } catch {} }
    if (!ok || stuck) { try { setProjectState(id, 'failed', note); } catch {} }
  };

  let proc;
  try {
    // 업로드 확인값은 claude에게 절대 넘기지 않는다
    const { SHORTS_UPLOAD_NONCE: _n, ...env } = process.env;
    proc = spawnProgram(bin, args, { cwd: REPO_DIR, env, stdio: ['ignore', fd, fd] });
  } catch (e) {
    current = { id, proc: null };
    finish(false, `실행 오류: ${e.message}`);
    return { started: false, error: `실행할 수 없음: ${e.message}` };
  }
  current = { id, proc };
  try { writeJsonAtomic(pending, { pid: proc.pid ?? null, started_at: new Date().toISOString() }); } catch {}
  // 멈춘 claude가 전역 잠금을 영원히 잡고 있지 않게: 시간이 지나면 프로세스째 끄고 failed
  timer = setTimeout(() => {
    try { killTree(proc); } catch {}
    finish(false, `시간 초과 (${Math.round(timeoutMs() / 1000)}초)`, timeoutNote(id));
  }, timeoutMs());
  timer.unref?.();
  proc.on('error', (e) => finish(false, `실행 오류: ${e.message}`));
  proc.on('close', (code) => finish(code === 0, `종료 코드 ${code}`));
  return { started: true };
}
