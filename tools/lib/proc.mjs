// 윈도우·맥·리눅스에서 똑같이 외부 프로그램을 실행/종료하기 위한 도우미
import { spawn, spawnSync } from 'node:child_process';

export const IS_WIN = process.platform === 'win32';

/** 실행 중인 프로세스와 그 자식들까지 강제 종료 */
export function killTree(p) {
  if (IS_WIN) {
    spawnSync('taskkill', ['/pid', String(p.pid), '/T', '/F'], { windowsHide: true });
  } else {
    try { process.kill(-p.pid, 'SIGKILL'); } catch { try { p.kill('SIGKILL'); } catch {} }
  }
  p.stdout?.destroy();
  p.stderr?.destroy();
}

/** 셸 명령 문자열 실행 (윈도우는 cmd.exe, 그 외 sh). 종료 시 프로세스 그룹째 끌 수 있게 준비 */
export function spawnShell(cmd, opts = {}) {
  return spawn(cmd, { shell: true, detached: !IS_WIN, windowsHide: true, ...opts });
}

// cmd.exe가 % 를 환경변수로, " 를 인자 경계로 해석하지 않게 정리
const winQuote = (s) => `"${String(s).replace(/"/g, "'").replace(/%/g, ' percent')}"`;

/**
 * 프로그램 실행. 윈도우에서는 npm으로 설치한 프로그램이 .cmd 파일이라
 * cmd.exe를 거쳐야 하므로 인자를 안전하게 따옴표로 감싼다.
 */
export function spawnProgram(bin, args = [], opts = {}) {
  if (IS_WIN) {
    const line = [bin, ...args].map(winQuote).join(' ');
    return spawn(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', `"${line}"`], { windowsVerbatimArguments: true, windowsHide: true, ...opts });
  }
  return spawn(bin, args, { detached: true, ...opts });
}

/** PATH에서 프로그램 찾기 (which / where) */
export function hasProgram(name) {
  const r = spawnSync(IS_WIN ? 'where' : 'which', [name], { windowsHide: true });
  return r.status === 0;
}

/** 경로를 셸 명령 안에 넣을 때 쓰는 따옴표 (공백이 있는 경로 대비) */
export const shellQuote = (s) => (IS_WIN ? `"${s}"` : `'${String(s).replace(/'/g, `'\\''`)}'`);
