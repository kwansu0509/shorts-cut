import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { tempRoot, makeTestVideo } from './helpers.mjs';

const FAKE = fileURLToPath(new URL('./fixtures/fake-claude.mjs', import.meta.url));
const FAKE_UP = fileURLToPath(new URL('./fixtures/fake-upload.mjs', import.meta.url));
const CH = 'UC' + 'c'.repeat(22);
let root, server, base, mark, upmark, st, runner, creators;
const H = { 'X-Shorts': '1' };
const JH = { ...H, 'Content-Type': 'application/json' };
const pdir = (id) => path.join(root, 'projects', id);
const wj = (f, d) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(d)); };
const rj = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
const marks = () => (fs.existsSync(mark) ? fs.readFileSync(mark, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
const post = (p, body, headers = JH) => fetch(`${base}${p}`, { method: 'POST', headers, body: body === undefined ? undefined : JSON.stringify(body) });
const waitFor = async (fn, ms = 10000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 50)); }
  return false;
};
const waitIdle = async () => assert.ok(await waitFor(() => !runner.isRunning()), '이어가기가 끝나야 함');

function makeProject(id, state, { line = {}, duration = 2.5 } = {}) {
  st.initStatus(id, { url: 'https://youtu.be/abcdefghijk', creatorId: CH });
  wj(path.join(pdir(id), '01_source.json'), { url: 'https://youtu.be/abcdefghijk', video_id: 'abcdefghijk', channel_id: CH, file: '01_source/none.mp4' });
  wj(path.join(pdir(id), '04_candidates.json'), { candidates: [1, 2, 3].map((i) => ({ index: i, start: i * 10, end: i * 10 + 40, title: `후보${i}`, why: '', hook: '' })) });
  wj(path.join(pdir(id), '05_commentary.json'), { clip: { start: 10, end: 50 }, lines: [{ id: 'l1', text: '첫 해설입니다', onscreen_text: '', at: 1, gap: { start: 1, end: 3 }, required: false, mode: 'auto', rewrite_count: 2, ...line }] });
  wj(path.join(pdir(id), '06_voice', 'voice.json'), { engine: 'mock', durations: { l1: duration }, plan: { lines: [], needs_rewrite: [] } });
  if (state !== 'running') st.setProjectState(id, state);
}
/** 승인 직전처럼 렌더·검수·제목 단계를 done으로 */
const finishStages = (id) => { for (const s of ['render', 'review', 'metadata']) st.setStage(id, s, 'done'); };

before(async () => {
  root = tempRoot();
  mark = path.join(root, 'claude-mark.txt');
  upmark = path.join(root, 'upload-mark.txt');
  process.env.MARK = mark;
  process.env.UPMARK = upmark;
  process.env.CUT_CLAUDE_CMD = `node ${FAKE}`;
  process.env.FAKE_STATE = 'awaiting_approval'; // 가짜 claude가 스킬처럼 다음 멈춤 상태로 넘긴다
  process.env.SHORTS_UPLOAD_CMD = `node ${FAKE_UP}`;
  process.env.NONCEMARK = path.join(root, 'nonce-mark.json');
  process.env.SHORTS_RENDER_PRESET = 'ultrafast';
  st = await import('../tools/status.mjs');
  creators = await import('../tools/creators.mjs');
  runner = await import('../dashboard/runner.mjs');
  makeProject('choice1', 'waiting_choice');
  makeProject('ready0', 'awaiting_approval');
  makeProject('stuckup', 'uploading');
  makeProject('userrun', 'running');
  // 업로드는 끝났는데(09_upload.json 있음) 대시보드가 close 처리 전에 꺼진 경우
  makeProject('upgone', 'uploading');
  wj(path.join(pdir('upgone'), '09_upload.json'), { platform: 'youtube', video_id: 'zzz', url: 'https://youtube.com/shorts/zzz', note: '' });
  const { createDashboardServer } = await import('../dashboard/server.mjs');
  server = createDashboardServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server.closeAllConnections(); server.close(); });

