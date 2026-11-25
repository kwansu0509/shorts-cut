// 가짜 yt-dlp: -J 면 fixture JSON 출력, 아니면 -o 경로에 ffmpeg로 10초 mp4 생성
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
if (args.includes('-J')) {
  process.stdout.write(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'ytdlp-info.json'), 'utf8'));
} else {
  const out = args[args.indexOf('-o') + 1];
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const r = spawnSync('ffmpeg', ['-y', '-f', 'lavfi', '-i', 'testsrc=duration=10:size=320x240:rate=15', '-f', 'lavfi', '-i', 'sine=duration=10',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', out], { stdio: 'ignore' });
  process.exit(r.status ?? 1);
}
