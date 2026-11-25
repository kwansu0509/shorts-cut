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

const USAGE = '사용법: gaps.mjs <02_transcript.json> --start <구간 시작초> --end <구간 끝초> [--min-gap 0.4]';
const num = (v) => (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : NaN);

cliMain(import.meta.url, ({ pos, opts }) => {
  // gaps.mjs <02_transcript.json> --start 10 --end 40 [--min-gap 0.4]  (--min-gap 0 이면 아주 짧은 틈까지)
  if (!pos[0]) throw new Error(USAGE);
  const start = num(opts.start);
  const end = num(opts.end);
  if (Number.isNaN(start) || Number.isNaN(end)) throw new Error(`--start와 --end에 숫자(초)를 적어 주세요 — ${USAGE}`);
  if (end <= start) throw new Error(`--start(${start})보다 --end(${end})가 커야 합니다 — ${USAGE}`);
  const mg = opts['min-gap'] ?? opts.minGap;
  const minGap = mg === undefined ? 0.4 : num(mg);
  if (Number.isNaN(minGap) || minGap < 0) throw new Error(`--min-gap에는 0 이상의 숫자(초)를 적어 주세요 — ${USAGE}`);
  const t = readJson(pos[0]);
  return { gaps: findGaps(t.speech ?? [], { start, end }, { minGap }) };
});
