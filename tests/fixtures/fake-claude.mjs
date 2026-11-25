// 테스트용 가짜 claude: 받은 인자를 MARK 파일에 기록하고 FAKE_SLEEP(ms) 뒤 FAKE_EXIT 코드로 끝난다
import fs from 'node:fs';
const args = process.argv.slice(2);
if (process.env.MARK) fs.appendFileSync(process.env.MARK, JSON.stringify({ args, cwd: process.cwd() }) + '\n');
console.log('가짜 claude 실행:', args[1] ?? '');
const ms = Number(process.env.FAKE_SLEEP ?? 0);
setTimeout(() => process.exit(Number(process.env.FAKE_EXIT ?? 0)), ms);
