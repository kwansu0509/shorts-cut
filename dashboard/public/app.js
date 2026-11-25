// 쇼츠 컷 대시보드 화면: 원작자 / 작업 목록 / 업로드됨
import { h, link, safeUrl, stateLabel, fmtSec, splitIds } from './util.js';

const main = document.getElementById('main');
const toastEl = document.getElementById('toast');
let view = 'jobs';
let toastTimer;
const openCards = new Set(); // 펼쳐 둔 작업 카드

function toast(msg, bad = false) {
  toastEl.textContent = msg;
  toastEl.className = 'toast' + (bad ? ' err' : '');
  toastEl.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toastEl.hidden = true; }, 4000);
}

async function api(path, { method = 'GET', body, raw } = {}) {
  const opt = { method, headers: {} };
  if (method === 'POST') opt.headers['x-shorts'] = '1';
  if (raw) opt.body = raw;
  else if (body !== undefined) { opt.headers['Content-Type'] = 'application/json'; opt.body = JSON.stringify(body); }
  let res;
  try { res = await fetch(path, opt); } catch { throw new Error('대시보드 서버에 연결할 수 없습니다'); }
  const json = await res.json().catch(() => ({}));
  if (!res.ok) { const e = new Error(json.error || `요청 실패 (${res.status})`); e.reasons = json.reasons; throw e; }
  return json;
}
const post = (path, body) => api(path, { method: 'POST', body });
const pid = (id) => encodeURIComponent(id);

/** 버튼 동작 감싸기: 중복 클릭 막고 실패는 알림으로 */
function act(fn, okMsg) {
  return async (ev) => {
    const b = ev.currentTarget;
    b.disabled = true;
    try { await fn(); if (okMsg) toast(okMsg); } catch (e) { toast(e.message, true); }
    b.disabled = false;
  };
}

// ── 원작자 ──────────────────────────────────────────────
async function renderCreators() {
  const creators = await api('/api/creators');
  const f = {
    name: h('input', { type: 'text', placeholder: '예: 홍길동 연주채널' }),
    url: h('input', { type: 'text', placeholder: 'https://www.youtube.com/@...' }),
    id: h('input', { type: 'text', placeholder: 'UC로 시작하는 채널 ID' }),
    date: h('input', { type: 'date' }),
    scope: h('select', {}, h('option', { value: 'all' }, '채널 전체 영상'), h('option', { value: 'listed' }, '아래 영상만')),
    vids: h('textarea', { placeholder: '범위가 "아래 영상만"일 때: 영상 ID를 줄바꿈이나 쉼표로 구분' }),
    dl: h('input', { type: 'checkbox' }),
    files: h('input', { type: 'file', multiple: true }),
    credit: h('input', { type: 'text', placeholder: '예: 원작: 홍길동 연주채널 (허락받아 사용)' }),
  };
  const form = h('div', { class: 'card' },
    h('h2', {}, '원작자 등록'),
    h('p', { class: 'hint' }, '영상 주인에게 받은 허락(메일·메시지 캡처 등)을 증거 파일로 올려 두어야 업로드를 승인할 수 있습니다.'),
    h('div', { class: 'grid2' },
      h('div', {}, h('label', {}, '채널 이름'), f.name),
      h('div', {}, h('label', {}, '채널 링크'), f.url),
      h('div', {}, h('label', {}, '채널 ID'), f.id),
      h('div', {}, h('label', {}, '허락받은 날'), f.date)),
    h('label', {}, '허락 범위'), f.scope,
    h('label', {}, '허락된 영상 ID 목록'), f.vids,
    h('label', { class: 'chk' }, f.dl, '다운로드와 편집을 허락받았습니다'),
    h('label', {}, '허락 증거 파일 (여러 개 가능, 파일당 20MB까지)'), f.files,
    h('label', {}, '영상에 넣을 출처 문구'), f.credit,
    h('div', { class: 'row' }, h('button', { class: 'btn primary', onclick: act(async () => {
      const channel_id = f.id.value.trim();
      if (!channel_id) throw new Error('채널 ID를 적어 주세요');
      await post('/api/creators', {
        channel_id, channel_name: f.name.value.trim(), channel_url: f.url.value.trim(), permitted_at: f.date.value,
        scope: f.scope.value, video_ids: splitIds(f.vids.value), download_edit_permitted: f.dl.checked, credit_text: f.credit.value.trim(),
      });
      for (const file of f.files.files) await uploadEvidence(channel_id, file);
      await show();
    }, '원작자를 저장했습니다') }, '저장')));
  const list = h('div', {}, h('h2', {}, `등록된 원작자 ${creators.length}명`));
  if (!creators.length) list.append(h('p', { class: 'empty' }, '아직 등록한 원작자가 없습니다.'));
  for (const c of creators) list.append(creatorCard(c));
  main.replaceChildren(form, list);
}

