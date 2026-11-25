// 쇼츠 컷 대시보드 — 로컬 전용 (127.0.0.1)
// 원작자·허락 증거 관리, 프로젝트 보기, 구간 선택 / 수정 요청 / 해설 줄별 A·B 전환, 업로드 승인
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { root, REPO_DIR, projectDir, readJson, writeJsonAtomic } from '../tools/lib/paths.mjs';
import { spawnProgram, spawnShell } from '../tools/lib/proc.mjs';
import { readStatus, setStage, setProjectState } from '../tools/status.mjs';
import { saveCreator, addEvidence, getCreator, listCreators } from '../tools/creators.mjs';
import { autoChecks, canApprove } from '../tools/checks.mjs';
import { readHistory, addVideo, markUploaded } from '../tools/history.mjs';
import { replanProject, projectedSec, lengthProblem } from '../tools/tts.mjs';
import { renderProject } from '../tools/render.mjs';
import { planFit } from '../tools/fit.mjs';
import { startResume, isRunning, recoverInterrupted } from './runner.mjs';

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), 'public');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.pdf': 'application/pdf',
  '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.mp4': 'video/mp4', '.webm': 'video/webm', '.log': 'text/plain; charset=utf-8', '.txt': 'text/plain; charset=utf-8' };
const PLACEHOLDER = '<!doctype html><meta charset="utf-8"><title>쇼츠 컷 대시보드</title><p>쇼츠 컷 대시보드 — 화면은 아직 준비 중입니다 (API는 동작합니다).</p>';
const EVIDENCE_LIMIT = 20 * 1024 * 1024;
const EDITABLE = ['awaiting_approval', 'upload_failed', 'failed'];

const projectsDir = () => path.join(root(), 'projects');
const tryJson = (f) => { try { return readJson(f); } catch { return null; } };
const hasProject = (id) => { try { return fs.existsSync(path.join(projectDir(id), 'status.json')); } catch { return false; } };
const fileUrl = (id, rel) => (fs.existsSync(path.join(projectsDir(), id, rel)) ? `/files/${encodeURIComponent(id)}/${rel}` : null);
const errMsg = (e) => String(e?.message ?? e);

// 이 서버 안에서 진행 중인 일 (업로드·다시 렌더)
const uploading = new Set();
const rendering = new Set();
// 해설 방식 변경 후 다시 렌더 중 표시 파일 (대시보드가 도중에 꺼져도 남는다)
const rerenderFile = (id) => path.join(projectDir(id), '07_render', 'rerender.pending');
const RERENDER_REASON = '다시 렌더 중 — 끝날 때까지 승인할 수 없음';
/** canApprove + 다시 렌더 표시 파일 검사 */
function approvable(id) {
  const c = canApprove(id);
  if (!fs.existsSync(rerenderFile(id))) return c;
  return { ok: false, reasons: [...c.reasons, RERENDER_REASON] };
}
const busy = (id) => uploading.has(id) || rendering.has(id) || isRunning(id);

// 같은 깨진 파일로 경고를 계속 찍지 않게
const warnedBroken = new Set();

function listProjects() {
  if (!fs.existsSync(projectsDir())) return [];
  return fs.readdirSync(projectsDir()).filter(hasProject).flatMap((id) => {
    let s;
    try { s = readStatus(id); if (!s?.stages) throw new Error('stages 없음'); } catch (e) {
      // status.json이 깨진 프로젝트 하나 때문에 대시보드 전체가 멈추지 않게 건너뛴다
      if (!warnedBroken.has(id)) { warnedBroken.add(id); console.warn(`[경고] 프로젝트 ${id}의 status.json을 읽을 수 없어 건너뜁니다: ${errMsg(e)}`); }
      return [];
    }
    warnedBroken.delete(id);
    return [{ project_id: id, url: s.url, creator_id: s.creator_id, project_state: s.project_state, created_at: s.created_at,
      stages: Object.fromEntries(Object.entries(s.stages).map(([k, v]) => [k, v.state])),
      running: isRunning(id) || rendering.has(id), video: fileUrl(id, '07_render/final.mp4'), poster: fileUrl(id, '07_render/preview.jpg') }];
  }).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
}