test('서버 시작: uploading → upload_failed, running은 그대로', () => {
  assert.equal(st.readStatus('stuckup').project_state, 'upload_failed');
  assert.equal(st.readStatus('userrun').project_state, 'running');
});

test('서버 시작: uploading + 09_upload.json → uploaded, 이력 기록, upload 단계 done', () => {
  const s = st.readStatus('upgone');
  assert.equal(s.project_state, 'uploaded');
  assert.equal(s.stages.upload.state, 'done');
  const h = rj(path.join(root, 'channel', 'history.json'));
  const v = h.videos.find((x) => x.project_id === 'upgone');
  assert.equal(v?.url, 'https://youtube.com/shorts/zzz');
});

test('index 자리표시 페이지', async () => {
  const r = await fetch(`${base}/`);
  assert.equal(r.status, 200);
  assert.match(await r.text(), /대시보드/);
});

test('잘못된 Host → 403', async () => {
  const u = new URL(base);
  const code = await new Promise((res) => {
    http.get({ host: u.hostname, port: u.port, path: '/api/projects', headers: { Host: 'evil.example' } }, (r) => { r.resume(); res(r.statusCode); });
  });
  assert.equal(code, 403);
});

test('x-shorts 없는 POST → 403, 다른 Origin → 403', async () => {
  assert.equal((await post('/api/projects/choice1/choose', { index: 1 }, { 'Content-Type': 'application/json' })).status, 403);
  assert.equal((await post('/api/projects/choice1/choose', { index: 1 }, { ...JH, Origin: 'http://evil.example' })).status, 403);
  assert.ok(!fs.existsSync(path.join(pdir('choice1'), '04_choice.json')));
});

test('프로젝트 목록과 상세', async () => {
  const list = await (await fetch(`${base}/api/projects`)).json();
  assert.ok(list.some((p) => p.project_id === 'choice1' && p.project_state === 'waiting_choice'));
  const d = await (await fetch(`${base}/api/projects/choice1`)).json();
  for (const k of ['status', 'checks', 'can_approve', 'candidates', 'commentary', 'plan', 'video', 'running']) assert.ok(k in d, k);
  assert.equal(d.candidates.candidates.length, 3);
  assert.equal(d.running, false);
  assert.equal(d.can_approve.ok, false);
  assert.equal((await fetch(`${base}/api/projects/nope`)).status, 404);
});

test('waiting_choice 아닌 프로젝트에 choose → 409', async () => {
  const r = await post('/api/projects/ready0/choose', { index: 1 });
  assert.equal(r.status, 409);
  assert.ok(!fs.existsSync(path.join(pdir('ready0'), '04_choice.json')));
});

test('없는 후보 번호 → 400', async () => {
  assert.equal((await post('/api/projects/choice1/choose', { index: 9 })).status, 400);
  assert.equal((await post('/api/projects/choice1/choose', { index: 'x' })).status, 400);
});

test('choose → 04_choice.json, running, 가짜 claude 실행', async () => {
  process.env.FAKE_SLEEP = '400';
  const r = await post('/api/projects/choice1/choose', { index: 2 });
  delete process.env.FAKE_SLEEP;
  assert.equal(r.status, 202);
  const c = rj(path.join(pdir('choice1'), '04_choice.json'));
  assert.equal(c.index, 2);
  assert.ok(c.chosen_at);
  assert.equal(st.readStatus('choice1').project_state, 'running');
  assert.equal((await post('/api/projects/choice1/choose', { index: 1 })).status, 409, '두 번째 선택은 거절');
  await waitIdle();
  const m = marks().at(-1);
  assert.ok(m.args[1].includes('프로젝트 choice1를 이어서 진행해. 이유: 구간 선택'));
  assert.equal(st.readStatus('choice1').project_state, 'awaiting_approval', '스킬이 넘긴 상태는 그대로');
  assert.ok(!fs.existsSync(path.join(pdir('choice1'), 'logs', 'resume.pending')));
});

