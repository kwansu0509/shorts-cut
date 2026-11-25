// 렌더 타임라인(정지 화면 삽입)과 ASS 자막(번역 + 해설 문구)
import fs from 'node:fs';
import path from 'node:path';
import { root, projectDir, readJson, cliMain } from './lib/paths.mjs';

const r3 = (n) => Math.round(n * 1000) / 1000;
export const DEFAULT_FONT = 'Malgun Gothic';

/**
 * clip(원본 초), plan(voice.json의 plan), durations(줄별 음성 길이),
 * commentaryLines(05_commentary.json lines — 틈 위치가 필요해서 받음)
 * → 재생/정지 구간, 원본 초 → 결과 영상 초 변환, 총 길이, 해설 음성 배치
 */
export function buildTimeline(clip, plan, durations = {}, commentaryLines = []) {
  const byId = new Map(commentaryLines.map((l) => [l.id, l]));
  const lineOf = (id) => {
    const l = byId.get(id);
    if (!l) throw new Error(`해설 줄을 찾을 수 없습니다: ${id}`);
    return l;
  };
  const clamp = (s) => Math.min(clip.end, Math.max(clip.start, s));

  // B 줄마다 틈 시작 위치에 정지 구간 (같은 위치는 합친다)
  const freezeMap = new Map();
  for (const p of plan.lines) {
    if (p.mode !== 'B' || !(p.freeze_sec > 0)) continue;
    const at = r3(clamp(clip.start + lineOf(p.id).gap.start));
    freezeMap.set(at, r3((freezeMap.get(at) ?? 0) + p.freeze_sec));
  }
  const freezes = [...freezeMap.entries()].sort((a, b) => a[0] - b[0]).map(([at_src, sec]) => ({ at_src, sec }));

  // 원본 초 → 결과 초. 정지 지점 자체는 정지 시작 시각으로 간다
  const map = (src) => {
    let out = src - clip.start;
    for (const f of freezes) if (f.at_src < src) out += f.sec;
    return r3(out);
  };

  const segments = [];
  let cur = clip.start;
  for (const f of freezes) {
    if (f.at_src > cur) segments.push({ kind: 'play', src_start: r3(cur), src_end: f.at_src, out_start: map(cur) });
    segments.push({ kind: 'freeze', at_src: f.at_src, sec: f.sec, out_start: map(f.at_src) });
    cur = f.at_src;
  }
  if (clip.end > cur) segments.push({ kind: 'play', src_start: r3(cur), src_end: r3(clip.end), out_start: map(cur) });

  const total = r3(clip.end - clip.start + freezes.reduce((a, f) => a + f.sec, 0));

  // 해설 음성: A는 map(clip.start + at), B는 그 줄의 정지 시작
  const audio = plan.lines.map((p) => {
    const l = lineOf(p.id);
    const out_start = p.mode === 'B' ? map(r3(clamp(clip.start + l.gap.start))) : map(clamp(clip.start + l.at));
    return { id: p.id, out_start, dur: r3(durations[p.id] ?? 0) };
  });

  return { segments, map, total, audio };
}

/** ASS 텍스트 이스케이프: \ { } 와 줄바꿈 */
export function escapeAss(s) {
  return String(s ?? '')
    .replace(/\\/g, '\\⁠') // 역슬래시 뒤에 보이지 않는 문자를 넣어 \N \h 같은 명령으로 읽히지 않게
    .replace(/\{/g, '\\{')
    .replace(/\}/g, '\\}')
    .replace(/\r?\n/g, '\\N');
}

const ts = (sec) => {
  const cs = Math.max(0, Math.round(sec * 100));
  const h = Math.floor(cs / 360000);
  const m = Math.floor((cs % 360000) / 6000);
  const s = Math.floor((cs % 6000) / 100);
  const c = cs % 100;
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(c).padStart(2, '0')}`;
};

/** 번역 자막(Trans, 하단 1/3)과 해설 문구(Comment, 노랑, 상단 1/3) ASS 문자열 */
export function buildAss(translation, commentary, timeline, opts = {}) {
  const font = opts.font || DEFAULT_FONT;
  const clip = commentary.clip;
  const out = [
    '[Script Info]',
    'ScriptType: v4.00+',
    'PlayResX: 1080',
    'PlayResY: 1920',
    'WrapStyle: 0',
    'ScaledBorderAndShadow: yes',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    // 하단 가운데(2), 바닥에서 260px 위 → 화면 아래 1/3 안
    `Style: Trans,${font},64,&H00FFFFFF,&H00FFFFFF,&H00000000,&H80000000,-1,0,0,0,100,100,0,0,1,4,1,2,60,60,260,1`,
    // 상단 가운데(8), 위에서 300px 아래 → 화면 위 1/3 안, 노랑 #FFD84D (ASS는 BGR)
    `Style: Comment,${font},72,&H004DD8FF,&H004DD8FF,&H00000000,&H80000000,-1,0,0,0,100,100,0,0,1,5,1,8,60,60,300,1`,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  ];
  for (const l of translation?.lines ?? []) {
    const s = Math.max(clip.start, l.start);
    const e = Math.min(clip.end, l.end);
    if (!(e > s) || !String(l.ko_text ?? '').trim()) continue;
    out.push(`Dialogue: 0,${ts(timeline.map(s))},${ts(timeline.map(e))},Trans,,0,0,0,,${escapeAss(l.ko_text)}`);
  }
  const lineById = new Map((commentary.lines ?? []).map((l) => [l.id, l]));
  for (const a of timeline.audio ?? []) {
    const l = lineById.get(a.id);
    const text = String(l?.onscreen_text || l?.text || '').trim();
    if (!text) continue;
    const end = a.out_start + Math.max(a.dur, 1.5);
    out.push(`Dialogue: 1,${ts(a.out_start)},${ts(Math.min(end, timeline.total))},Comment,,0,0,0,,${escapeAss(text)}`);
  }
  return out.join('\n') + '\n';
}

/** channel.json의 글꼴 (없으면 맑은 고딕) */
export function channelFont() {
  try { return readJson(path.join(root(), 'config', 'channel.json')).font || DEFAULT_FONT; } catch { return DEFAULT_FONT; }
}

// CLI: node tools/subtitles.mjs <projectId> → 타임라인과 ASS 미리보기
cliMain(import.meta.url, ({ pos }) => {
  const id = pos[0];
  if (!id) throw new Error('사용법: subtitles.mjs <projectId>');
  const dir = projectDir(id);
  const commentary = readJson(path.join(dir, '05_commentary.json'));
  const voice = readJson(path.join(dir, '06_voice', 'voice.json'));
  const translation = fs.existsSync(path.join(dir, '03_translation.json')) ? readJson(path.join(dir, '03_translation.json')) : { lines: [] };
  const t = buildTimeline(commentary.clip, voice.plan, voice.durations, commentary.lines);
  return { total: t.total, segments: t.segments, audio: t.audio, ass: buildAss(translation, commentary, t, { font: channelFont() }) };
});