function projectDetail(id) {
  const dir = projectDir(id);
  const voice = tryJson(path.join(dir, '06_voice', 'voice.json'));
  return {
    status: readStatus(id),
    checks: tryJson(path.join(dir, '08_checks.json')),
    can_approve: approvable(id),
    candidates: tryJson(path.join(dir, '04_candidates.json')),
    commentary: tryJson(path.join(dir, '05_commentary.json')),
    plan: voice?.plan ?? null,
    video: fileUrl(id, '07_render/final.mp4'),
    poster: fileUrl(id, '07_render/preview.jpg'),
    running: isRunning(id) || rendering.has(id),
    uploading: uploading.has(id),
  };
}

/** 본문을 바이트로 읽는다. limit을 넘으면 나머지는 버리고 끝까지 받은 뒤 tooBig */
function readRaw(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let tooBig = false;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { tooBig = true; chunks.length = 0; }
      if (!tooBig) chunks.push(c);
    });
    req.on('end', () => resolve({ buf: Buffer.concat(chunks), tooBig }));
    req.on('error', reject);
  });
}
async function readBody(req) {
  const { buf, tooBig } = await readRaw(req, 1024 * 1024);
  if (tooBig) return {};
  try { const j = JSON.parse(buf.toString('utf8') || '{}'); return j && typeof j === 'object' ? j : {}; } catch { return {}; }
}