test('revise: 상태·note 검사, revision.json 누적, commentary rejected, 이어가기', async () => {
  makeProject('rev1', 'awaiting_approval');
  assert.equal((await post('/api/projects/rev1/revise', { note: '  ' })).status, 400);
  assert.equal((await post('/api/projects/userrun/revise', { note: '다시' })).status, 409);
  const r = await post('/api/projects/rev1/revise', { note: '첫 문장을 더 짧게' });
  assert.equal(r.status, 202);
  await waitIdle();
  const rev = rj(path.join(pdir('rev1'), 'revision.json'));
  assert.equal(rev.length, 1);
  assert.equal(rev[0].note, '첫 문장을 더 짧게');
  assert.ok(rev[0].at);
  const s = st.readStatus('rev1');
  assert.equal(s.stages.commentary.state, 'rejected');
  assert.equal(s.stages.commentary.note, '첫 문장을 더 짧게');
  assert.ok(marks().at(-1).args[1].includes('프로젝트 rev1를'));
  st.setProjectState('rev1', 'failed', '테스트');
  assert.equal((await post('/api/projects/rev1/revise', { note: '두 번째' })).status, 202);
  await waitIdle();
  assert.equal(rj(path.join(pdir('rev1'), 'revision.json')).length, 2);
});

test('mode: 검증 → 400 / 상태 → 409', async () => {
  makeProject('mode1', 'awaiting_approval');
  assert.equal((await post('/api/projects/mode1/mode', { lineId: 'zz', mode: 'B' })).status, 400);
  assert.equal((await post('/api/projects/mode1/mode', { lineId: 'l1', mode: 'C' })).status, 400);
  assert.equal((await post('/api/projects/userrun/mode', { lineId: 'l1', mode: 'B' })).status, 409);
});

test('mode A로 바꿔 다시 쓰기가 필요 → 이어가기', async () => {
  makeProject('mode2', 'awaiting_approval');
  const r = await post('/api/projects/mode2/mode', { lineId: 'l1', mode: 'A' });
  assert.equal(r.status, 202);
  assert.equal(rj(path.join(pdir('mode2'), '05_commentary.json')).lines[0].mode, 'A');
  assert.deepEqual(rj(path.join(pdir('mode2'), '06_voice', 'voice.json')).plan.needs_rewrite, ['l1']);
  await waitIdle();
  assert.ok(marks().at(-1).args[1].includes('프로젝트 mode2를 이어서 진행해. 이유: 해설 다시 쓰기'));
});

test('mode B → 대시보드에서 바로 렌더, 실패하면 failed + 이유, 표시 파일 정리', async () => {
  makeProject('mode3', 'awaiting_approval');
  const before = marks().length;
  const r = await post('/api/projects/mode3/mode', { lineId: 'l1', mode: 'B' });
  assert.equal(r.status, 202);
  assert.equal(rj(path.join(pdir('mode3'), '06_voice', 'voice.json')).plan.lines[0].mode, 'B');
  assert.ok(await waitFor(() => st.readStatus('mode3').project_state === 'failed'));
  assert.match(st.readStatus('mode3').log.at(-1).note, /원본 영상이 없습니다/);
  assert.equal(marks().length, before, 'claude는 부르지 않음');
  assert.ok(await waitFor(() => !fs.existsSync(path.join(pdir('mode3'), '07_render', 'rerender.pending'))));
});

test('허락 증거 없는 프로젝트 approve → 409, 이유에 허락 증거 파일 없음', async () => {
  creators.saveCreator({ channel_id: CH, channel_name: '원작', download_edit_permitted: true, evidence: [] });
  makeProject('ready1', 'awaiting_approval');
  finishStages('ready1');
  wj(path.join(pdir('ready1'), '08_review.json'), { verdict: 'pass' });
  const r = await post('/api/projects/ready1/approve');
  assert.equal(r.status, 409);
  assert.ok((await r.json()).error.includes('허락 증거 파일 없음'));
  assert.ok(!fs.existsSync(upmark));
});

