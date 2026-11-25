// 자동 검수: 허락·해설·렌더 차단, 해설 비중·반복·정지 화면 경고
import fs from 'node:fs';
import path from 'node:path';
import { root, projectDir, readJson, writeJsonAtomic, cliMain } from './lib/paths.mjs';
import { getCreator, checkPermission } from './creators.mjs';
import { commentaryRatio } from './fit.mjs';
import { readStatus } from './status.mjs';
import { readHistory } from './history.mjs';
import { probeDuration } from './audio-cut.mjs';

const grams = (s) => {
  const t = String(s ?? '').replace(/\s+/g, '');
  const set = new Set();
  for (let i = 0; i + 3 <= t.length; i++) set.add(t.slice(i, i + 3));
  return set;
};

export function similarity(a, b) {
  const A = grams(a), B = grams(b);
  if (!A.size && !B.size) return String(a ?? '').replace(/\s+/g, '') === String(b ?? '').replace(/\s+/g, '') ? 1 : 0;
  let inter = 0;
  for (const g of A) if (B.has(g)) inter++;
  return inter / (A.size + B.size - inter);
}

const checksFile = (id) => path.join(projectDir(id), '08_checks.json');
const rj = (id, f) => {
  const p = path.join(projectDir(id), f);
  return fs.existsSync(p) ? readJson(p) : null;
};

export function autoChecks(id) {
  const blocks = [];
  const warnings = [];
  const source = rj(id, '01_source.json');
  const commentary = rj(id, '05_commentary.json');
  const voice = rj(id, '06_voice/voice.json');

  // 허락: creators/에서 다시 읽고, 실제 존재하는 증거 파일만 인정
  let creator = source ? getCreator(source.channel_id) : null;
  if (creator) {
    const dir = path.join(root(), 'creators', creator.channel_id);
    creator = { ...creator, evidence: (creator.evidence ?? []).filter((e) => {
      const abs = path.resolve(dir, e);
      return abs.startsWith(dir + path.sep) && fs.existsSync(abs);
    }) };
  }
  const perm = checkPermission(creator, { channel_id: source?.channel_id, video_id: source?.video_id });
  if (!perm.ok) blocks.push(...perm.reasons);

  const lines = commentary?.lines ?? [];
  if (lines.length === 0) blocks.push('해설 필수');

  // 테스트용 가짜 자막·무음 음성으로 만든 영상은 올리지 않는다 (테스트는 SHORTS_ALLOW_MOCK=1)
  const transcript = rj(id, '02_transcript.json');
  if ((transcript?.engine === 'mock' || voice?.engine === 'mock') && process.env.SHORTS_ALLOW_MOCK !== '1') {
    blocks.push('테스트(mock) 음성/자막으로 만든 영상');
  }

  const finalFile = path.join(projectDir(id), '07_render', 'final.mp4');
  let finalSec = 0;
  if (!fs.existsSync(finalFile)) blocks.push('렌더 없음');
  else { try { finalSec = probeDuration(finalFile); } catch { blocks.push('렌더 없음'); } }

  let ratio = 0;
  if (voice?.plan && finalSec > 0) ratio = commentaryRatio(voice.plan, voice.durations ?? {}, finalSec);
  if (lines.length > 0 && finalSec > 0 && ratio < 0.30) {
    warnings.push(`해설 비중 낮음 (${Math.round(ratio * 100)}%) — 재사용 콘텐츠 위험`);
  }

  const text = lines.map((l) => l.text).join(' ');
  let maxSim = 0;
  if (text) {
    const past = readHistory().videos.filter((v) => v.project_id !== id).slice(-20);
    for (const v of past) maxSim = Math.max(maxSim, similarity(text, v.commentary_text));
  }
  maxSim = Math.round(maxSim * 1000) / 1000;
  if (maxSim > 0.5) warnings.push('과거 해설과 비슷함');

  const freezes = (voice?.plan?.lines ?? []).filter((l) => l.mode === 'B').length;
  if (freezes >= 3) warnings.push('정지 화면 많음');

  const result = { blocks, warnings, ratio, max_similarity: maxSim };
  writeJsonAtomic(checksFile(id), result);
  return result;
}

const APPROVE_STAGES = ['render', 'review', 'metadata'];

export function canApprove(id) {
  const reasons = [];
  const status = readStatus(id);
  const state = status.project_state;
  if (!['awaiting_approval', 'upload_failed'].includes(state)) reasons.push(`승인할 수 없는 상태: ${state}`);
  // 예전 08_review.json·final.mp4가 남아 있어도, 이번 작업의 렌더·검수·제목 단계가 끝나야 승인 가능
  const unfinished = APPROVE_STAGES.filter((s) => status.stages?.[s]?.state !== 'done');
  if (unfinished.length) reasons.push(`영상·검수·제목 단계가 끝나지 않음 (${unfinished.join(', ')})`);
  const review = rj(id, '08_review.json');
  if (review?.verdict !== 'pass') reasons.push('검수 통과 안 됨');
  const checks = rj(id, '08_checks.json');
  if (!checks) reasons.push('자동 검수 안 됨');
  else reasons.push(...(checks.blocks ?? []));
  return { ok: reasons.length === 0, reasons };
}

cliMain(import.meta.url, ({ pos }) => {
  const [cmd, id] = pos;
  if (cmd === 'check') return autoChecks(id);
  if (cmd === 'can-approve') return canApprove(id);
  throw new Error('사용법: checks.mjs check <id> | can-approve <id>');
});
