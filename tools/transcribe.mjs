import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { REPO_DIR, projectDir, readJson, readConfig, writeJsonAtomic, cliMain } from './lib/paths.mjs';
import { spawnShell, killTree, shellQuote } from './lib/proc.mjs';
import { setStage } from './status.mjs';

const fill = (s, vars) => String(s).replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m));
const MERGE_GAP = 0.3;
const TIMEOUT_MS = 2 * 60 * 60 * 1000; // CPU Whisper는 느리다

/** 단어 시간을 모아 말하는 구간으로 합친다. 단어 간격 0.3초 미만이면 하나로. 단어 없는 세그먼트는 세그먼트 전체를 쓴다 */
export function mergeSpeech(segments) {
  const items = [];
  for (const seg of segments ?? []) {
    if (seg.words?.length) for (const w of seg.words) items.push({ start: w.start, end: w.end });
    else items.push({ start: seg.start, end: seg.end });
  }
  items.sort((a, b) => a.start - b.start);
  const out = [];
  for (const it of items) {
    const last = out[out.length - 1];
    if (last && it.start - last.end < MERGE_GAP - 1e-9) last.end = Math.max(last.end, it.end);
    else out.push({ start: it.start, end: it.end });
  }
  return out;
}

function runCommand(cmd) {
  return new Promise((resolve, reject) => {
    const p = spawnShell(cmd, { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    p.stderr.on('data', (d) => { err += d; });
    const timer = setTimeout(() => { killTree(p); reject(new Error('Whisper 실행 실패: 시간 초과')); }, TIMEOUT_MS);
    p.on('error', (e) => { clearTimeout(timer); reject(new Error(`Whisper 실행 실패: ${e.message}`)); });
    p.on('exit', (code) => {
      clearTimeout(timer);
      code === 0 ? resolve() : reject(new Error(`Whisper 실행 실패 (코드 ${code}): ${err.trim().slice(-300)}`));
    });
  });
}

export async function transcribeProject(id) {
  const dir = projectDir(id);
  setStage(id, 'transcript', 'working');
  try {
    const cfg = readConfig('whisper.json', 'config/whisper.example.json을 config/whisper.json으로 복사해 주세요');
    const source = readJson(path.join(dir, '01_source.json'));
    const video = path.join(dir, source.file);
    if (!fs.existsSync(video)) throw new Error('원본 영상 파일이 없습니다');
    const wav = path.join(dir, 'source', 'audio16k.wav');
    try {
      execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', video, '-vn', '-ar', '16000', '-ac', '1', wav], { stdio: 'pipe' });
    } catch (e) {
      throw new Error(`오디오 추출 실패: ${String(e.stderr ?? e.message).trim().slice(-300)}`);
    }

    const rawOut = path.join(dir, 'source', 'whisper-raw.json');
    fs.rmSync(rawOut, { force: true });
    let raw;
    if (cfg.engine === 'mock') {
      raw = readJson(path.join(REPO_DIR, 'tests', 'fixtures', 'transcript-mock.json'));
    } else if (cfg.engine === 'command') {
      const cmd = fill(String(cfg.command ?? '').replace(/["']\{(infile|outfile)\}["']/g, '{$1}'), {
        model: cfg.model ?? 'medium', infile: shellQuote(wav), outfile: shellQuote(rawOut),
      });
      await runCommand(cmd);
      if (!fs.existsSync(rawOut)) throw new Error('Whisper 실행 실패: 출력 파일이 만들어지지 않았습니다');
      raw = readJson(rawOut);
    } else {
      throw new Error(`Whisper 실행 실패: 알 수 없는 엔진 ${cfg.engine}`);
    }

    // engine을 남겨 두면 자동 검수가 테스트(mock) 자막으로 만든 영상을 막을 수 있다
    const transcript = { engine: cfg.engine, language: raw.language, segments: raw.segments ?? [], speech: mergeSpeech(raw.segments) };
    writeJsonAtomic(path.join(dir, '02_transcript.json'), transcript);
    setStage(id, 'transcript', 'done');
    return transcript;
  } catch (e) {
    setStage(id, 'transcript', 'failed', e.message);
    throw e;
  }
}

cliMain(import.meta.url, async ({ pos }) => {
  const t = await transcribeProject(pos[0]);
  return { language: t.language, segments: t.segments.length, speech: t.speech.length };
});
