import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * 임시 저장소 루트를 만들고 SHORTS_ROOT로 지정한다.
 * 테스트는 mock 자막·음성을 쓰므로 SHORTS_ALLOW_MOCK=1로 자동 검수의 mock 차단을 푼다.
 */
export function tempRoot() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shorts-cut-'));
  process.env.SHORTS_ROOT = dir;
  process.env.SHORTS_ALLOW_MOCK = '1';
  return dir;
}

/** ffmpeg로 테스트 원본 영상(640x360 화면 + 사인파 소리)을 만든다 */
export async function makeTestVideo(file, sec) {
  const { execFileSync } = await import('node:child_process');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  execFileSync('ffmpeg', ['-v', 'error', '-y',
    '-f', 'lavfi', '-i', `testsrc=size=640x360:rate=30:duration=${sec}`,
    '-f', 'lavfi', '-i', `sine=frequency=440:sample_rate=44100:duration=${sec}`,
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', file]);
  return file;
}