function send(res, code, body, type = 'application/json; charset=utf-8') {
  res.writeHead(code, { 'Content-Type': type });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

function serveFile(res, file, req) {
  const stat = fs.statSync(file);
  const type = MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream';
  const range = req.headers.range && /bytes=(\d*)-(\d*)/.exec(req.headers.range);
  if (range && stat.size > 0) {
    let start = range[1] ? Number(range[1]) : 0;
    let end = range[2] ? Math.min(Number(range[2]), stat.size - 1) : stat.size - 1;
    if (!range[1] && range[2]) { start = Math.max(0, stat.size - Number(range[2])); end = stat.size - 1; } // bytes=-N (끝에서 N바이트)
    if (start > end || start >= stat.size) {
      res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` });
      return res.end();
    }
    res.writeHead(206, { 'Content-Type': type, 'Content-Range': `bytes ${start}-${end}/${stat.size}`, 'Accept-Ranges': 'bytes', 'Content-Length': end - start + 1 });
    fs.createReadStream(file, { start, end }).pipe(res);
    return;
  }
  res.writeHead(200, { 'Content-Type': type, 'Content-Length': stat.size, 'Accept-Ranges': 'bytes' });
  fs.createReadStream(file).pipe(res);
}

/** base 폴더 안의 파일만 (경로 탈출 차단) */
function containedFile(base, rel) {
  const b = path.resolve(base);
  let decoded;
  try { decoded = decodeURIComponent(rel); } catch { return { code: 400 }; }
  const file = path.resolve(b, decoded);
  if (!file.startsWith(b + path.sep)) return { code: 403 };
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return { code: 404 };
  return { file };
}

// ── 동작 ────────────────────────────────────────────────

const uploadFile = (id) => path.join(projectDir(id), '09_upload.json');

/** 업로드가 끝난 프로젝트를 uploaded로: 이력 기록 + upload 단계 done */
function recordUploaded(id) {
  const up = tryJson(uploadFile(id));
  let note = up?.note || '업로드 완료';
  try {
    if (!readHistory().videos.some((v) => v.project_id === id)) addVideo(id);
    markUploaded(id, up?.url ?? null);
  } catch (e) { note = `${note} (업로드 이력 기록 실패: ${errMsg(e)})`; }
  try { setStage(id, 'upload', 'done', up?.url ?? ''); } catch {}
  setProjectState(id, 'uploaded', note);
}

function markUploadFailed(id, msg) {
  try { setStage(id, 'upload', 'failed', msg); } catch {}
  setProjectState(id, 'upload_failed', msg);
}

function approve(id) {
  if (busy(id)) return { code: 409, body: { ok: false, error: '이미 처리 중인 작업이 있습니다' } };
  // 09_upload.json이 있으면 이미 유튜브에 올라간 것 — 두 번 올리지 않는다
  if (fs.existsSync(uploadFile(id))) return { code: 409, body: { ok: false, error: '이미 업로드됨 — 09_upload.json이 있습니다. 다시 올리려면 유튜브에서 확인한 뒤 이 파일을 직접 정리해 주세요' } };
  // 승인 직전에 허락·해설·렌더 검수를 새로 돌려 최신 상태로 판단
  try { autoChecks(id); } catch (e) { return { code: 409, body: { ok: false, error: `자동 검수 실패: ${errMsg(e)}` } }; }
  const c = approvable(id);
  if (!c.ok) return { code: 409, body: { ok: false, error: c.reasons.join(', '), reasons: c.reasons } };
  uploading.add(id);
  setProjectState(id, 'uploading', '사용자 승인');
  // 업로드 확인값: 메모리에서만 만들고 업로드 프로그램의 환경변수로만 넘긴다. 파일에는 sha256만 (Claude가 읽어도 업로드 불가)
  const nonce = crypto.randomBytes(32).toString('hex');
  const approvalFile = path.join(projectDir(id), 'approval.json');
  const approvedAt = new Date().toISOString();
  writeJsonAtomic(approvalFile, { approved_at: approvedAt, nonce_sha256: crypto.createHash('sha256').update(nonce).digest('hex') });
  // 한 번 쓰고 나면 확인값을 지운다
  const spendNonce = () => { try { writeJsonAtomic(approvalFile, { approved_at: approvedAt }); } catch {} };
  const opts = { cwd: REPO_DIR, env: { ...process.env, SHORTS_UPLOAD_NONCE: nonce }, stdio: ['ignore', 'pipe', 'pipe'] };
  let p;
  try {
    p = process.env.SHORTS_UPLOAD_CMD
      ? spawnShell(`${process.env.SHORTS_UPLOAD_CMD} ${id}`, opts) // id는 projectDir 규칙([\w.\-가-힣])을 통과한 값
      : spawnProgram(process.execPath, [path.join(REPO_DIR, 'tools/upload-youtube.mjs'), id], opts);
  } catch (e) {
    uploading.delete(id);
    spendNonce();
    markUploadFailed(id, errMsg(e));
    return { code: 500, body: { ok: false, error: errMsg(e) } };
  }
  let out = '';
  let done = false;
  p.stdout.on('data', (c) => (out += c));
  p.stderr.on('data', (c) => (out += c));
  p.on('error', (e) => {
    if (done) return;
    done = true;
    uploading.delete(id);
    spendNonce();
    markUploadFailed(id, errMsg(e));
  });
  p.on('close', (code) => {
    if (done) return;
    done = true;
    uploading.delete(id);
    spendNonce();
    try {
      if (code === 0) recordUploaded(id);
      else {
        let msg = out.trim().split('\n').pop() ?? '';
        try { msg = JSON.parse(msg).error ?? msg; } catch {}
        markUploadFailed(id, msg.slice(-400) || `업로드 실패 (종료 코드 ${code})`);
      }
    } catch (e) { try { markUploadFailed(id, errMsg(e)); } catch {} }
  });
  return { code: 202, body: { ok: true, state: 'uploading' } };
}

/** 이어가기 시작: running으로 바꾼 뒤 claude 실행 */
function resume(id, reason, note) {
  setProjectState(id, 'running', note);
  const r = startResume(id, { reason });
  return r.started ? { code: 202, body: { ok: true, state: 'running' } } : { code: 500, body: { ok: false, error: r.error } };
}

// 다른 구간을 고르면 지우는 예전 구간의 산출물 (04_candidates.json까지는 그대로)
const CLIP_OUTPUTS = ['05_commentary.json', '06_voice', '07_render', '08_checks.json', '08_review.json', '09_metadata.json'];
const CLIP_STAGES = ['commentary', 'voice', 'render', 'review', 'metadata', 'upload'];

function choose(id, body) {
  const dir = projectDir(id);
  const state = readStatus(id).project_state;
  const candFile = path.join(dir, '04_candidates.json');
  // failed여도 후보가 있으면 다른 구간을 다시 고를 수 있다 (예: 예상 길이가 59초를 넘음)
  const rechoose = state === 'failed' && fs.existsSync(candFile);
  if (state !== 'waiting_choice' && !rechoose) return { code: 409, body: { ok: false, error: `구간을 고를 수 있는 상태가 아님: ${state}` } };
  const cands = tryJson(candFile)?.candidates ?? [];
  const index = body.index;
  if (!Number.isInteger(index) || !cands.some((c) => c.index === index)) return { code: 400, body: { ok: false, error: '없는 후보 번호입니다' } };
  if (busy(id) || isRunning()) return { code: 409, body: { ok: false, error: '다른 작업이 실행 중' } };
  if (rechoose) {
    try { for (const f of CLIP_OUTPUTS) fs.rmSync(path.join(dir, f), { recursive: true, force: true, maxRetries: 5 }); }
    catch (e) { return { code: 409, body: { ok: false, error: `예전 구간 파일을 지울 수 없습니다 — 영상 재생을 멈추고 다시 시도해 주세요 (${errMsg(e)})` } }; }
    for (const s of CLIP_STAGES) setStage(id, s, 'waiting', `구간 ${index}번으로 다시 고름`);
  }
  writeJsonAtomic(path.join(dir, '04_choice.json'), { index, chosen_at: new Date().toISOString() });
  return resume(id, '구간 선택', rechoose ? `다른 구간 ${index}번 선택` : `구간 ${index}번 선택`);
}

function revise(id, body) {
  const state = readStatus(id).project_state;
  if (!EDITABLE.includes(state)) return { code: 409, body: { ok: false, error: `수정 요청을 할 수 없는 상태: ${state}` } };
  const note = typeof body.note === 'string' ? body.note.trim() : '';
  if (!note) return { code: 400, body: { ok: false, error: '수정 요청 내용을 적어 주세요' } };
  if (busy(id) || isRunning()) return { code: 409, body: { ok: false, error: '다른 작업이 실행 중' } };
  const f = path.join(projectDir(id), 'revision.json');
  const prev = tryJson(f);
  writeJsonAtomic(f, [...(Array.isArray(prev) ? prev : []), { note, at: new Date().toISOString() }]);
  setStage(id, 'commentary', 'rejected', note);
  return resume(id, '수정 요청', '수정 요청');
}

function changeMode(id, body) {
  const state = readStatus(id).project_state;
  if (!EDITABLE.includes(state)) return { code: 409, body: { ok: false, error: `해설 방식을 바꿀 수 없는 상태: ${state}` } };
  if (busy(id)) return { code: 409, body: { ok: false, error: '이미 처리 중인 작업이 있습니다' } };
  const { lineId, mode } = body;
  if (!['A', 'B', 'auto'].includes(mode)) return { code: 400, body: { ok: false, error: '방식은 A, B, auto 중 하나여야 합니다' } };
  const cf = path.join(projectDir(id), '05_commentary.json');
  const commentary = tryJson(cf);
  const line = commentary?.lines?.find((l) => l.id === lineId);
  if (!line) return { code: 400, body: { ok: false, error: `없는 해설 줄: ${lineId}` } };
  const voice = tryJson(path.join(projectDir(id), '06_voice', 'voice.json'));
  if (!voice) return { code: 409, body: { ok: false, error: '해설 음성이 아직 없습니다' } };
  const missing = commentary.lines.find((l) => !(voice.durations?.[l.id] >= 0));
  if (missing) return { code: 409, body: { ok: false, error: `음성 길이가 없는 해설 줄: ${missing.id}` } };
  line.mode = mode;
  // 쓰기 전에 미리 계산: 다시 쓰기가 필요한데 다른 이어가기가 돌고 있으면 아무것도 바꾸지 않는다
  const preview = planFit(commentary, voice.durations);
  if (preview.needs_rewrite.length && isRunning()) return { code: 409, body: { ok: false, error: '다른 작업이 실행 중' } };
  // 정지 화면까지 더한 길이가 30~59초를 벗어나면 바꾸지 않는다
  const tooLong = lengthProblem(projectedSec(commentary.clip, preview));
  if (tooLong) return { code: 409, body: { ok: false, error: tooLong } };
  writeJsonAtomic(cf, commentary);
  let plan;
  try { plan = replanProject(id); } catch (e) { return { code: 409, body: { ok: false, error: errMsg(e) } }; }
  if (plan.needs_rewrite.length) {
    const r = resume(id, '해설 다시 쓰기', `해설 ${lineId} 방식 ${mode} — 다시 쓰기 필요`);
    return { code: r.code, body: { ...r.body, action: 'rewrite', plan } };
  }
  rendering.add(id);
  writeJsonAtomic(rerenderFile(id), { started_at: new Date().toISOString() });
  (async () => {
    try {
      await renderProject(id);
      autoChecks(id);
      fs.rmSync(rerenderFile(id), { force: true });
      // 검수·제목 단계가 끝나 있을 때만 승인 대기로. 아니면(수정 요청 등으로 되돌려진 뒤) 이어가기가 필요
      const stages = readStatus(id).stages;
      if (['review', 'metadata'].every((s) => stages[s]?.state === 'done')) {
        setProjectState(id, 'awaiting_approval', `해설 ${lineId} 방식 ${mode}로 다시 렌더함`);
      } else {
        setProjectState(id, 'failed', `해설 ${lineId} 방식 ${mode}로 다시 렌더했지만 검수·제목 단계가 끝나지 않음 — Claude Code에서 직접 /cut resume ${id} 를 실행해 주세요`);
      }
    } catch (e) {
      try { setProjectState(id, 'failed', `다시 렌더 실패: ${errMsg(e)}`); } catch {}
      try { fs.rmSync(rerenderFile(id), { force: true }); } catch {}
    } finally { rendering.delete(id); }
  })();
  return { code: 202, body: { ok: true, action: 'render', plan } };
}

// ── 서버 ────────────────────────────────────────────────

export function createDashboardServer() {
  const clients = new Set();
  const broadcast = (msg) => { for (const c of clients) c.write(`data: ${JSON.stringify(msg)}\n\n`); };
  let watcher = null;
  const startWatch = () => {
    if (watcher) return;
    fs.mkdirSync(projectsDir(), { recursive: true });
    let timer = null;
    const pending = new Set();
    watcher = fs.watch(projectsDir(), { recursive: true }, (_e, f) => {
      if (!f) return;
      pending.add(String(f).split(/[\\/]/)[0]);
      clearTimeout(timer);
      timer = setTimeout(() => {
        for (const pid of pending) broadcast({ project_id: pid });
        pending.clear();
      }, 200);
    });
    watcher.on('error', () => {});
  };

  // 대시보드를 끄고 켜는 사이 '업로드 중'에 멈춘 프로젝트: 업로드 결과 파일이 있으면 uploaded, 없으면 실패로 돌려 다시 승인할 수 있게.
  // 'running'은 그대로 둔다 — 사용자가 Claude Code에서 직접 돌리는 중일 수 있다.
  for (const p of listProjects()) {
    const id = p.project_id;
    if (p.project_state === 'uploading') {
      // 09_upload.json이 있으면 업로드 자체는 끝난 것 → uploaded (다시 승인하면 두 번 올라간다)
      if (fs.existsSync(uploadFile(id))) recordUploaded(id);
      else markUploadFailed(id, '대시보드 재시작으로 업로드가 중단됨 — 유튜브 스튜디오에 올라갔는지 먼저 확인한 뒤 다시 승인하세요');
    }
    // 다시 렌더 도중 꺼짐 → final.mp4가 바꾼 해설 방식과 맞지 않을 수 있다
    if (fs.existsSync(rerenderFile(id)) && !rendering.has(id)) {
      setProjectState(id, 'failed', '다시 렌더가 중단됨 — 해설 방식을 다시 골라 주세요');
      fs.rmSync(rerenderFile(id), { force: true });
    }
    // 대시보드가 시작한 이어가기가 도중에 꺼짐 (표시 파일 없는 running은 그대로)
    recoverInterrupted(id);
  }

  const server = http.createServer(async (req, res) => {
    try {
      // 다른 웹사이트가 이 로컬 서버를 조작하지 못하게(DNS 리바인딩·CSRF 방지)
      const port = server.address()?.port;
      const okHosts = [`127.0.0.1:${port}`, `localhost:${port}`];
      if (!okHosts.includes(req.headers.host)) return send(res, 403, { ok: false, error: '허용되지 않은 Host' });
      if (req.method === 'POST') {
        const origin = req.headers.origin;
        if (req.headers['x-shorts'] !== '1' || (origin && !okHosts.map((h) => `http://${h}`).includes(origin))) return send(res, 403, { ok: false, error: '허용되지 않은 요청' });
      }
      const url = new URL(req.url, 'http://localhost');
      const p = url.pathname;
      let m;

      if (req.method === 'GET' && (p === '/' || p === '/index.html')) {
        const index = path.join(PUBLIC, 'index.html');
        return fs.existsSync(index) ? serveFile(res, index, req) : send(res, 200, PLACEHOLDER, 'text/html; charset=utf-8');
      }
      if (req.method === 'GET' && (p === '/events' || p === '/api/events')) {
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
        res.write(': connected\n\n');
        clients.add(res);
        startWatch();
        req.on('close', () => clients.delete(res));
        return;
      }

      // 원작자
      if (req.method === 'GET' && p === '/api/creators') return send(res, 200, listCreators());
      if (req.method === 'POST' && p === '/api/creators') {
        const body = await readBody(req);
        try {
          const creator = saveCreator(body);
          broadcast({ creators: true });
          return send(res, 200, { ok: true, creator });
        } catch (e) { return send(res, 400, { ok: false, error: errMsg(e) }); }
      }
      if (req.method === 'POST' && (m = /^\/api\/creators\/([^/]+)\/evidence$/.exec(p))) {
        let cid, creator;
        try { cid = decodeURIComponent(m[1]); creator = getCreator(cid); } catch (e) { return send(res, 400, { ok: false, error: errMsg(e) }); }
        if (!creator) return send(res, 404, { ok: false, error: `등록되지 않은 원작자: ${cid}` });
        const { buf, tooBig } = await readRaw(req, EVIDENCE_LIMIT);
        if (tooBig) return send(res, 413, { ok: false, error: '증거 파일이 너무 큽니다 (최대 20MB)' });
        if (!buf.length) return send(res, 400, { ok: false, error: '빈 파일입니다' });
        const rel = addEvidence(cid, url.searchParams.get('name') ?? '', buf);
        broadcast({ creators: true });
        return send(res, 200, { ok: true, path: rel, creator: getCreator(cid) });
      }

      // 프로젝트
      if (req.method === 'GET' && p === '/api/projects') return send(res, 200, listProjects());
      if ((m = /^\/api\/projects\/([^/]+)(?:\/(choose|revise|mode|approve))?$/.exec(p))) {
        let id;
        try { id = decodeURIComponent(m[1]); } catch { return send(res, 400, { ok: false, error: '잘못된 프로젝트 ID' }); }
        if (!hasProject(id)) return send(res, 404, { ok: false, error: '프로젝트 없음' });
        const action = m[2];
        if (req.method === 'GET' && !action) return send(res, 200, projectDetail(id));
        if (req.method === 'POST' && action) {
          const body = action === 'approve' ? {} : await readBody(req);
          const r = { choose, revise, mode: changeMode, approve: (i) => approve(i) }[action](id, body);
          return send(res, r.code, r.body);
        }
      }

      // 프로젝트 파일 (영상·이미지·로그). 클래식과 같은 경로 검사 + Range
      if (req.method === 'GET' && (m = /^\/files\/([^/]+)\/(.+)$/.exec(p))) {
        let pid;
        try { pid = decodeURIComponent(m[1]); } catch { return send(res, 400, { ok: false, error: '잘못된 주소' }); }
        const base = path.resolve(projectsDir(), pid);
        if (!base.startsWith(path.resolve(projectsDir()) + path.sep)) return send(res, 403, { ok: false, error: '접근 거부' });
        const r = containedFile(base, m[2]);
        if (r.code) return send(res, r.code, { ok: false, error: r.code === 403 ? '접근 거부' : r.code === 404 ? '파일 없음' : '잘못된 주소' });
        return serveFile(res, r.file, req);
      }

      // 화면 파일 (Task 11의 dashboard/public)
      if (req.method === 'GET' && p.length > 1 && fs.existsSync(PUBLIC)) {
        const r = containedFile(PUBLIC, p.slice(1));
        if (r.file) return serveFile(res, r.file, req);
      }
      send(res, 404, { ok: false, error: '없는 주소' });
    } catch (e) {
      if (!res.headersSent) send(res, 500, { ok: false, error: errMsg(e) });
      else res.end();
    }
  });
  server.on('close', () => { watcher?.close(); for (const c of clients) c.end(); });
  return server;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.CUT_DASHBOARD_PORT ?? 4310);
  fs.mkdirSync(projectsDir(), { recursive: true });
  createDashboardServer().listen(port, '127.0.0.1', () => console.log(`쇼츠 컷 대시보드가 열렸습니다: http://127.0.0.1:${port}`));
}
