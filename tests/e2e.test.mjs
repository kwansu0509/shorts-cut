import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tempRoot } from './helpers.mjs';

// 전체 흐름: /cut 스킬과 같은 순서로 같은 CLI를 부른다. 직원(번역·후보·해설·검수·메타데이터)의 산출물은 fixture JSON으로 대신한다.
const FIX = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'e2e');
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CH = 'UC' + 'a'.repeat(22);
const ID = '20261125-1930-dQw4w9WgXcQ';
const URL_ = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';
const H = { 'X-Shorts': '1', 'Content-Type': 'application/json' };

let root, server, base, st;
const pdir = () => path.join(root, 'projects', ID);
const rj = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
const wj = (f, d) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(d)); };
/** tools/*.mjs CLI 실행 → 마지막 줄 JSON */
function tool(name, ...args) {
  const out = execFileSync(process.execPath, [path.join(REPO, 'tools', name), ...args], { cwd: REPO, env: process.env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  const j = JSON.parse(out.trim().split('\n').pop());
  assert.notEqual(j.ok, false, `${name} ${args.join(' ')}: ${out}`);
  return j;
}
/** 직원 산출물 대신 fixture를 넣고 스키마 검증 + 단계 완료 표시 */
function staff(artifact, fixture, dest, stage) {
  fs.copyFileSync(path.join(FIX, fixture), path.join(pdir(), dest));
  tool('validate.mjs', artifact, path.join(pdir(), dest));
  tool('status.mjs', 'set', ID, stage, 'done');
}
const waitFor = async (fn, ms = 15000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 50)); }
  return false;
};

before(async () => {
  root = tempRoot();
  process.env.SHORTS_RENDER_PRESET = 'ultrafast';
  process.env.UPMARK = path.join(root, 'upload-mark.txt');
  process.env.SHORTS_UPLOAD_CMD = `node -e "require('fs').appendFileSync(process.env.UPMARK,process.argv[1])"`;
  fs.mkdirSync(path.join(root, 'config'), { recursive: true });
  wj(path.join(root, 'config', 'whisper.json'), { engine: 'mock' });
  wj(path.join(root, 'config', 'tts.json'), { engine: 'mock', timeout_sec: 60, voices: { ko: '' }, sample_rate: 44100 });
  wj(path.join(root, 'config', 'channel.json'), { font: 'Malgun Gothic' });
  st = await import('../tools/status.mjs');
  const { createDashboardServer } = await import('../dashboard/server.mjs');
  server = createDashboardServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server.closeAllConnections(); server.close(); });

test('원작자 등록 → source … metadata 까지 도구만으로 실행 → awaiting_approval', async () => {
  tool('creators.mjs', 'save', path.join(FIX, 'creator.json'));
  tool('creators.mjs', 'add-evidence', CH, path.join(FIX, 'evidence.txt'));

  assert.equal(tool('status.mjs', 'newid', URL_).video_id, 'dQw4w9WgXcQ');
  tool('status.mjs', 'init', ID, '--url', URL_);
  tool('source.mjs', ID, URL_, '--ytdlp', `node ${path.join(FIX, 'fake-ytdlp-long.mjs')}`);
  tool('transcribe.mjs', ID);
  staff('translation', 'translation.json', '03_translation.json', 'translation');
  staff('candidates', 'candidates.json', '04_candidates.json', 'candidates');
  tool('status.mjs', 'project', ID, 'waiting_choice', '--note', '구간 후보');

  // 사람이 대시보드에서 구간 선택을 한 것과 같은 파일 (대시보드 choose는 claude를 부르므로 여기서는 파일만)
  wj(path.join(pdir(), '04_choice.json'), { index: 1, chosen_at: new Date().toISOString() });
  tool('status.mjs', 'project', ID, 'running', '--note', '이어가기');
  assert.equal(tool('status.mjs', 'next', ID).next, 'commentary');

  staff('commentary', 'commentary.json', '05_commentary.json', 'commentary');
  const v = tool('tts.mjs', ID);
  assert.deepEqual(v.plan.needs_rewrite, []);
  tool('render.mjs', ID);
  assert.ok(fs.existsSync(path.join(pdir(), '07_render', 'final.mp4')));
  const checks = tool('checks.mjs', 'check', ID);
  assert.deepEqual(checks.blocks, []);
  staff('review', 'review.json', '08_review.json', 'review');
  staff('metadata', 'metadata.json', '09_metadata.json', 'metadata');
  tool('status.mjs', 'project', ID, 'awaiting_approval', '--note', '승인 대기');

  assert.equal(st.readStatus(ID).project_state, 'awaiting_approval');
  assert.equal(tool('status.mjs', 'next', ID).next, 'upload');
  const can = tool('checks.mjs', 'can-approve', ID);
  assert.equal(can.ok, true, JSON.stringify(can));
});

test('허락 증거 파일을 지우면 approve → 409 (업로드 안 함)', async () => {
  const dir = path.join(root, 'creators', CH);
  const ev = rj(path.join(dir, 'creator.json')).evidence[0];
  const evFile = path.join(dir, ev);
  const keep = fs.readFileSync(evFile);
  fs.rmSync(evFile);
  const r = await fetch(`${base}/api/projects/${ID}/approve`, { method: 'POST', headers: H });
  assert.equal(r.status, 409);
  assert.ok((await r.json()).error.includes('허락 증거 파일 없음'));
  assert.ok(!fs.existsSync(process.env.UPMARK));
  assert.equal(st.readStatus(ID).project_state, 'awaiting_approval');
  fs.writeFileSync(evFile, keep);
});

test('대시보드 approve → 가짜 업로드 → uploaded → channel/history.json 기록', async () => {
  const r = await fetch(`${base}/api/projects/${ID}/approve`, { method: 'POST', headers: H });
  assert.equal(r.status, 202, JSON.stringify(await r.clone().json()));
  assert.ok(await waitFor(() => st.readStatus(ID).project_state === 'uploaded'), JSON.stringify(st.readStatus(ID).log.at(-1)));
  assert.equal(fs.readFileSync(process.env.UPMARK, 'utf8'), ID);
  const h = rj(path.join(root, 'channel', 'history.json'));
  assert.ok(h.videos.some((v) => v.project_id === ID));
});