test('증거 업로드: 경로 탈출 이름도 evidence 안에 저장, 덮어쓰지 않음', async () => {
  const up = (name, body) => fetch(`${base}/api/creators/${CH}/evidence?name=${encodeURIComponent(name)}`, { method: 'POST', headers: H, body });
  const r = await up('../../x.png', Buffer.from('img1'));
  assert.equal(r.status, 200);
  const j = await r.json();
  const evDir = path.join(root, 'creators', CH, 'evidence');
  const abs = path.resolve(root, 'creators', CH, j.path);
  assert.ok(abs.startsWith(evDir + path.sep));
  assert.equal(fs.readFileSync(abs, 'utf8'), 'img1');
  assert.ok(!fs.existsSync(path.join(root, 'x.png')));
  const r2 = await (await up('../../x.png', Buffer.from('img2'))).json();
  assert.notEqual(r2.path, j.path);
  assert.equal(fs.readFileSync(abs, 'utf8'), 'img1');
  assert.equal((await up('a.png', Buffer.from('z'))).status, 200);
  assert.equal((await fetch(`${base}/api/creators/UCnobody/evidence?name=a.png`, { method: 'POST', headers: H, body: 'x' })).status, 404);
  const list = await (await fetch(`${base}/api/creators`)).json();
  assert.equal(list.find((c) => c.channel_id === CH).evidence.length, 3);
});

test('증거 20MB 넘으면 413', async () => {
  const r = await fetch(`${base}/api/creators/${CH}/evidence?name=big.png`, { method: 'POST', headers: H, body: Buffer.alloc(20 * 1024 * 1024 + 1) });
  assert.equal(r.status, 413);
  assert.match((await r.json()).error, /20MB/);
  assert.ok(!fs.existsSync(path.join(root, 'creators', CH, 'evidence', 'big.png')));
});

test('원작자 등록 POST /api/creators', async () => {
  const r = await post('/api/creators', { channel_id: 'UC' + 'd'.repeat(22), channel_name: '새 원작자', download_edit_permitted: true });
  assert.equal(r.status, 200);
  assert.equal((await r.json()).creator.channel_name, '새 원작자');
  assert.equal((await post('/api/creators', { channel_id: '../evil' })).status, 400);
});

test('approve → 업로드 명령 1번, uploaded, 두 번째 approve 거절', async () => {
  await makeTestVideo(path.join(pdir('ready1'), '07_render', 'final.mp4'), 2);
  const r = await post('/api/projects/ready1/approve');
  assert.equal(r.status, 202, JSON.stringify(await r.clone().json()));
  assert.equal((await post('/api/projects/ready1/approve')).status, 409);
  assert.ok(await waitFor(() => st.readStatus('ready1').project_state === 'uploaded'));
  assert.equal(fs.readFileSync(upmark, 'utf8'), 'ready1');
  assert.ok(fs.existsSync(path.join(pdir('ready1'), 'approval.json')));
  assert.equal(st.readStatus('ready1').stages.upload.state, 'done');
  // 확인값은 업로드 프로그램의 환경변수로만, 파일에는 sha256만. 끝나면 지운다
  const { nonce, approval } = rj(process.env.NONCEMARK);
  assert.match(nonce, /^[0-9a-f]{64}$/);
  const crypto = await import('node:crypto');
  assert.equal(approval.nonce_sha256, crypto.createHash('sha256').update(nonce).digest('hex'));
  assert.ok(!JSON.stringify(approval).includes(nonce));
  assert.equal(process.env.SHORTS_UPLOAD_NONCE, undefined, '대시보드 자신의 환경에는 남기지 않음');
  assert.ok(await waitFor(() => !('nonce_sha256' in rj(path.join(pdir('ready1'), 'approval.json')))), '쓴 뒤 확인값 삭제');
  const d = await (await fetch(`${base}/api/projects/ready1`)).json();
  assert.equal(d.video, '/files/ready1/07_render/final.mp4');
});