async function uploadEvidence(channelId, file) {
  if (file.size > 20 * 1024 * 1024) throw new Error(`${file.name}: 20MB를 넘어 올릴 수 없습니다`);
  await api(`/api/creators/${encodeURIComponent(channelId)}/evidence?name=${encodeURIComponent(file.name)}`, { method: 'POST', raw: file });
}

function creatorCard(c) {
  const input = h('input', { type: 'file', multiple: true });
  const ok = c.evidence?.length && c.download_edit_permitted;
  return h('div', { class: 'card' },
    h('div', { class: 'head' },
      h('div', {}, h('div', { class: 't' }, c.channel_name || c.channel_id), h('div', { class: 'sub' }, c.channel_id)),
      h('span', { class: 'badge ' + (ok ? 'ok' : 'bad') }, ok ? '허락 증거 있음' : '허락 증거 부족')),
    h('p', {}, '링크: ', c.channel_url ? link(c.channel_url) : '없음'),
    h('p', {}, `허락일: ${c.permitted_at || '미입력'} · 범위: ${c.scope === 'listed' ? `영상 ${c.video_ids?.length ?? 0}개만` : '채널 전체'} · 다운로드·편집 허락: ${c.download_edit_permitted ? '예' : '아니오'}`),
    c.credit_text ? h('p', {}, `출처 문구: ${c.credit_text}`) : null,
    h('h3', {}, `증거 파일 ${c.evidence?.length ?? 0}개`),
    h('ul', {}, (c.evidence ?? []).map((e) => h('li', {}, e))),
    h('div', { class: 'row' }, input, h('button', { class: 'btn', onclick: act(async () => {
      if (!input.files.length) throw new Error('올릴 파일을 먼저 고르세요');
      for (const file of input.files) await uploadEvidence(c.channel_id, file);
      await show();
    }, '증거 파일을 올렸습니다') }, '증거 추가')));
}

// ── 작업 목록 ───────────────────────────────────────────
async function renderJobs() {
  const projects = (await api('/api/projects')).filter((p) => p.project_state !== 'uploaded');
  const box = h('div', {}, h('h2', {}, `작업 ${projects.length}개`));
  if (!projects.length) box.append(h('p', { class: 'empty' }, 'Claude Code에서 /cut <유튜브 링크> 로 제작을 시작하면 여기에 나타납니다.'));
  for (const p of projects) {
    const card = h('div', { class: 'card', 'data-id': p.project_id });
    box.append(card);
    await fillCard(card, p.project_id);
  }
  main.replaceChildren(box);
}

function lastNote(st) {
  const log = (st.log ?? []).filter((l) => l.note);
  const failedStage = Object.entries(st.stages ?? {}).find(([, v]) => v.state === 'failed' && v.note);
  return log.length ? log[log.length - 1].note : failedStage?.[1].note ?? '';
}

async function fillCard(card, id) {
  let d;
  try { d = await api(`/api/projects/${pid(id)}`); } catch (e) { card.replaceChildren(h('p', { class: 'note' }, e.message)); return; }
  const st = d.status;
  const state = st.project_state;
  const busy = d.running || d.uploading;
  const editable = ['awaiting_approval', 'upload_failed', 'failed'].includes(state) && !busy;
  const parts = [];

  parts.push(h('div', { class: 'head' },
    h('div', {}, h('div', { class: 't' }, st.project_id), h('div', { class: 'sub' }, [st.url, st.creator_id && `원작자 ${st.creator_id}`].filter(Boolean).join(' · '))),
    h('span', { class: `state st-${state}` }, d.running && state !== 'running' ? '작업 중' : stateLabel(state))));

  if (state === 'running' || d.running) parts.push(h('p', { class: 'hint' }, '작업 중입니다. 끝나면 이 화면이 자동으로 바뀝니다.'));

  if (state === 'failed' || state === 'upload_failed') {
    parts.push(h('div', { class: 'note' }, lastNote(st) || '알 수 없는 이유로 멈췄습니다.'));
    if (state === 'failed') parts.push(h('p', { class: 'hint' }, `Claude Code에서 직접 실행해 보세요: /cut resume ${st.project_id} — 또는 아래에 수정 요청을 적거나, 후보가 있으면 다른 구간을 골라 다시 시도할 수 있습니다.`));
  }

  if (state === 'waiting_choice') parts.push(candidatesView(id, d, busy));
  // 실패한 작업도 후보가 있으면 다른 구간으로 처음(해설)부터 다시 만들 수 있다
  if (state === 'failed' && d.candidates?.candidates?.length) parts.push(candidatesView(id, d, busy, '다른 구간 고르기 (해설부터 새로 만듭니다)'));

  if (d.video) {
    parts.push(h('h3', {}, '완성 영상'));
    parts.push(h('video', { class: 'final', src: d.video, poster: d.poster ?? null, controls: true, preload: 'metadata' }));
  }

  if (d.checks || d.can_approve) parts.push(badgesView(d));
  if (d.commentary?.lines?.length) parts.push(commentaryView(id, d, editable));
  if (editable) parts.push(reviseView(id));
  if (['awaiting_approval', 'upload_failed', 'uploading'].includes(state)) parts.push(approveView(id, d, busy));

  card.replaceChildren(...parts.filter(Boolean));
}

