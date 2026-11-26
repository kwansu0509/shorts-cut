import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tempRoot, makeTestVideo } from './helpers.mjs';
import { saveCreator } from '../tools/creators.mjs';
import { initStatus, setProjectState, setStage } from '../tools/status.mjs';
import { writeJsonAtomic } from '../tools/lib/paths.mjs';
import { autoChecks, canApprove, similarity } from '../tools/checks.mjs';
import { addVideo, markUploaded, readHistory } from '../tools/history.mjs';

const CH = 'UC' + 'a'.repeat(22);

async function setup({ lines = 2, voiceSec = 2, modes = ['A', 'A'] } = {}) {
  const root = tempRoot();
  saveCreator({ channel_id: CH, channel_name: '채널', channel_url: 'u', download_edit_permitted: true, scope: 'all' });
  const id = 'p1';
  initStatus(id);
  setProjectState(id, 'awaiting_approval');
  const dir = path.join(root, 'projects', id);
  writeJsonAtomic(path.join(dir, '01_source.json'), { url: 'https://youtu.be/v1', video_id: 'v1', channel_id: CH });
  const ls = Array.from({ length: lines }, (_, i) => ({ id: `l${i}`, text: `해설 문장 번호 ${i} 입니다` }));
  writeJsonAtomic(path.join(dir, '05_commentary.json'), { clip: {}, lines: ls });
  const durations = Object.fromEntries(ls.map((l) => [l.id, voiceSec]));
  writeJsonAtomic(path.join(dir, '06_voice', 'voice.json'), { durations, plan: { lines: ls.map((l, i) => ({ id: l.id, mode: modes[i] ?? 'A', freeze_sec: 0, status: 'ok' })) } });
  await makeTestVideo(path.join(dir, '07_render', 'final.mp4'), 10);
  writeJsonAtomic(path.join(dir, '08_review.json'), { verdict: 'pass', return_to: null, reasons: [] });
  for (const s of ['render', 'review', 'metadata']) setStage(id, s, 'done');
  return { root, id, dir };
}

test('similarity', () => {
  assert.equal(similarity('오늘 공항에서', '오늘 공항에서'), 1);
  assert.ok(similarity('오늘 공항에서 만난 사람', '바나나 우유는 맛있다 정말로') < 0.2);
});

test('해설 0줄 차단', async () => {
  const { id, dir } = await setup({ lines: 0 });
  const r = autoChecks(id);
  assert.ok(r.blocks.includes('해설 필수'));
  assert.equal(canApprove(id).ok, false);
  assert.ok(fs.existsSync(path.join(dir, '08_checks.json')));
});

test('ratio 낮음은 경고만, 승인 가능', async () => {
  const { id } = await setup({ voiceSec: 1 }); // 2s / 10s = 0.2
  const r = autoChecks(id);
  assert.deepEqual(r.blocks, []);
  assert.deepEqual(r.warnings, ['해설 비중 낮음 (20%) — 재사용 콘텐츠 위험']);
  assert.deepEqual(canApprove(id), { ok: true, reasons: [] });
});

test('허락 차단은 checkPermission 결과로만: 다운로드·편집 허락 체크를 끄면 차단', async () => {
  const { id } = await setup({ voiceSec: 3 });
  assert.deepEqual(autoChecks(id).blocks, []);
  saveCreator({ channel_id: CH, channel_name: '채널', channel_url: 'u', download_edit_permitted: false, scope: 'all' });
  const r = autoChecks(id);
  assert.deepEqual(r.blocks, ['다운로드·편집 허락 체크 없음']);
  assert.ok(canApprove(id).reasons.includes('다운로드·편집 허락 체크 없음'));
});

test('canApprove 사유', async () => {
  const { id, dir } = await setup({ voiceSec: 3 });
  let r = canApprove(id);
  assert.deepEqual(r.reasons, ['자동 검수 안 됨']);
  autoChecks(id);
  writeJsonAtomic(path.join(dir, '08_review.json'), { verdict: 'fail' });
  setProjectState(id, 'running');
  r = canApprove(id);
  assert.deepEqual(r.reasons, ['승인할 수 없는 상태: running', '검수 통과 안 됨']);
});