test('파일 제공: Range, 경로 탈출 403', async () => {
  const ok = await fetch(`${base}/files/ready1/07_render/final.mp4`, { headers: { Range: 'bytes=0-9' } });
  assert.equal(ok.status, 206);
  assert.equal((await ok.arrayBuffer()).byteLength, 10);
  assert.equal((await fetch(`${base}/files/ready1/..%2F..%2Fclaude-mark.txt`)).status, 403);
  assert.equal((await fetch(`${base}/files/..%2F..%2Fx/a.txt`)).status, 403);
  assert.equal((await fetch(`${base}/files/ready1/nope.txt`)).status, 404);
});

test('SSE /events 는 프로젝트 변경을 알린다', async () => {
  const ac = new AbortController();
  const r = await fetch(`${base}/events`, { signal: ac.signal });
  assert.equal(r.headers.get('content-type'), 'text/event-stream');
  const reader = r.body.getReader();
  await reader.read(); // ': connected'
  setTimeout(() => st.setProjectState('ready0', 'failed', 'x'), 100);
  let got = '';
  const t0 = Date.now();
  while (!got.includes('ready0') && Date.now() - t0 < 5000) got += new TextDecoder().decode((await reader.read()).value);
  ac.abort();
  assert.match(got, /"project_id":"ready0"/);
});

async function approvableProject(id) {
  makeProject(id, 'awaiting_approval');
  finishStages(id);
  wj(path.join(pdir(id), '08_review.json'), { verdict: 'pass' });
  fs.mkdirSync(path.join(pdir(id), '07_render'), { recursive: true });
  fs.copyFileSync(path.join(pdir('ready1'), '07_render', 'final.mp4'), path.join(pdir(id), '07_render', 'final.mp4'));
}

test('다시 렌더 표시 파일이 있으면 approve → 409, 상세 can_approve도 거절', async () => {
  await approvableProject('rr1');
  wj(path.join(pdir('rr1'), '07_render', 'rerender.pending'), { started_at: 'x' });
  const r = await post('/api/projects/rr1/approve');
  assert.equal(r.status, 409);
  assert.match((await r.json()).error, /다시 렌더 중/);
  const d = await (await fetch(`${base}/api/projects/rr1`)).json();
  assert.equal(d.can_approve.ok, false);
  assert.equal(st.readStatus('rr1').project_state, 'awaiting_approval');
});

test('자동 검수가 실패하면(01_source.json 손상) approve → 409 자동 검수 실패', async () => {
  await approvableProject('bad2');
  fs.writeFileSync(path.join(pdir('bad2'), '01_source.json'), '{ 깨진 json');
  const r = await post('/api/projects/bad2/approve');
  assert.equal(r.status, 409);
  assert.match((await r.json()).error, /^자동 검수 실패: /);
  assert.equal(st.readStatus('bad2').project_state, 'awaiting_approval');
});

test('서버 시작: 다시 렌더·이어가기 표시 파일 → failed + 삭제, 표시 없는 running은 그대로', async () => {
  makeProject('rrstop', 'awaiting_approval');
  wj(path.join(pdir('rrstop'), '07_render', 'rerender.pending'), { started_at: 'x' });
  makeProject('resstop', 'running');
  wj(path.join(pdir('resstop'), 'logs', 'resume.pending'), { pid: 1, started_at: 'x' });
  makeProject('manual2', 'running');
  const { createDashboardServer } = await import('../dashboard/server.mjs');
  const s2 = createDashboardServer();
  s2.close();
  let s = st.readStatus('rrstop');
  assert.equal(s.project_state, 'failed');
  assert.equal(s.log.at(-1).note, '다시 렌더가 중단됨 — 해설 방식을 다시 골라 주세요');
  assert.ok(!fs.existsSync(path.join(pdir('rrstop'), '07_render', 'rerender.pending')));
  s = st.readStatus('resstop');
  assert.equal(s.project_state, 'failed');
  assert.equal(s.log.at(-1).note, '대시보드가 꺼져 이어가기가 중단됨 — Claude Code에서 직접 /cut resume resstop 를 실행해 주세요');
  assert.ok(!fs.existsSync(path.join(pdir('resstop'), 'logs', 'resume.pending')));
  assert.equal(st.readStatus('manual2').project_state, 'running');
});

