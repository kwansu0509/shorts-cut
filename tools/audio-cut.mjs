import fs from 'node:fs';
import { execFileSync } from 'node:child_process';

export function probeDuration(file) {
  if (!fs.existsSync(file)) throw new Error(`파일 없음: ${file}`);
  const out = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file]).toString().trim();
  const d = Number(out);
  if (!Number.isFinite(d)) throw new Error(`길이 측정 실패: ${file}`);
  return d;
}
