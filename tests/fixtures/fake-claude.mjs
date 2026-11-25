// 테스트용 가짜 claude: 받은 인자를 MARK 파일에 기록하고, FAKE_SLEEP(ms) 뒤,
// FAKE_STATE가 있으면 실제 스킬처럼 `node tools/status.mjs project <id> <state>`로 상태를 넘기고 FAKE_EXIT 코드로 끝난다
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
const args = process.argv.slice(2);
if (process.env.MARK) fs.appendFileSync(process.env.MARK, JSON.stringify({ args, cwd: process.cwd(), has_upload_nonce: 'SHORTS_UPLOAD_NONCE' in process.env }) + '\n');
console.log('가짜 claude 실행:', args[1] ?? '');
const id = /프로젝트 (\S+)를 이어서/.exec(args[1] ?? '')?.[1];
const ms = Number(process.env.FAKE_SLEEP ?? 0);
setTimeout(() => {
  if (process.env.FAKE_STATE && id) {
    spawnSync(process.execPath, ['tools/status.mjs', 'project', id, process.env.FAKE_STATE], { stdio: 'inherit' });
  }
  process.exit(Number(process.env.FAKE_EXIT ?? 0));
}, ms);
