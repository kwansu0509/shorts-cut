// e2e용 가짜 yt-dlp: -J 면 fixture JSON, 아니면 -o 경로에 40초 mp4 (쇼츠 최소 길이 30초를 넘기려고)
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
if (args.includes('-J')) {
  process.stdout.write(fs.readFileSync(path.join(here, '..', 'ytdlp-info.json'), 'utf8'));
} else {
  const out = args[args.indexOf('-o') + 1];
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const r = spawnSync('ffmpeg', ['-y', '-f', 'lavfi', '-i', 'testsrc=duration=40:size=640x360:rate=15', '-f', 'lavfi', '-i', 'sine=duration=40',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', out], { stdio: 'ignore' });
  process.exit(r.status ?? 1);
}
