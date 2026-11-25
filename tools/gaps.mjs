import { readJson, cliMain } from './lib/paths.mjs';

const r3 = (x) => Math.round(x * 1000) / 1000;

/**
 * 클립 구간 안에서 말이 없는 틈. 결과는 클립 시작 기준 상대 초.
 * speech: [{start,end}] (원본 영상 기준 초), clip: {start,end}
 */
export function findGaps(speech, clip, { minGap = 0.4 } = {}) {
  const sorted = [...speech].sort((a, b) => a.start - b.start);
  const gaps = [];
  let cursor = clip.start;
  const push = (from, to) => {
    const s = r3(from - clip.start);
    const e = r3(to - clip.start);
    const length = r3(e - s);
    if (length >= minGap) gaps.push({ start: s, end: e, length });
  };
  for (const sp of sorted) {
    if (sp.end <= cursor) continue;
    if (sp.start >= clip.end) break;
    if (sp.start > cursor) push(cursor, sp.start);
    cursor = Math.max(cursor, sp.end);
  }
  if (cursor < clip.end) push(cursor, clip.end);
  return gaps;
}

cliMain(import.meta.url, ({ pos, opts }) => {
  // gaps.mjs <02_transcript.json> --start 10 --end 40 [--minGap 0.4]
  const t = readJson(pos[0]);
  return { gaps: findGaps(t.speech, { start: Number(opts.start), end: Number(opts.end) }, { minGap: opts.minGap ? Number(opts.minGap) : 0.4 }) };
});
