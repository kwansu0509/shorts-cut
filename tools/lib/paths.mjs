import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

/** 저장소 루트. 테스트는 SHORTS_ROOT로 임시 폴더를 쓴다. */
export function root() {
  return process.env.SHORTS_ROOT ? path.resolve(process.env.SHORTS_ROOT) : REPO;
}
export const REPO_DIR = REPO;

export function projectDir(id) {
  if (!/^[\w.\-가-힣]+$/.test(id)) throw new Error(`잘못된 프로젝트 ID: ${id}`);
  return path.join(root(), 'projects', id);
}

/**
 * 업로드 승인 기록: 저장소 루트의 .approvals/<id>.json (git에 올리지 않음).
 * projects/ 밖에 두고 .claude/settings.json에서 Claude의 읽기·쓰기를 막는다. 대시보드만 쓴다.
 */
export function approvalFile(id) {
  projectDir(id); // 같은 ID 규칙으로 검사
  return path.join(root(), '.approvals', `${id}.json`);
}

export function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

export function writeJsonAtomic(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n');
  // 윈도우는 다른 프로세스(대시보드·백신)가 파일을 읽는 순간 rename이 EPERM/EBUSY로 실패할 수 있어 잠깐 기다렸다 재시도
  for (let i = 0; ; i++) {
    try { fs.renameSync(tmp, file); return; }
    catch (e) {
      if (i >= 20 || !['EPERM', 'EACCES', 'EBUSY'].includes(e.code)) { try { fs.rmSync(tmp, { force: true }); } catch {} throw e; }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25 * (i + 1));
    }
  }
}

/**
 * config/<name> 읽기. 없으면 어떤 예시 파일을 복사하면 되는지 한국어로 알려 준다.
 * config/tts.json·whisper.json은 PC마다 다르므로 git에 올리지 않고 *.example.json을 복사해 만든다.
 */
export function readConfig(name, howTo) {
  const f = path.join(root(), 'config', name);
  if (!fs.existsSync(f)) throw new Error(`config/${name}이 없습니다 — ${howTo} (README "PC 설치" 참고)`);
  return readJson(f);
}

/** 간단한 인자 파서: 위치 인자 + --key value */
export function parseArgs(argv) {
  const pos = [];
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) opts[key] = true;
      else { opts[key] = next; i++; }
    } else pos.push(a);
  }
  return { pos, opts };
}

/** CLI 래퍼: 결과 JSON을 출력, 실패 시 {ok:false,error} + exit 1 */
export function cliMain(importMetaUrl, fn) {
  const same = (a, b) => (process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b);
  if (process.argv[1] && same(path.resolve(process.argv[1]), fileURLToPath(importMetaUrl))) {
    Promise.resolve()
      .then(() => fn(parseArgs(process.argv.slice(2))))
      .then((res) => {
        process.stdout.write(JSON.stringify({ ok: true, ...(res ?? {}) }) + '\n');
      })
      .catch((err) => {
        process.stdout.write(JSON.stringify({ ok: false, error: String(err?.message ?? err) }) + '\n');
        process.exitCode = 1;
      });
  }
}
