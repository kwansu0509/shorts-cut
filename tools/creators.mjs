import fs from 'node:fs';
import path from 'node:path';
import { root, readJson, writeJsonAtomic, cliMain } from './lib/paths.mjs';

const creatorsDir = () => path.join(root(), 'creators');

function creatorDir(channelId) {
  if (typeof channelId !== 'string' || !/^[\w\-]+$/.test(channelId)) throw new Error(`잘못된 채널 ID: ${channelId}`);
  return path.join(creatorsDir(), channelId);
}
const creatorFile = (id) => path.join(creatorDir(id), 'creator.json');

export function saveCreator(data) {
  // 예전 creator.json의 evidence 필드는 무시한다 (2026-11-26 사용자 결정으로 기능 제거)
  const creator = {
    channel_id: data.channel_id,
    channel_name: data.channel_name ?? '',
    channel_url: data.channel_url ?? '',
    permitted_at: data.permitted_at ?? '',
    scope: data.scope === 'listed' ? 'listed' : 'all',
    video_ids: Array.isArray(data.video_ids) ? data.video_ids : [],
    download_edit_permitted: data.download_edit_permitted === true,
    credit_text: data.credit_text ?? '',
  };
  writeJsonAtomic(creatorFile(creator.channel_id), creator);
  return creator;
}

/** 예전 파일에 남은 evidence 필드는 읽을 때 버린다 */
function loadCreator(f) {
  const { evidence: _old, ...creator } = readJson(f);
  return creator;
}

export function getCreator(channelId) {
  const f = creatorFile(channelId);
  return fs.existsSync(f) ? loadCreator(f) : null;
}

export function listCreators() {
  const dir = creatorsDir();
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir)
    .filter((n) => fs.existsSync(path.join(dir, n, 'creator.json')))
    .map((n) => loadCreator(path.join(dir, n, 'creator.json')));
}

export function checkPermission(creator, { channel_id, video_id } = {}) {
  if (!creator) return { ok: false, reasons: ['등록되지 않은 원작자'] };
  const reasons = [];
  if (creator.channel_id !== channel_id) reasons.push('영상 채널이 원작자 채널과 다름');
  if (creator.download_edit_permitted !== true) reasons.push('다운로드·편집 허락 체크 없음');
  if (creator.scope === 'listed' && !(creator.video_ids ?? []).includes(video_id)) reasons.push('허락 범위 밖 영상');
  return { ok: reasons.length === 0, reasons };
}

cliMain(import.meta.url, ({ pos, opts }) => {
  const [cmd, ...rest] = pos;
  if (cmd === 'list') return { creators: listCreators() };
  if (cmd === 'get') return { creator: getCreator(rest[0]) };
  if (cmd === 'save') return { creator: saveCreator(JSON.parse(fs.readFileSync(rest[0], 'utf8'))) };
  if (cmd === 'check') return checkPermission(getCreator(rest[0]), { channel_id: rest[0], video_id: opts.video });
  throw new Error('사용법: creators.mjs list | get <채널ID> | save <json파일> | check <채널ID> --video <영상ID>');
});
