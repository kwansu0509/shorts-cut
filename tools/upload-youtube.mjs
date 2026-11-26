// 승인된 프로젝트를 이 채널의 YouTube 계정으로 업로드한다 (클래식 채널과 인증·포트 분리)
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { root, projectDir, approvalFile, readJson, writeJsonAtomic, cliMain } from './lib/paths.mjs';
import { buildDescription } from './metadata.mjs';
import { getCreator } from './creators.mjs';
import { readStatus } from './status.mjs';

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

const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');

/**
 * 업로드 문지기: 대시보드 [승인]으로 실행된 경우만 통과.
 * 대시보드는 승인 때마다 확인값(nonce)을 메모리에서 만들어 이 프로그램의 환경변수(SHORTS_UPLOAD_NONCE)로만 넘기고,
 * 저장소 루트의 .approvals/<id>.json에는 그 sha256만 적는다. 그래서 파일을 읽을 수 있어도 확인값은 알 수 없다.
 * projects/<id>/ 안의 승인 기록은 보지 않는다 (Claude가 쓸 수 있는 폴더이므로).
 */
export function assertApproved(projectId) {
  const NOT = '업로드는 대시보드에서 [승인]을 눌렀을 때만 할 수 있습니다';
  const state = readStatus(projectId).project_state;
  if (state !== 'uploading') throw new Error(`${NOT} (현재 상태: ${state})`);
  let approval = null;
  try { approval = readJson(approvalFile(projectId)); } catch { approval = null; }
  const nonce = process.env.SHORTS_UPLOAD_NONCE;
  if (!nonce || typeof approval?.nonce_sha256 !== 'string') throw new Error(`${NOT} — 승인 확인값이 없습니다`);
  const a = Buffer.from(sha256(nonce), 'hex');
  const b = Buffer.from(approval.nonce_sha256, 'hex');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) throw new Error(`${NOT} — 승인 확인값이 맞지 않습니다`);
}

export async function uploadYoutube(projectId) {
  assertApproved(projectId);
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
