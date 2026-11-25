import fs from 'node:fs';
import path from 'node:path';
import Ajv from 'ajv';
import { REPO_DIR, readJson, cliMain } from './lib/paths.mjs';

export const ARTIFACTS = ['translation', 'candidates', 'commentary', 'review', 'metadata'];

const ajv = new Ajv({ allErrors: true });
const compiled = {};
function schemaFor(name) {
  if (!ARTIFACTS.includes(name)) throw new Error(`알 수 없는 산출물: ${name}`);
  compiled[name] ??= ajv.compile(readJson(path.join(REPO_DIR, 'schemas', `${name}.json`)));
  return compiled[name];
}

export function validateArtifact(name, data) {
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
  }
  return { ok: errors.length === 0, errors };
}

// CLI: node tools/validate.mjs <name> <file>
cliMain(import.meta.url, ({ pos }) => {
  const [name, file] = pos;
  if (!name || !file) throw new Error('사용법: validate.mjs <산출물> <파일>');
  if (!fs.existsSync(file)) throw new Error(`파일 없음: ${file}`);
  const r = validateArtifact(name, readJson(file));
  if (!r.ok) throw new Error(`${path.basename(file)} 검증 실패: ${r.errors.join(' | ')}`);
  return { artifact: name, file: path.basename(file) };
});
