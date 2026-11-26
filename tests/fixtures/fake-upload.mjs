// 테스트용 가짜 업로드: 프로젝트 ID를 UPMARK에 덧붙이고, NONCEMARK가 있으면 받은 확인값과 그때의 .approvals/<id>.json을 기록한다
import fs from 'node:fs';
import path from 'node:path';
const id = process.argv[2];
fs.appendFileSync(process.env.UPMARK, id);
if (process.env.NONCEMARK) {
  const approval = JSON.parse(fs.readFileSync(path.join(process.env.SHORTS_ROOT, '.approvals', `${id}.json`), 'utf8'));
  fs.writeFileSync(process.env.NONCEMARK, JSON.stringify({ nonce: process.env.SHORTS_UPLOAD_NONCE ?? null, approval }));
}
