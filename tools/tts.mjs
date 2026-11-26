// 해설 줄별 음성 생성. 엔진: mock | http | command (config/tts.json)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { killTree, spawnShell, shellQuote } from './lib/proc.mjs';
import { root, projectDir, readJson, readConfig, writeJsonAtomic, cliMain } from './lib/paths.mjs';
import { probeDuration } from './audio-cut.mjs';
import { planFit } from './fit.mjs';
import { setStage } from './status.mjs';
import { validateArtifact } from './validate.mjs';

const fill = (s, vars) => String(s).replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m));
const fillDeep = (o, vars) => (typeof o === 'string' ? fill(o, vars) : Array.isArray(o) ? o.map((x) => fillDeep(x, vars)) : o && typeof o === 'object' ? Object.fromEntries(Object.entries(o).map(([k, v]) => [k, fillDeep(v, vars)])) : o);

/** 받은 오디오(wav/mp3 등)를 44.1kHz wav로 정규화 */
function toWav(inputFile, outFile, sr) {
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', inputFile, '-ar', String(sr), '-ac', '1', outFile]);
}

export { killTree };

async function withTimeout(ms, fn) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), ms);
  try { return await fn(ac.signal); }
  catch (e) { if (ac.signal.aborted) throw new Error(`TTS 시간 초과 (${ms / 1000}s)`); throw e; }
  finally { clearTimeout(timer); }
}

