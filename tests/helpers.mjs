import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** 임시 저장소 루트를 만들고 SHORTS_ROOT로 지정한다 */
export function tempRoot() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shorts-cut-'));
  process.env.SHORTS_ROOT = dir;
  return dir;
}