function candidatesView(id, d, busy, title = '쇼츠로 만들 구간을 고르세요') {
  const list = d.candidates?.candidates ?? [];
  const wrap = h('div', {}, h('h3', {}, title));
  if (!list.length) return h('div', {}, wrap, h('p', { class: 'empty' }, '후보가 아직 없습니다.'));
  const grid = h('div', { class: 'cands' });
  for (const c of list) {
    const src = `/files/${pid(id)}/source/original.mp4#t=${Number(c.start)},${Number(c.end)}`;
    grid.append(h('div', { class: 'cand' },
      h('strong', {}, `${c.index}번 · ${c.title ?? ''}`),
      h('span', { class: 'sub' }, `${fmtSec(c.start)} ~ ${fmtSec(c.end)} (${Math.round(c.end - c.start)}초)`),
      h('video', { src, controls: true, preload: 'metadata' }),
      c.hook ? h('div', {}, `첫 3초: ${c.hook}`) : null,
      c.why ? h('div', { class: 'why' }, c.why) : null,
      h('button', { class: 'btn primary', disabled: busy, onclick: act(async () => { await post(`/api/projects/${pid(id)}/choose`, { index: c.index }); await refreshCard(id); }, `${c.index}번 구간으로 진행합니다`) }, '선택')));
  }
  wrap.append(grid);
  return wrap;
}

function badgesView(d) {
  const checks = d.checks;
  const b = h('div', { class: 'badges' });
  if (checks) {
    const ratio = Math.round((checks.ratio ?? 0) * 100);
    b.append(h('span', { class: 'badge ' + (ratio >= 30 ? 'ok' : 'warn') }, `해설 비중 ${ratio}%`));
    const permBlocks = (checks.blocks ?? []).filter((x) => /허락|원작자|채널|범위/.test(x));
    b.append(h('span', { class: 'badge ' + (permBlocks.length ? 'bad' : 'ok') }, permBlocks.length ? '허락 확인 필요' : '허락 확인됨'));
    for (const w of checks.warnings ?? []) b.append(h('span', { class: 'badge warn' }, `주의: ${w}`));
    for (const x of (checks.blocks ?? []).filter((x) => !permBlocks.includes(x))) b.append(h('span', { class: 'badge bad' }, x));
    for (const x of permBlocks) b.append(h('span', { class: 'badge bad' }, x));
  }
  return b;
}

function commentaryView(id, d, editable) {
  const planBy = Object.fromEntries((d.plan?.lines ?? []).map((l) => [l.id, l]));
  const box = h('div', {}, h('h3', {}, '해설 (A: 틈에 맞춰 말하기 / B: 화면을 잠깐 멈추고 말하기)'));
  for (const l of d.commentary.lines) {
    const cur = ['A', 'B'].includes(l.mode) ? l.mode : 'auto';
    const p = planBy[l.id];
    const btn = (mode, label) => h('button', {
      class: 'btn' + (cur === mode ? ' on' : ''), disabled: !editable, 'aria-pressed': cur === mode,
      onclick: act(async () => {
        const r = await post(`/api/projects/${pid(id)}/mode`, { lineId: l.id, mode });
        toast(r.action === 'rewrite' ? '해설을 다시 쓰는 중입니다' : '해설 방식을 바꿔 다시 렌더합니다');
        await refreshCard(id);
      }),
    }, label);
    box.append(h('div', { class: 'line' },
      h('div', { class: 'txt' }, h('div', {}, l.text), h('div', { class: 'sub' }, p ? `현재 적용: ${p.mode === 'B' ? `B (멈춤 ${p.freeze_sec}초)` : 'A'}` : '')),
      h('div', { class: 'seg' }, btn('A', 'A'), btn('B', 'B'), btn('auto', '자동'))));
  }
  return box;
}