export async function synthesizeSpeech(text, outFile, config) {
  const sr = config.sample_rate ?? 44100;
  const timeoutMs = (config.timeout_sec ?? 120) * 1000;
  const voice = config.voices?.[config.lang ?? 'ko'] ?? '';
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tts-'));

  if (config.engine === 'mock') {
    const chars = text.replace(/\s/g, '').length;
    const dur = Math.max(1.0, chars * 0.18);
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `anullsrc=r=${sr}:cl=mono`, '-t', dur.toFixed(3), outFile]);
  } else if (config.engine === 'http') {
    const h = config.http ?? {};
    const raw = await withTimeout(timeoutMs, async (signal) => {
      const res = await fetch(h.url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(fillDeep(h.body ?? { text: '{text}' }, { text, voice })), signal });
      if (!res.ok) {
        // GPT-SoVITS 등은 실패 이유를 JSON {"message": ...}로 돌려준다 → 그대로 보여준다
        let detail = '';
        try { const t = await res.text(); try { const j = JSON.parse(t); detail = [j.message, j.Exception].filter(Boolean).join(' / ') || t; } catch { detail = t; } } catch {}
        throw new Error(`TTS 서버 오류: HTTP ${res.status}${detail ? ` — ${detail.slice(0, 300)}` : ''}`);
      }
      const mode = h.response ?? 'audio';
      if (mode === 'audio') return Buffer.from(await res.arrayBuffer());
      const json = await res.json();
      const v = String(h.json_field ?? 'audio').split('.').reduce((o, k) => o?.[k], json);
      if (!v) throw new Error(`TTS 응답에 ${h.json_field} 필드가 없습니다`);
      if (mode === 'json-base64') return Buffer.from(v, 'base64');
      if (mode === 'json-path') return fs.readFileSync(v);
      throw new Error(`알 수 없는 http.response: ${mode}`);
    });
    const rawFile = path.join(tmp, 'raw');
    fs.writeFileSync(rawFile, raw);
    toWav(rawFile, outFile, sr);
  } else if (config.engine === 'command') {
    const textfile = path.join(tmp, 'text.txt');
    const rawOut = path.join(tmp, 'out.wav');
    fs.writeFileSync(textfile, text);
    // 경로에 공백이 있어도 되도록 따옴표로 감싼다(템플릿에 이미 따옴표가 있으면 그대로)
    const q = { textfile: shellQuote(textfile), outfile: shellQuote(rawOut) };
    const cmd = fill(String(config.command?.cmd ?? '').replace(/["']\{(textfile|outfile)\}["']/g, '{$1}'), { ...q, voice });
    await new Promise((resolve, reject) => {
      const p = spawnShell(cmd, { stdio: ['ignore', 'ignore', 'pipe'] });
      let err = '';
      p.stderr.on('data', (d) => (err += d));
      const timer = setTimeout(() => { killTree(p); reject(new Error(`TTS 시간 초과 (${config.timeout_sec ?? 120}s)`)); }, timeoutMs);
      p.on('exit', (code) => { clearTimeout(timer); code === 0 ? resolve() : reject(new Error(`TTS 명령 실패 (코드 ${code}): ${err.slice(-300)}`)); });
    });
    if (!fs.existsSync(rawOut)) throw new Error('TTS 명령이 출력 파일을 만들지 않았습니다');
    toWav(rawOut, outFile, sr);
  } else {
    throw new Error(`알 수 없는 TTS 엔진: ${config.engine}`);
  }
  fs.rmSync(tmp, { recursive: true, force: true });
  return { file: outFile, duration_sec: probeDuration(outFile) };
}

const SERVER_OFF = 'Qwen3 TTS 서버가 꺼져 있습니다 — 클래식 저장소의 start-qwen3.bat을 실행해 주세요';
// Node fetch는 연결 거부를 TypeError('fetch failed')의 cause.code로 준다.
const isRefused = (e) => e?.code === 'ECONNREFUSED' || e?.cause?.code === 'ECONNREFUSED' || e?.cause?.errors?.some?.((x) => x?.code === 'ECONNREFUSED');

const TTS_HOWTO = 'Qwen3 음성을 쓰려면 config/tts.qwen3.example.json을, 테스트용 무음이면 config/tts.example.json을 config/tts.json으로 복사해 주세요';
export const readTtsConfig = () => ({ lang: 'ko', ...readConfig('tts.json', TTS_HOWTO) });

const safeStage = (id, state, note) => { try { setStage(id, 'voice', state, note); } catch {} };

const MIN_SEC = 30;
const MAX_SEC = 59;
/** 완성 영상 예상 길이 = 구간 길이 + 정지 화면(B) 시간 합 */
export function projectedSec(clip, plan) {
  const freeze = (plan?.lines ?? []).reduce((a, l) => a + (l.freeze_sec ?? 0), 0);
  return Math.round(((clip?.end ?? 0) - (clip?.start ?? 0) + freeze) * 1000) / 1000;
}
/** 30~59초 밖이면 한국어 안내 문장, 안이면 null */
export function lengthProblem(sec) {
  if (sec >= MIN_SEC && sec <= MAX_SEC) return null;
  return `예상 길이 ${Math.round(sec * 10) / 10}초: ${MIN_SEC}~${MAX_SEC}초여야 합니다 — 해설을 줄이거나 다른 구간을 고르세요`;
}

const LINE_ID_RE = /^[A-Za-z0-9_-]{1,40}$/;

/** 05_commentary.json 각 줄을 합성해 06_voice/<id>.wav, voice.json 저장 */
export async function voiceProject(id) {
  const dir = projectDir(id);
  let config;
  try { config = readTtsConfig(); } catch (e) { safeStage(id, 'failed', e.message); throw e; }
  const commentary = readJson(path.join(dir, '05_commentary.json'));
  safeStage(id, 'working');
  try {
    // 해설 자리 검사는 validate.mjs에 있다(commentator가 실행). 음성을 만들기 전에 같은 검사를 한 번 더 한다
    const tf = path.join(dir, '02_transcript.json');
    if (fs.existsSync(tf)) {
      const r = validateArtifact('commentary', commentary, { speech: readJson(tf).speech ?? [] });
      if (!r.ok) throw new Error(`해설 위치 오류: ${r.errors.join(' | ')}`);
    }
    // 줄 id는 파일 이름(06_voice/<id>.wav)으로 쓰인다: 폴더를 벗어나는 id는 합성하지 않는다
    for (const line of commentary.lines) {
      if (!LINE_ID_RE.test(String(line.id))) throw new Error(`해설 줄 id가 잘못되었습니다(영문·숫자·_·- 1~40자): ${line.id}`);
    }
    const durations = {};
    for (const line of commentary.lines) {
      const r = await synthesizeSpeech(line.text, path.join(dir, '06_voice', `${line.id}.wav`), config);
      durations[line.id] = +r.duration_sec.toFixed(3);
    }
    const plan = planFit(commentary, durations);
    const projected = projectedSec(commentary.clip, plan);
    // 대시보드에서 A/B를 바꿔 다시 계산할 수 있게 길이가 맞지 않아도 voice.json은 남긴다
    writeJsonAtomic(path.join(dir, '06_voice', 'voice.json'), { engine: config.engine, durations, plan, projected_sec: projected });
    const problem = lengthProblem(projected);
    if (problem) throw new Error(problem);
    safeStage(id, 'done');
    return { durations, plan, projected_sec: projected };
  } catch (e) {
    const msg = config.engine === 'http' && isRefused(e) ? SERVER_OFF : String(e?.message ?? e);
    safeStage(id, 'failed', msg);
    throw msg === e?.message ? e : new Error(msg);
  }
}

/** 재합성 없이 voice.json의 길이와 현재 05_commentary.json으로 계획만 다시 계산 */
export function replanProject(id) {
  const dir = projectDir(id);
  const vf = path.join(dir, '06_voice', 'voice.json');
  const voice = readJson(vf);
  const commentary = readJson(path.join(dir, '05_commentary.json'));
  for (const l of commentary.lines) {
    if (!(voice.durations?.[l.id] >= 0)) throw new Error(`음성 길이가 없는 해설 줄: ${l.id}`);
  }
  const plan = planFit(commentary, voice.durations);
  const projected = projectedSec(commentary.clip, plan);
  writeJsonAtomic(vf, { ...voice, plan, projected_sec: projected });
  const problem = lengthProblem(projected);
  if (problem) { safeStage(id, 'failed', problem); throw new Error(problem); }
  return plan;
}

cliMain(import.meta.url, async ({ pos, opts }) => {
  if (opts.test) {
    // 연결 시험: node tools/tts.mjs --test "읽을 문장" → out/tts-test.wav
    const config = readTtsConfig();
    const r = await synthesizeSpeech(String(opts.test), path.join(root(), 'out', 'tts-test.wav'), config);
    return { engine: config.engine, file: r.file, duration_sec: +r.duration_sec.toFixed(2) };
  }
  if (!pos[0]) throw new Error('사용법: tts.mjs <projectId> [--replan] | --test "읽을 문장"');
  if (opts.replan) return { plan: replanProject(pos[0]) };
  return voiceProject(pos[0]);
});
