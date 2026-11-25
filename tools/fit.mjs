import path from 'node:path';
import { readJson, cliMain } from './lib/paths.mjs';

const r3 = (n) => Math.round(n * 1000) / 1000;

/** 해설 한 줄이 틈에 들어가는지 판정한다. voiceSec = 합성 음성 길이(초) */
export function fitLine(line, voiceSec) {
  const gapLen = Math.max(0, line.gap.end - line.gap.start);
  const freezeSec = r3(Math.max(0, voiceSec - gapLen) + 0.2);
  if (line.mode === 'B') return { status: 'freeze', freeze_sec: freezeSec };
  if (voiceSec <= gapLen - 0.1) return { status: 'fits', freeze_sec: 0 };
  if (line.mode === 'A') return { status: 'rewrite', freeze_sec: 0 };
  if (gapLen < 1.0 && line.required) return { status: 'freeze', freeze_sec: freezeSec };
  if ((line.rewrite_count ?? 0) < 2) return { status: 'rewrite', freeze_sec: 0 };
  return { status: 'freeze', freeze_sec: freezeSec };
}

export function planFit(commentary, durations) {
  const lines = commentary.lines.map((line) => {
    const f = fitLine(line, durations[line.id]);
    const mode = f.status === 'freeze' ? 'B' : 'A';
    return { id: line.id, mode, freeze_sec: f.freeze_sec, status: f.status };
  });
  return { lines, needs_rewrite: lines.filter((l) => l.status === 'rewrite').map((l) => l.id) };
}

export function commentaryRatio(plan, durations, finalSec) {
  if (!(finalSec > 0)) return 0;
  const sum = plan.lines.reduce((a, l) => a + (durations[l.id] ?? 0), 0);
  return r3(sum / finalSec);
}

// CLI: node tools/fit.mjs <commentary.json> <durations.json>
cliMain(import.meta.url, ({ pos }) => {
  const [cf, df] = pos;
  if (!cf || !df) throw new Error('사용법: fit.mjs <commentary.json> <durations.json>');
  return { plan: planFit(readJson(path.resolve(cf)), readJson(path.resolve(df))) };
});
