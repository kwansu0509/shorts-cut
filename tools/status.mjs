import fs from 'node:fs';
import path from 'node:path';
import { projectDir, readJson, writeJsonAtomic, cliMain } from './lib/paths.mjs';

export const STAGES = ['source', 'transcript', 'translation', 'candidates', 'commentary', 'voice', 'render', 'review', 'metadata', 'upload'];
export const PROJECT_STATES = ['running', 'waiting_choice', 'awaiting_approval', 'uploading', 'uploaded', 'upload_failed', 'failed'];
/** 명령줄(status.mjs project)로는 바꿀 수 없는 상태 */
export const CLI_FORBIDDEN_STATES = ['uploading', 'uploaded'];
export const STAGE_STATES = ['waiting', 'working', 'done', 'rejected', 'failed'];

const file = (id) => path.join(projectDir(id), 'status.json');
const now = () => new Date().toISOString();

export function initStatus(projectId, { url = '', creatorId = '' } = {}) {
  const stages = {};
  for (const s of STAGES) stages[s] = { state: 'waiting', started_at: null, ended_at: null, rework_count: 0, note: '' };
  const status = { project_id: projectId, url, creator_id: creatorId, project_state: 'running', created_at: now(), stages, log: [] };
  writeJsonAtomic(file(projectId), status);
  return status;
}

export function readStatus(projectId) {
  const f = file(projectId);
  if (!fs.existsSync(f)) throw new Error(`status.json 없음: ${projectId}`);
  return readJson(f);
}

export function setStage(projectId, stage, state, note = '') {
  if (!STAGES.includes(stage)) throw new Error(`알 수 없는 단계: ${stage}`);
  if (!STAGE_STATES.includes(state)) throw new Error(`알 수 없는 상태: ${state}`);
  const s = readStatus(projectId);
  const st = s.stages[stage];
  st.state = state;
  st.note = note;
  if (state === 'working') { st.started_at = now(); st.ended_at = null; }
  else st.ended_at = now();
  if (state === 'rejected') st.rework_count += 1;
  s.log.push({ at: now(), stage, state, note });
  writeJsonAtomic(file(projectId), s);
  return s;
}

export function setProjectState(projectId, state, note = '') {
  if (!PROJECT_STATES.includes(state)) throw new Error(`알 수 없는 프로젝트 상태: ${state}`);
  const s = readStatus(projectId);
  s.project_state = state;
  s.log.push({ at: now(), stage: 'project', state, note });
  writeJsonAtomic(file(projectId), s);
  return s;
}

/** 첫 번째 done이 아닌 단계. 모두 끝났으면 null */
export function nextStage(projectId) {
  const s = readStatus(projectId);
  return STAGES.find((k) => s.stages[k].state !== 'done') ?? null;
}

/** 새 프로젝트 ID: YYYYMMDD-HHmm-<영상ID> (현지 시각) */
export function makeProjectId(videoId, date = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}${p(date.getMonth() + 1)}${p(date.getDate())}-${p(date.getHours())}${p(date.getMinutes())}-${videoId}`;
}

cliMain(import.meta.url, async ({ pos, opts }) => {
  const [cmd, id, a, b] = pos;
  if (cmd === 'newid') {
    // source.mjs가 status.mjs를 가져오므로 순환을 피하려고 여기서만 불러온다
    const { parseVideoId } = await import('./source.mjs');
    const videoId = parseVideoId(id);
    return { id: makeProjectId(videoId), video_id: videoId };
  }
  if (cmd === 'init') return { status: initStatus(id, { url: opts.url ?? '', creatorId: opts.creator ?? '' }) };
  if (cmd === 'set') return { status: setStage(id, a, b, opts.note ?? '') };
  if (cmd === 'project') {
    // 업로드 상태는 대시보드가 [승인] 때만 바꾼다 (명령줄로는 못 바꿈). 모듈 함수 setProjectState는 대시보드가 그대로 쓴다
    if (CLI_FORBIDDEN_STATES.includes(a)) throw new Error('업로드 상태는 대시보드만 바꿀 수 있습니다');
    return { status: setProjectState(id, a, opts.note ?? '') };
  }
  if (cmd === 'get') return { status: readStatus(id) };
  if (cmd === 'next') return { next: nextStage(id) };
  throw new Error('사용법: status.mjs init|set|project|get|next <id> ... | newid <유튜브링크>');
});