function reviseView(id) {
  const ta = h('textarea', { placeholder: '예: 첫 해설을 더 짧게, 마지막 문장을 쉽게 바꿔 주세요' });
  return h('div', {}, h('h3', {}, '수정 요청'), ta,
    h('div', { class: 'row' }, h('button', { class: 'btn', onclick: act(async () => {
      if (!ta.value.trim()) throw new Error('수정 요청 내용을 적어 주세요');
      await post(`/api/projects/${pid(id)}/revise`, { note: ta.value });
      ta.value = '';
      await refreshCard(id);
    }, '수정 요청을 보냈습니다') }, '수정 요청')));
}

function approveView(id, d, busy) {
  const ca = d.can_approve ?? { ok: false, reasons: [] };
  const wrap = h('div', { class: 'row' });
  wrap.append(h('button', { class: 'btn primary', disabled: !ca.ok || busy, onclick: act(async () => {
    if (!confirm('이 영상을 유튜브에 업로드할까요?')) return;
    await post(`/api/projects/${pid(id)}/approve`, {});
    await refreshCard(id);
  }, '업로드를 시작했습니다') }, '승인하고 업로드'));
  const out = h('div', {}, wrap);
  if (!ca.ok && ca.reasons?.length) out.append(h('ul', { class: 'reasons' }, ca.reasons.map((r) => h('li', {}, r))));
  return out;
}

async function refreshCard(id) {
  if (view !== 'jobs') return;
  const card = [...main.querySelectorAll('.card[data-id]')].find((c) => c.dataset.id === id);
  if (!card) return show();
  const ta = card.querySelector('textarea');
  const keep = ta ? { v: ta.value, focus: document.activeElement === ta } : null;
  await fillCard(card, id);
  const nt = card.querySelector('textarea');
  if (keep && nt) { nt.value = keep.v; if (keep.focus) nt.focus(); }
}

// ── 업로드됨 ────────────────────────────────────────────
async function renderUploaded() {
  const projects = (await api('/api/projects')).filter((p) => p.project_state === 'uploaded');
  const box = h('div', {}, h('h2', {}, `업로드한 영상 ${projects.length}개`));
  if (!projects.length) box.append(h('p', { class: 'empty' }, '아직 업로드한 영상이 없습니다.'));
  for (const p of projects) {
    const info = await fetch(`/files/${pid(p.project_id)}/09_upload.json`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    const url = safeUrl(info?.url);
    box.append(h('div', { class: 'card' },
      h('div', { class: 'head' }, h('div', {}, h('div', { class: 't' }, p.project_id), h('div', { class: 'sub' }, `원작자 ${p.creator_id || '-'}`)), h('span', { class: 'state st-uploaded' }, '업로드됨')),
      h('p', {}, '유튜브 링크: ', url ? link(url) : '아직 없음'),
      p.video ? h('video', { class: 'final', src: p.video, poster: p.poster ?? null, controls: true, preload: 'metadata' }) : null));
  }
  main.replaceChildren(box);
}

// ── 공통 ────────────────────────────────────────────────
async function show() {
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('on', t.dataset.view === view));
  try {
    if (view === 'creators') await renderCreators();
    else if (view === 'uploaded') await renderUploaded();
    else await renderJobs();
  } catch (e) { main.replaceChildren(h('p', { class: 'note' }, e.message)); }
}

document.querySelectorAll('.tab').forEach((t) => t.addEventListener('click', () => { view = t.dataset.view; show(); }));

// 서버가 알려 주면 자동 새로고침 (입력 중인 원작자 폼은 건드리지 않는다)
let es;
let timer;
const dirty = new Set();
function connect() {
  es = new EventSource('/events');
  es.onmessage = (ev) => {
    let m = {};
    try { m = JSON.parse(ev.data); } catch {}
    if (m.project_id) dirty.add(m.project_id);
    clearTimeout(timer);
    timer = setTimeout(async () => {
      const ids = [...dirty]; dirty.clear();
      if (view === 'jobs') { for (const id of ids) await refreshCard(id); }
      else if (view === 'uploaded' && ids.length) await show();
      else if (view === 'creators' && m.creators && !main.querySelector('input:focus, textarea:focus')) await show();
    }, 300);
  };
  es.onerror = () => { es.close(); setTimeout(connect, 3000); };
}
connect();
show();
