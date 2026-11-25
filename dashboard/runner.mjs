// 이어가기 실행기: 대시보드에서 사람이 고른 뒤 Claude Code(claude -p)를 뒤에서 실행해 작업을 이어 간다
import fs from 'node:fs';
import path from 'node:path';
import { REPO_DIR, projectDir } from '../tools/lib/paths.mjs';
import { spawnProgram } from '../tools/lib/proc.mjs';
import { setProjectState } from '../tools/status.mjs';

/** 한 번에 하나만 (모든 프로젝트 통틀어) */
let current = null; // { id, proc }

const failNote = (id) => `이어가기 실패 — Claude Code에서 직접 /cut resume ${id} 를 실행해 주세요`;

/** 명령 문자열을 공백으로 단순 분리 (source.mjs의 ytdlp 옵션과 같은 규칙, 경로에 공백이 있으면 안 됨) */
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
  const { bin, lead } = splitCmd(process.env.CUT_CLAUDE_CMD ?? 'claude');
  const args = [...lead, '-p', resumePrompt(id, reason), '--permission-mode', 'acceptEdits'];

  let finished = false;
  const finish = (ok, detail) => {
    if (finished) return;
    finished = true;
    if (current?.id === id) current = null;
    try { fs.writeSync(fd, `\n[이어가기 ${ok ? '끝' : '실패'}] ${detail}\n`); } catch {}
    try { fs.closeSync(fd); } catch {}
    if (!ok) { try { setProjectState(id, 'failed', failNote(id)); } catch {} }
  };

  let proc;
  try {
    proc = spawnProgram(bin, args, { cwd: REPO_DIR, env: process.env, stdio: ['ignore', fd, fd] });
  } catch (e) {
    current = { id, proc: null };
    finish(false, `실행 오류: ${e.message}`);
    return { started: false, error: `실행할 수 없음: ${e.message}` };
  }
  current = { id, proc };
  proc.on('error', (e) => finish(false, `실행 오류: ${e.message}`));
  proc.on('close', (code) => finish(code === 0, `종료 코드 ${code}`));
  return { started: true };
}
