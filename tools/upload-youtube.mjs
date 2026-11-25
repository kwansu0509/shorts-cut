// 승인된 프로젝트를 이 채널의 YouTube 계정으로 업로드한다 (클래식 채널과 인증·포트 분리)
import fs from 'node:fs';
import path from 'node:path';
import { root, projectDir, readJson, writeJsonAtomic, cliMain } from './lib/paths.mjs';
import { buildDescription } from './metadata.mjs';
import { getCreator } from './creators.mjs';

const PRIVATE_NOTE = '미검증 API 프로젝트는 비공개로 고정됩니다 — 유튜브 스튜디오에서 공개로 전환하세요';

export function buildYoutubeRequest(metadata, config, creator, source) {
  const yt = config?.youtube ?? {};
  // buildDescription이 원본/원작자/credit/#Shorts를 멱등하게 덧붙인다
  const description = buildDescription(metadata, creator, source);
  return {
    snippet: { title: metadata.title, description, tags: metadata.tags ?? [], categoryId: yt.category_id ?? '24', defaultLanguage: metadata.lang ?? 'ko' },
    status: { privacyStatus: yt.privacy ?? 'private', selfDeclaredMadeForKids: false },
  };
}

export async function uploadYoutube(projectId) {
  const { google } = await import('googleapis');
  const dir = projectDir(projectId);
  const credFile = path.join(root(), 'config/youtube-credentials.json');
  const tokenFile = path.join(root(), 'config/youtube-token.json');
  if (!fs.existsSync(credFile) || !fs.existsSync(tokenFile)) throw new Error('유튜브 인증이 없습니다 — README의 "유튜브 연결"을 따라 npm run auth:youtube 를 먼저 실행하세요');
  const cred = readJson(credFile);
  const c = cred.installed ?? cred.web;
  const auth = new google.auth.OAuth2(c.client_id, c.client_secret, 'http://127.0.0.1:4311/callback');
  auth.setCredentials(readJson(tokenFile));
  auth.on('tokens', (t) => writeJsonAtomic(tokenFile, { ...readJson(tokenFile), ...t }));
  const meta = readJson(path.join(dir, '09_metadata.json'));
  const source = readJson(path.join(dir, '01_source.json'));
  let creator = null;
  try { creator = getCreator(source.channel_id); } catch { creator = null; }
  const config = readJson(path.join(root(), 'config/upload.json'));
  const video = path.join(dir, '07_render/final.mp4');
  if (!fs.existsSync(video)) throw new Error('07_render/final.mp4 없음');
  const yt = google.youtube({ version: 'v3', auth });
  const res = await yt.videos.insert({ part: ['snippet', 'status'], requestBody: buildYoutubeRequest(meta, config, creator, source), media: { body: fs.createReadStream(video) } });
  const id = res.data.id;
  const privacy = res.data.status?.privacyStatus ?? config.youtube?.privacy ?? 'private';
  const out = { platform: 'youtube', video_id: id, url: `https://youtube.com/shorts/${id}`, privacy_status: privacy, uploaded_at: new Date().toISOString(), note: privacy === 'private' ? PRIVATE_NOTE : '' };
  writeJsonAtomic(path.join(dir, '09_upload.json'), out);
  return out;
}

cliMain(import.meta.url, async ({ pos }) => {
  if (!pos[0]) throw new Error('사용법: upload-youtube.mjs <projectId>');
  return uploadYoutube(pos[0]);
});
