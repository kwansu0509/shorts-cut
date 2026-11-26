// 최종 쇼츠 렌더 (ffmpeg만 사용): 흐린 배경 + 가운데 원본, 번역 자막, 해설 문구, 덕킹, 정지 화면
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { projectDir, readJson, cliMain } from './lib/paths.mjs';
import { spawnProgram } from './lib/proc.mjs';
import { probeDuration } from './audio-cut.mjs';
import { setStage } from './status.mjs';
import { buildTimeline, buildAss, channelFont } from './subtitles.mjs';

const MIN_SEC = 30;
const MAX_SEC = 59;
const f3 = (n) => (Math.round(n * 1000) / 1000).toFixed(3);

function hasAudio(file, cwd) {
  try {
    return execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'a', '-show_entries', 'stream=index', '-of', 'csv=p=0', file], { cwd }).toString().trim() !== '';
  } catch { return false; }
}

/** ffmpeg 필터 그래프와 입력 목록 (경로는 프로젝트 폴더 기준 상대 경로) */
export function buildFilterGraph({ timeline, sourceFile, voiceFiles, withAudio, assFile = '07_render/subs.ass' }) {
  const inputs = ['-i', sourceFile];
  let next = 1;
  let audioIn = '0:a';
  if (!withAudio) {
    // 원본에 소리가 없으면 무음으로 대신
    inputs.push('-f', 'lavfi', '-t', f3(timeline.total + 1), '-i', 'anullsrc=r=44100:cl=stereo');
    audioIn = `${next++}:a`;
  }
  const f = [];
  const plays = timeline.segments.filter((s) => s.kind === 'play');
  // 정지 구간은 바로 앞 재생 구간 끝 프레임을 늘린다(tpad clone). 클립 맨 앞이면 다음 구간 첫 프레임을 늘린다.
  const pre = new Map();
  const post = new Map();
  timeline.segments.forEach((s, i) => {
    if (s.kind !== 'freeze') return;
    const prev = timeline.segments.slice(0, i).reverse().find((x) => x.kind === 'play');
    const nxt = timeline.segments.slice(i + 1).find((x) => x.kind === 'play');
    if (prev) post.set(prev, (post.get(prev) ?? 0) + s.sec);
    else if (nxt) pre.set(nxt, (pre.get(nxt) ?? 0) + s.sec);
  });
  const parts = [];
  plays.forEach((s, i) => {
    const a = pre.get(s) ?? 0;
    const b = post.get(s) ?? 0;
    const tp = [];
    if (a) tp.push(`start_mode=clone:start_duration=${f3(a)}`);
    if (b) tp.push(`stop_mode=clone:stop_duration=${f3(b)}`);
    f.push(`[0:v]trim=start=${f3(s.src_start)}:end=${f3(s.src_end)},setpts=PTS-STARTPTS,fps=30,format=yuv420p,setsar=1${tp.length ? `,tpad=${tp.join(':')}` : ''}[v${i}]`);
    // 정지 동안 원본 소리는 무음
    const ap = [];
    if (a) ap.push(`adelay=${Math.round(a * 1000)}:all=1`);
    if (b) ap.push(`apad=pad_dur=${f3(b)}`);
    f.push(`[${audioIn}]atrim=start=${f3(s.src_start)}:end=${f3(s.src_end)},asetpts=PTS-STARTPTS,aformat=sample_rates=44100:channel_layouts=stereo${ap.length ? ',' + ap.join(',') : ''}[a${i}]`);
    parts.push(`[v${i}][a${i}]`);
  });
  f.push(`${parts.join('')}concat=n=${plays.length}:v=1:a=1[cv][ca]`);
  f.push('[cv]split[bgsrc][fgsrc]');
  f.push('[bgsrc]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,boxblur=20[bg]');
  f.push('[fgsrc]scale=1080:-2[fg]');
  f.push(`[bg][fg]overlay=(W-w)/2:(H-h)/2,setsar=1,ass=${assFile},fps=30,format=yuv420p[vout]`);

  // 해설 음성이 나오는 동안 원본 소리 0.25
  const talk = timeline.audio.filter((a) => a.dur > 0 && voiceFiles[a.id]);
  const enable = talk.map((a) => `between(t,${f3(a.out_start)},${f3(a.out_start + a.dur)})`).join('+');
  f.push(`[ca]${enable ? `volume=0.25:enable='${enable}'` : 'anull'}[orig]`);
  const mix = ['[orig]'];
  for (const a of talk) {
    inputs.push('-i', voiceFiles[a.id]);
    const idx = next++;
    f.push(`[${idx}:a]aformat=sample_rates=44100:channel_layouts=stereo,adelay=${Math.round(a.out_start * 1000)}:all=1[c_${idx}]`);
    mix.push(`[c_${idx}]`);
  }
  if (mix.length > 1) f.push(`${mix.join('')}amix=inputs=${mix.length}:duration=first:normalize=0[aout]`);
  else f.push('[orig]anull[aout]');
  return { inputs, graph: f.join(';') };
}