test('과거 해설 유사·정지 화면 경고, 이력', async () => {
  const { id, dir } = await setup({ lines: 3, voiceSec: 3, modes: ['B', 'B', 'B'] });
  writeJsonAtomic(path.join(dir, '..', 'old', '05_commentary.json'), { lines: [{ id: 'a', text: '해설 문장 번호 0 입니다' }, { id: 'b', text: '해설 문장 번호 1 입니다' }, { id: 'c', text: '해설 문장 번호 2 입니다' }] });
  const e = addVideo('old');
  assert.equal(e.commentary_text, '해설 문장 번호 0 입니다 해설 문장 번호 1 입니다 해설 문장 번호 2 입니다');
  markUploaded('old', 'https://youtu.be/zzz');
  assert.equal(readHistory().videos[0].url, 'https://youtu.be/zzz');
  const r = autoChecks(id);
  assert.ok(r.warnings.includes('과거 해설과 비슷함'));
  assert.ok(r.warnings.includes('정지 화면 많음'));
  assert.ok(r.max_similarity > 0.5);
});

test('수정 요청으로 단계가 되돌려졌으면 예전 08_review.json pass가 남아 있어도 승인 불가', async () => {
  const { id } = await setup({ voiceSec: 3 });
  autoChecks(id);
  assert.equal(canApprove(id).ok, true);
  // 해설부터 다시: voice·render·review·metadata가 waiting, 예전 08_review.json(pass)·final.mp4는 그대로
  for (const s of ['voice', 'render', 'review', 'metadata']) setStage(id, s, 'waiting');
  setProjectState(id, 'awaiting_approval', '다시 렌더 뒤 승인 대기로 잘못 넘어감');
  const r = canApprove(id);
  assert.equal(r.ok, false);
  assert.ok(r.reasons.includes('영상·검수·제목 단계가 끝나지 않음 (render, review, metadata)'), JSON.stringify(r.reasons));
});

test('mock 자막·음성으로 만든 영상은 차단 (SHORTS_ALLOW_MOCK=1이면 테스트용으로 허용)', async () => {
  const { id, dir } = await setup({ voiceSec: 3 });
  const prev = process.env.SHORTS_ALLOW_MOCK;
  delete process.env.SHORTS_ALLOW_MOCK;
  try {
    assert.deepEqual(autoChecks(id).blocks, [], 'engine 기록이 없으면 차단하지 않음');
    writeJsonAtomic(path.join(dir, '02_transcript.json'), { engine: 'mock', language: 'en', segments: [], speech: [] });
    assert.deepEqual(autoChecks(id).blocks, ['테스트(mock) 음성/자막으로 만든 영상']);
    writeJsonAtomic(path.join(dir, '02_transcript.json'), { engine: 'command', language: 'en', segments: [], speech: [] });
    const vf = path.join(dir, '06_voice', 'voice.json');
    writeJsonAtomic(vf, { ...JSON.parse(fs.readFileSync(vf, 'utf8')), engine: 'mock' });
    assert.deepEqual(autoChecks(id).blocks, ['테스트(mock) 음성/자막으로 만든 영상']);
    assert.ok(canApprove(id).reasons.includes('테스트(mock) 음성/자막으로 만든 영상'));
    process.env.SHORTS_ALLOW_MOCK = '1';
    assert.deepEqual(autoChecks(id).blocks, []);
  } finally {
    if (prev === undefined) delete process.env.SHORTS_ALLOW_MOCK; else process.env.SHORTS_ALLOW_MOCK = prev;
  }
});

test('history CLI: uploaded 명령은 없다 (대시보드만 markUploaded)', async () => {
  const { execFileSync } = await import('node:child_process');
  const { root, id } = await setup();
  addVideo(id);
  let out;
  try { out = execFileSync(process.execPath, ['tools/history.mjs', 'uploaded', id, 'https://youtube.com/shorts/x'], { encoding: 'utf8', env: { ...process.env, SHORTS_ROOT: root } }); }
  catch (e) { out = e.stdout; }
  assert.equal(JSON.parse(out.trim().split('\n').pop()).ok, false);
  assert.ok(!readHistory().videos.find((v) => v.project_id === id)?.url, '업로드 표시 안 됨');
});