/** 실제로 다시 렌더할 수 있는 프로젝트 (원본 32초, 해설 1줄 + 음성 파일) */
async function renderableProject(id, { doneStages = [] } = {}) {
  makeProject(id, 'awaiting_approval', { line: { mode: 'A', rewrite_count: 0 }, duration: 1.5 });
  const dir = pdir(id);
  await makeTestVideo(path.join(dir, 'source', 'original.mp4'), 32);
  wj(path.join(dir, '01_source.json'), { url: 'https://youtu.be/abcdefghijk', video_id: 'abcdefghijk', channel_id: CH, file: 'source/original.mp4' });
  const c = rj(path.join(dir, '05_commentary.json'));
  c.clip = { start: 0, end: 31 };
  wj(path.join(dir, '05_commentary.json'), c);
  await makeTestVideo(path.join(dir, '06_voice', 'tmp.mp4'), 1.5);
  const { execFileSync } = await import('node:child_process');
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', path.join(dir, '06_voice', 'tmp.mp4'), '-vn', '-ac', '1', path.join(dir, '06_voice', 'l1.wav')]);
  for (const s of doneStages) st.setStage(id, s, 'done');
}

test('mode B 다시 렌더 성공 + 검수·제목이 끝나 있으면 → awaiting_approval', async () => {
  await renderableProject('mrok', { doneStages: ['commentary', 'voice', 'render', 'review', 'metadata'] });
  assert.equal((await post('/api/projects/mrok/mode', { lineId: 'l1', mode: 'B' })).status, 202);
  assert.ok(await waitFor(() => !fs.existsSync(path.join(pdir('mrok'), '07_render', 'rerender.pending')), 60000));
  const s = st.readStatus('mrok');
  assert.equal(s.project_state, 'awaiting_approval', JSON.stringify(s.log.at(-1)));
});

test('mode B 다시 렌더 성공이어도 검수·제목 단계가 waiting이면 → failed + /cut resume 안내', async () => {
  await renderableProject('mrwait', { doneStages: ['commentary', 'voice', 'render'] });
  st.setProjectState('mrwait', 'failed', '이어가기 실패');
  assert.equal((await post('/api/projects/mrwait/mode', { lineId: 'l1', mode: 'B' })).status, 202);
  assert.ok(await waitFor(() => !fs.existsSync(path.join(pdir('mrwait'), '07_render', 'rerender.pending')), 60000));
  const s = st.readStatus('mrwait');
  assert.equal(s.project_state, 'failed');
  assert.match(s.log.at(-1).note, /\/cut resume mrwait/);
  assert.equal(s.stages.render.state, 'done');
});

test('09_upload.json이 이미 있으면 approve → 409 이미 업로드됨 (두 번 올리지 않음)', async () => {
  await approvableProject('updone');
  st.setProjectState('updone', 'upload_failed', '대시보드 재시작');
  wj(path.join(pdir('updone'), '09_upload.json'), { url: 'https://youtube.com/shorts/yyy' });
  const before = fs.readFileSync(upmark, 'utf8');
  const r = await post('/api/projects/updone/approve');
  assert.equal(r.status, 409);
  assert.match((await r.json()).error, /이미 업로드됨/);
  assert.equal(fs.readFileSync(upmark, 'utf8'), before);
  assert.equal(st.readStatus('updone').project_state, 'upload_failed');
});

test('업로드 명령 실패 → upload_failed, upload 단계 failed', async () => {
  await approvableProject('upfail');
  const prev = process.env.SHORTS_UPLOAD_CMD;
  process.env.SHORTS_UPLOAD_CMD = 'node -e "process.exit(3)"';
  try {
    assert.equal((await post('/api/projects/upfail/approve')).status, 202);
    assert.ok(await waitFor(() => st.readStatus('upfail').project_state === 'upload_failed'));
  } finally { process.env.SHORTS_UPLOAD_CMD = prev; }
  assert.equal(st.readStatus('upfail').stages.upload.state, 'failed');
});

