import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tempRoot } from './helpers.mjs';
import { parseVideoId, fetchInfo, prepareSource } from '../tools/source.mjs';
import { initStatus, readStatus } from '../tools/status.mjs';
import { saveCreator } from '../tools/creators.mjs';

const FAKE = 'node tests/fixtures/fake-ytdlp.mjs';
const CH = 'UCaaaaaaaaaaaaaaaaaaaaaa';
const URL = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';

test('parseVideoId 세 형식', () => {
  assert.equal(parseVideoId('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=3'), 'dQw4w9WgXcQ');
  assert.equal(parseVideoId('https://youtu.be/dQw4w9WgXcQ?si=x'), 'dQw4w9WgXcQ');
  assert.equal(parseVideoId('https://www.youtube.com/shorts/dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
});
test('잘못된 링크는 throw', () => {
  assert.throws(() => parseVideoId('https://example.com/watch?v=abc'), /유튜브 영상 링크가 아닙니다/);
  assert.throws(() => parseVideoId('그냥 글자'), /유튜브 영상 링크가 아닙니다/);
});
test('fetchInfo', async () => {
  const info = await fetchInfo(URL, { ytdlp: FAKE });
  assert.deepEqual(info, { video_id: 'dQw4w9WgXcQ', title: '테스트 영상', channel_id: CH, channel_name: '테스트 채널', duration: 10 });
});
test('미등록 채널은 실패하고 다운로드하지 않는다', async () => {
  const root = tempRoot();
  initStatus('p1', { url: URL });
  await assert.rejects(prepareSource('p1', URL, { ytdlp: FAKE }), /등록되지 않은 원작자/);
  const st = readStatus('p1').stages.source;
  assert.equal(st.state, 'failed');
  assert.match(st.note, /등록되지 않은 원작자/);
  assert.ok(!fs.existsSync(path.join(root, 'projects/p1/source/original.mp4')));
});
test('등록 + 허락 OK면 다운로드', async () => {
  const root = tempRoot();
  initStatus('p2', { url: URL });
  saveCreator({ channel_id: CH, channel_name: '테스트 채널', permitted_at: '2026-11-25', scope: 'all', download_edit_permitted: true });
  const src = await prepareSource('p2', URL, { ytdlp: FAKE });
  assert.equal(src.permission.ok, true);
  const j = JSON.parse(fs.readFileSync(path.join(root, 'projects/p2/01_source.json'), 'utf8'));
  assert.equal(j.permission.ok, true);
  assert.equal(j.creator_id, CH);
  assert.equal(j.file, 'source/original.mp4');
  assert.ok(fs.statSync(path.join(root, 'projects/p2/source/original.mp4')).size > 0);
  assert.equal(readStatus('p2').stages.source.state, 'done');
});
test('옵션처럼 보이는 링크는 yt-dlp 호출 없이 거부', async () => {
  const root = tempRoot();
  const marker = path.join(root, 'called');
  const spy = `node -e require('fs').writeFileSync(${JSON.stringify(marker)},'x')`;
  await assert.rejects(prepareSource('p3', '--exec "x"', { ytdlp: spy }), /유튜브 영상 링크가 아닙니다/);
  await assert.rejects(fetchInfo('--exec x', { ytdlp: spy }), /유튜브 영상 링크가 아닙니다/);
  assert.ok(!fs.existsSync(marker));
});

test('CLI: --ytdlp 같은 프로그램 옵션은 거절하고 실행하지 않음', async () => {
  const { execFileSync } = await import('node:child_process');
  const root = tempRoot();
  const marker = path.join(root, 'called');
  const spy = `node -e require('fs').writeFileSync(${JSON.stringify(marker)},'x')`;
  let out;
  try { out = execFileSync(process.execPath, ['tools/source.mjs', 'p9', URL, '--ytdlp', spy], { encoding: 'utf8', env: process.env }); }
  catch (e) { out = e.stdout; }
  const j = JSON.parse(out.trim().split('\n').pop());
  assert.equal(j.ok, false);
  assert.match(j.error, /--ytdlp 옵션은 쓸 수 없습니다/);
  assert.ok(!fs.existsSync(marker), '프로그램을 실행하지 않음');
  assert.ok(!fs.existsSync(path.join(root, 'projects', 'p9')), '프로젝트도 만들지 않음');
});
test('yt-dlp 프로그램은 config/source.json에서 (없으면 yt-dlp)', async () => {
  const { ytdlpCommand } = await import('../tools/source.mjs');
  const root = tempRoot();
  assert.equal(ytdlpCommand(), 'yt-dlp');
  fs.mkdirSync(path.join(root, 'config'), { recursive: true });
  fs.writeFileSync(path.join(root, 'config', 'source.json'), JSON.stringify({ ytdlp: FAKE }));
  assert.equal(ytdlpCommand(), FAKE);
  saveCreator({ channel_id: CH, channel_name: '테스트 채널', download_edit_permitted: true });
  const src = await prepareSource('p4', URL); // 옵션 없이 config의 프로그램을 쓴다
  assert.equal(src.video_id, 'dQw4w9WgXcQ');
});
