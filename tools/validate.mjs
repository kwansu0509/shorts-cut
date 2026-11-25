import fs from 'node:fs';
import path from 'node:path';
import Ajv from 'ajv';
import { REPO_DIR, readJson, cliMain } from './lib/paths.mjs';
import { findGaps } from './gaps.mjs';

export const ARTIFACTS = ['translation', 'candidates', 'commentary', 'review', 'metadata'];

const ajv = new Ajv({ allErrors: true });
const compiled = {};
function schemaFor(name) {
  if (!ARTIFACTS.includes(name)) throw new Error(`알 수 없는 산출물: ${name}`);
  compiled[name] ??= ajv.compile(readJson(path.join(REPO_DIR, 'schemas', `${name}.json`)));
  return compiled[name];
}

const TOL = 0.05; // 말과 겹쳐도 되는 오차(초)
const EPS = 0.001; // 소수 계산 오차
const n3 = (x) => Math.round(x * 1000) / 1000;

/**
 * 해설 자리 검사 (결정적, 사람이 아닌 계산으로): 02_transcript.json의 speech(원본 기준 초)와 clip으로
 * - 틈은 구간 안: 0 ≤ gap.start ≤ gap.end ≤ 구간 길이
 * - gap.start ≤ at ≤ gap.end
 * - 틈은 말 없는 틈(findGaps, minGap 0) 하나 안에 (0.05초 오차 허용)
 * - 길이 0초 틈은 required:true이고 말 경계(또는 틈 안)일 때만 — 정지 화면(B)으로 들어간다
 */
export function placementErrors(data, speech) {
  const errors = [];
  const clip = data.clip;
  const L = n3(clip.end - clip.start);
  const gaps = findGaps(speech, clip, { minGap: 0 });
  const bounds = speech.flatMap((sp) => [sp.start - clip.start, sp.end - clip.start]);
  for (const l of data.lines) {
    const { start: s, end: e } = l.gap;
    const where = `틈(${n3(s)}~${n3(e)}초)`;
    if (s < -EPS || e < s - EPS || e > L + EPS) { errors.push(`해설 ${l.id}: ${where}이 구간(0~${L}초) 밖입니다`); continue; }
    if (l.at < s - EPS || l.at > e + EPS) errors.push(`해설 ${l.id}: 시작 시각 at ${n3(l.at)}초가 ${where} 밖입니다 — at은 gap.start~gap.end 사이여야 합니다`);
    const inGap = gaps.some((g) => g.start - TOL <= s && e <= g.end + TOL);
    if (e - s <= EPS) {
      if (!l.required) { errors.push(`해설 ${l.id}: 길이 0초 틈은 required: true일 때만 쓸 수 있습니다(정지 화면 B로 들어감)`); continue; }
      if (!inGap && !bounds.some((b) => Math.abs(b - s) <= TOL)) errors.push(`해설 ${l.id}: ${where}이 말하는 구간과 겹칩니다 — 길이 0초 틈은 말이 끝나거나 시작하는 경계에만 둘 수 있습니다`);
      continue;
    }
    if (!inGap) errors.push(`해설 ${l.id}: ${where}이 말하는 구간과 겹칩니다 — gaps.mjs가 준 틈 안에 넣어 주세요`);
  }
  return errors;
}

/** ctx.speech(02_transcript.json의 speech)를 주면 해설 자리까지 검사한다 */
export function validateArtifact(name, data, ctx = {}) {
  const v = schemaFor(name);
  const errors = [];
  if (!v(data)) for (const e of v.errors) errors.push(`${e.instancePath || '/'} ${e.message}`);
  if (errors.length) return { ok: false, errors };

  if (name === 'candidates') {
    const seen = new Set();
    for (const c of data.candidates) {
      const len = c.end - c.start;
      if (len < 30 || len > 59) errors.push(`후보 ${c.index}: 길이 ${Math.round(len * 1000) / 1000}초 — 30~59초여야 합니다`);
      if (seen.has(c.index)) errors.push(`후보 번호 ${c.index}가 중복되었습니다`);
      seen.add(c.index);
    }
  }
  if (name === 'commentary') {
    if (data.lines.length === 0) errors.push('해설이 하나도 없음');
    const ids = new Set();
    for (const l of data.lines) {
      if (ids.has(l.id)) errors.push(`해설 id ${l.id}가 중복되었습니다`);
      ids.add(l.id);
      if (l.gap.end < l.gap.start) errors.push(`해설 ${l.id}: 틈 끝이 시작보다 앞섭니다`);
    }
    if (Array.isArray(ctx.speech) && !errors.length) errors.push(...placementErrors(data, ctx.speech));
  }
  return { ok: errors.length === 0, errors };
}

// CLI: node tools/validate.mjs <name> <file> [--transcript <02_transcript.json>]
// commentary는 같은 폴더의 02_transcript.json이 있으면 해설 자리(말과 겹침 등)까지 검사한다
cliMain(import.meta.url, ({ pos, opts }) => {
  const [name, file] = pos;
  if (!name || !file) throw new Error('사용법: validate.mjs <산출물> <파일> [--transcript <02_transcript.json>]');
  if (!fs.existsSync(file)) throw new Error(`파일 없음: ${file}`);
  const ctx = {};
  if (name === 'commentary') {
    const tf = typeof opts.transcript === 'string' ? opts.transcript : path.join(path.dirname(file), '02_transcript.json');
    if (fs.existsSync(tf)) ctx.speech = readJson(tf).speech ?? [];
  }
  const r = validateArtifact(name, readJson(file), ctx);
  if (!r.ok) throw new Error(`${path.basename(file)} 검증 실패: ${r.errors.join(' | ')}`);
  return { artifact: name, file: path.basename(file) };
});
