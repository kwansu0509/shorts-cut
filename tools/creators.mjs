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
  const prev = getCreator(data.channel_id);
  const creator = {
    channel_id: data.channel_id,
    channel_name: data.channel_name ?? '',
    channel_url: data.channel_url ?? '',
    permitted_at: data.permitted_at ?? '',
    scope: data.scope === 'listed' ? 'listed' : 'all',
    video_ids: Array.isArray(data.video_ids) ? data.video_ids : [],
    download_edit_permitted: data.download_edit_permitted === true,
    evidence: Array.isArray(data.evidence) ? data.evidence : (prev?.evidence ?? []),
    credit_text: data.credit_text ?? '',
  };
  writeJsonAtomic(creatorFile(creator.channel_id), creator);
  return creator;
}

export function getCreator(channelId) {
  const f = creatorFile(channelId);
  return fs.existsSync(f) ? readJson(f) : null;
}

export function listCreators() {
  const dir = creatorsDir();
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir)
    .filter((n) => fs.existsSync(path.join(dir, n, 'creator.json')))
    .map((n) => readJson(path.join(dir, n, 'creator.json')));
}

export function addEvidence(channelId, fileName, buffer) {
  const creator = getCreator(channelId);
  if (!creator) throw new Error(`등록되지 않은 원작자: ${channelId}`);
  let name = String(fileName ?? '').replace(/[^\w.\-가-힣]/g, '_');
  if (/^\.*$/.test(name)) name = `증거_${Date.now()}`;
  const evDir = path.join(creatorDir(channelId), 'evidence');
  fs.mkdirSync(evDir, { recursive: true });
  // 같은 이름의 다른 파일은 덮어쓰지 않는다: 이름-2, 이름-3 … (같은 내용이면 그 파일을 그대로 쓴다)
  const ext = path.extname(name);
  const stem = ext ? name.slice(0, -ext.length) : name;
  const data = Buffer.from(buffer);
  for (let n = 1; ; n++) {
    const cand = n === 1 ? name : `${stem}-${n}${ext}`;
    const abs = path.join(evDir, cand);
    if (fs.existsSync(abs)) {
      if (fs.statSync(abs).isFile() && fs.readFileSync(abs).equals(data)) { name = cand; break; }
      continue;
    }
    fs.writeFileSync(abs, data, { flag: 'wx' });
    name = cand;
    break;
  }
  const rel = `evidence/${name}`;
  if (!creator.evidence.includes(rel)) {
    creator.evidence.push(rel);
    writeJsonAtomic(creatorFile(channelId), creator);
  }
  return rel;
}

export function checkPermission(creator, { channel_id, video_id } = {}) {
  if (!creator) return { ok: false, reasons: ['등록되지 않은 원작자'] };
  const reasons = [];
  if (creator.channel_id !== channel_id) reasons.push('영상 채널이 원작자 채널과 다름');
  if (!creator.evidence?.length) reasons.push('허락 증거 파일 없음');
  if (creator.download_edit_permitted !== true) reasons.push('다운로드·편집 허락 체크 없음');
  if (creator.scope === 'listed' && !(creator.video_ids ?? []).includes(video_id)) reasons.push('허락 범위 밖 영상');
  return { ok: reasons.length === 0, reasons };
}

cliMain(import.meta.url, ({ pos, opts }) => {
  const [cmd, ...rest] = pos;
  if (cmd === 'list') return { creators: listCreators() };
  if (cmd === 'get') return { creator: getCreator(rest[0]) };
  if (cmd === 'save') return { creator: saveCreator(JSON.parse(fs.readFileSync(rest[0], 'utf8'))) };
  if (cmd === 'add-evidence') return { path: addEvidence(rest[0], path.basename(rest[1]), fs.readFileSync(rest[1])) };
  if (cmd === 'check') return checkPermission(getCreator(rest[0]), { channel_id: rest[0], video_id: opts.video });
  throw new Error('사용법: creators.mjs list | get <채널ID> | save <json파일> | add-evidence <채널ID> <파일> | check <채널ID> --video <영상ID>');
});
