import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildYoutubeRequest } from '../tools/upload-youtube.mjs';

const meta = { title: '제목', description: '설명 본문', tags: ['a'], lang: 'ko' };
const creator = { channel_name: '원작채널', channel_url: 'https://youtube.com/@x', credit_text: '허락받아 사용' };
const source = { url: 'https://youtube.com/watch?v=abc', channel_id: 'UCx' };

test('description includes source link, creator, and exactly one #Shorts', () => {
  const r = buildYoutubeRequest(meta, { youtube: {} }, creator, source);
  assert.match(r.snippet.description, /원본: https:\/\/youtube\.com\/watch\?v=abc/);
  assert.match(r.snippet.description, /원작자: 원작채널/);
  assert.equal((r.snippet.description.match(/#Shorts/g) ?? []).length, 1);
});

test('privacy defaults to private, category 24, kids false', () => {
  const r = buildYoutubeRequest(meta, {}, creator, source);
  assert.equal(r.status.privacyStatus, 'private');
  assert.equal(r.status.selfDeclaredMadeForKids, false);
  assert.equal(r.snippet.categoryId, '24');
  assert.equal(r.snippet.defaultLanguage, 'ko');
});

test('config overrides apply; null creator still works; #Shorts not doubled', () => {
  const r = buildYoutubeRequest({ ...meta, description: '본문\n#Shorts' }, { youtube: { privacy: 'unlisted', category_id: '22' } }, null, source);
  assert.equal(r.status.privacyStatus, 'unlisted');
  assert.equal(r.snippet.categoryId, '22');
  assert.equal((r.snippet.description.match(/#Shorts/g) ?? []).length, 1);
});

test('업로드 문지기: 대시보드 승인 확인값(nonce)이 없거나 틀리면 거절, 맞으면 인증 확인 단계로', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const crypto = await import('node:crypto');
  const { tempRoot } = await import('./helpers.mjs');
  const { initStatus, setProjectState } = await import('../tools/status.mjs');
  const { uploadYoutube } = await import('../tools/upload-youtube.mjs');
  const root = tempRoot();
  initStatus('up1');
  const nonce = crypto.randomBytes(32).toString('hex');
  const hash = crypto.createHash('sha256').update(nonce).digest('hex');
  // 예전 자리(projects/<id>/approval.json)에만 있으면 인정하지 않는다 — Claude가 쓸 수 있는 폴더이므로
  fs.writeFileSync(path.join(root, 'projects', 'up1', 'approval.json'), JSON.stringify({ approved_at: 'x', nonce_sha256: hash }));
  const prev = process.env.SHORTS_UPLOAD_NONCE;
  try {
    // 상태가 uploading이 아니면 확인값이 맞아도 거절
    process.env.SHORTS_UPLOAD_NONCE = nonce;
    await assert.rejects(uploadYoutube('up1'), /대시보드에서 \[승인\]/);
    setProjectState('up1', 'uploading');
    delete process.env.SHORTS_UPLOAD_NONCE;
    await assert.rejects(uploadYoutube('up1'), /대시보드에서 \[승인\]/);
    process.env.SHORTS_UPLOAD_NONCE = 'f'.repeat(64);
    await assert.rejects(uploadYoutube('up1'), /대시보드에서 \[승인\]/);
    process.env.SHORTS_UPLOAD_NONCE = nonce;
    await assert.rejects(uploadYoutube('up1'), /승인 확인값이 없습니다/, 'projects/ 안의 approval.json은 무시');
    fs.mkdirSync(path.join(root, '.approvals'), { recursive: true });
    fs.writeFileSync(path.join(root, '.approvals', 'up1.json'), JSON.stringify({ approved_at: 'x', nonce_sha256: hash }));
    await assert.rejects(uploadYoutube('up1'), /유튜브 인증이 없습니다/);
  } finally {
    if (prev === undefined) delete process.env.SHORTS_UPLOAD_NONCE; else process.env.SHORTS_UPLOAD_NONCE = prev;
  }
});