function runFfmpeg(args, cwd) {
  return new Promise((resolve, reject) => {
    const p = spawnProgram('ffmpeg', args, { cwd, stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    p.stderr.on('data', (d) => { err = (err + d).slice(-4000); });
    p.on('error', (e) => reject(new Error(`ffmpeg를 실행할 수 없습니다: ${e.message}`)));
    p.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg 렌더 실패 (코드 ${code}): ${err.slice(-600)}`))));
  });
}

const safeStage = (id, state, note) => { try { setStage(id, 'render', state, note); } catch {} };

/**
 * 07_render/final.mp4 + preview.jpg 를 만든다.
 * opts.preset (또는 환경변수 SHORTS_RENDER_PRESET) — x264 프리셋. 기본 'medium', 테스트는 'ultrafast'.
 */
export async function renderProject(id, opts = {}) {
  const dir = projectDir(id);
  const voice = readJson(path.join(dir, '06_voice', 'voice.json'));
  if (voice.plan?.needs_rewrite?.length) {
    const msg = '다시 쓰기가 필요한 해설이 남아 있음';
    safeStage(id, 'failed', msg);
    throw new Error(`${msg}: ${voice.plan.needs_rewrite.join(', ')}`);
  }
  safeStage(id, 'working');
  try {
    const source = readJson(path.join(dir, '01_source.json'));
    const commentary = readJson(path.join(dir, '05_commentary.json'));
    const tf = path.join(dir, '03_translation.json');
    const translation = fs.existsSync(tf) ? readJson(tf) : { lines: [] };
    const timeline = buildTimeline(commentary.clip, voice.plan, voice.durations, commentary.lines);

    const outDir = path.join(dir, '07_render');
    fs.mkdirSync(outDir, { recursive: true });
    // ass 필터가 윈도우 드라이브 문자(C:)의 콜론을 못 읽으므로 상대 경로만 쓴다 (cwd = 프로젝트 폴더)
    fs.writeFileSync(path.join(outDir, 'subs.ass'), buildAss(translation, commentary, timeline, { font: opts.font || channelFont() }));

    const sourceFile = String(source.file).replace(/\\/g, '/');
    if (!fs.existsSync(path.join(dir, sourceFile))) throw new Error(`원본 영상이 없습니다: ${sourceFile}`);
    const voiceFiles = {};
    for (const a of timeline.audio) {
      if (!/^[A-Za-z0-9_-]{1,40}$/.test(String(a.id))) throw new Error(`해설 줄 id가 잘못되었습니다(영문·숫자·_·- 1~40자): ${a.id}`);
      const rel = `06_voice/${a.id}.wav`;
      if (!fs.existsSync(path.join(dir, rel))) throw new Error(`해설 음성 파일이 없습니다: ${rel}`);
      voiceFiles[a.id] = rel;
    }
    const { inputs, graph } = buildFilterGraph({ timeline, sourceFile, voiceFiles, withAudio: hasAudio(sourceFile, dir) });
    const preset = opts.preset || process.env.SHORTS_RENDER_PRESET || 'medium';
    await runFfmpeg(['-v', 'error', '-y', ...inputs, '-filter_complex', graph,
      '-map', '[vout]', '-map', '[aout]', '-t', f3(timeline.total),
      '-c:v', 'libx264', '-preset', preset, '-crf', '20', '-r', '30', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-b:a', '192k', '-ar', '44100', '-movflags', '+faststart',
      '07_render/final.mp4'], dir);
    const file = path.join(outDir, 'final.mp4');
    await runFfmpeg(['-v', 'error', '-y', '-ss', '1', '-i', '07_render/final.mp4', '-frames:v', '1', '-q:v', '3', '07_render/preview.jpg'], dir);
    const duration = Math.round(probeDuration(file) * 1000) / 1000;

    if (duration < MIN_SEC || duration > MAX_SEC) {
      const msg = `길이 ${duration.toFixed(1)}초: ${MIN_SEC}~${MAX_SEC}초여야 합니다`;
      safeStage(id, 'failed', msg);
      const e = new Error(msg);
      e.stageSet = true;
      throw e;
    }
    safeStage(id, 'done', `길이 ${duration.toFixed(1)}초`);
    return { file, duration };
  } catch (e) {
    if (!e.stageSet) safeStage(id, 'failed', String(e?.message ?? e));
    throw e;
  }
}

const PRESETS = ['ultrafast', 'superfast', 'veryfast', 'faster', 'fast', 'medium', 'slow', 'slower', 'veryslow'];

cliMain(import.meta.url, async ({ pos, opts }) => {
  if (opts.preset !== undefined && !PRESETS.includes(opts.preset)) throw new Error(`--preset은 ${PRESETS.join(', ')} 중 하나여야 합니다`);
  if (!pos[0]) throw new Error('사용법: render.mjs <projectId> [--preset ultrafast]');
  return renderProject(pos[0], { preset: typeof opts.preset === 'string' ? opts.preset : undefined });
});