test('failed 프로젝트에서 다른 구간 고르기 → 뒤 단계 waiting, 예전 산출물 삭제, 이어가기', async () => {
  makeProject('rechoose', 'awaiting_approval');
  const dir = pdir('rechoose');
  for (const s of ['source', 'transcript', 'translation', 'candidates', 'commentary', 'voice', 'render', 'review', 'metadata']) st.setStage('rechoose', s, 'done');
  wj(path.join(dir, '04_choice.json'), { index: 1 });
  wj(path.join(dir, '07_render', 'x.json'), {});
  wj(path.join(dir, '08_review.json'), { verdict: 'pass' });
  wj(path.join(dir, '08_checks.json'), { blocks: [] });
  wj(path.join(dir, '09_metadata.json'), { title: 't' });
  st.setProjectState('rechoose', 'failed', '예상 길이 65초');
  const r = await post('/api/projects/rechoose/choose', { index: 3 });
  assert.equal(r.status, 202, JSON.stringify(await r.clone().json()));
  for (const f of ['05_commentary.json', '06_voice', '07_render', '08_review.json', '08_checks.json', '09_metadata.json']) assert.ok(!fs.existsSync(path.join(dir, f)), f);
  assert.equal(rj(path.join(dir, '04_choice.json')).index, 3);
  assert.ok(fs.existsSync(path.join(dir, '04_candidates.json')));
  const s = st.readStatus('rechoose');
  for (const k of ['commentary', 'voice', 'render', 'review', 'metadata', 'upload']) assert.equal(s.stages[k].state, 'waiting', k);
  assert.equal(s.stages.candidates.state, 'done');
  await waitIdle();
  assert.ok(marks().at(-1).args[1].includes('프로젝트 rechoose를 이어서 진행해. 이유: 구간 선택'));
});

test('후보가 없는 failed 프로젝트는 구간을 고를 수 없다 → 409', async () => {
  makeProject('nocands', 'failed');
  fs.rmSync(path.join(pdir('nocands'), '04_candidates.json'));
  assert.equal((await post('/api/projects/nocands/choose', { index: 1 })).status, 409);
  assert.ok(!fs.existsSync(path.join(pdir('nocands'), '04_choice.json')));
});

test('B로 바꾸면 예상 길이가 59초를 넘는 경우 → 409, 아무것도 바꾸지 않음', async () => {
  makeProject('modelong', 'awaiting_approval', { line: { mode: 'A' }, duration: 25 });
  const r = await post('/api/projects/modelong/mode', { lineId: 'l1', mode: 'B' });
  assert.equal(r.status, 409);
  assert.match((await r.json()).error, /예상 길이 \d+(\.\d)?초: 30~59초/);
  assert.equal(rj(path.join(pdir('modelong'), '05_commentary.json')).lines[0].mode, 'A');
  assert.equal(st.readStatus('modelong').project_state, 'awaiting_approval');
});

test('status.json이 깨진 프로젝트는 건너뛰고 서버는 계속 동작', async () => {
  makeProject('broken1', 'awaiting_approval');
  fs.writeFileSync(path.join(pdir('broken1'), 'status.json'), '{ 깨진');
  const { createDashboardServer } = await import('../dashboard/server.mjs');
  const warn = console.warn;
  const warned = [];
  console.warn = (...a) => warned.push(a.join(' '));
  let s2;
  try { s2 = createDashboardServer(); } finally { console.warn = warn; }
  s2.close();
  assert.ok(warned.some((w) => w.includes('broken1') && w.includes('status.json')), JSON.stringify(warned));
  const r = await fetch(`${base}/api/projects`);
  assert.equal(r.status, 200);
  const list = await r.json();
  assert.ok(!list.some((p) => p.project_id === 'broken1'));
  assert.ok(list.some((p) => p.project_id === 'ready0'));
});
