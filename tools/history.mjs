// 업로드 이력: 해설 텍스트를 기록해 과거 해설과 비슷한지 비교한다
import fs from 'node:fs';
import path from 'node:path';
import { root, projectDir, readJson, writeJsonAtomic, cliMain } from './lib/paths.mjs';

const file = () => path.join(root(), 'channel', 'history.json');

export function readHistory() {
  return fs.existsSync(file()) ? readJson(file()) : { videos: [] };
}

export function addVideo(projectId) {
  const dir = projectDir(projectId);
  const f = path.join(dir, '05_commentary.json');
  if (!fs.existsSync(f)) throw new Error('05_commentary.json 없음');
  const commentary = readJson(f);
  const src = fs.existsSync(path.join(dir, '01_source.json')) ? readJson(path.join(dir, '01_source.json')) : {};
  const entry = {
    project_id: projectId,
    commentary_text: (commentary.lines ?? []).map((l) => l.text).join(' '),
    url: null,
    uploaded_at: null,
    source_url: src.url ?? '',
  };
  const h = readHistory();
  const i = h.videos.findIndex((v) => v.project_id === projectId);
  if (i >= 0) h.videos[i] = { ...h.videos[i], ...entry, url: h.videos[i].url, uploaded_at: h.videos[i].uploaded_at };
  else h.videos.push(entry);
  writeJsonAtomic(file(), h);
  return entry;
}

export function markUploaded(projectId, url) {
  const h = readHistory();
  const v = h.videos.find((x) => x.project_id === projectId);
  if (!v) throw new Error(`이력에 없는 프로젝트: ${projectId}`);
  v.url = url;
  v.uploaded_at = new Date().toISOString();
  writeJsonAtomic(file(), h);
  return v;
}

cliMain(import.meta.url, ({ pos }) => {
  const [cmd, id, url] = pos;
  if (cmd === 'add') return { video: addVideo(id) };
  if (cmd === 'uploaded') return { video: markUploaded(id, url ?? '') };
  if (cmd === 'list') return { videos: readHistory().videos.slice(-20) };
  throw new Error('사용법: history.mjs add <id> | uploaded <id> <url> | list');
});
