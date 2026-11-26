// 팀장 스킬(/cut)과 직원 5명의 지침 파일 점검: 형식, 핵심 규칙, 실제로 있는 명령만 쓰는지
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { STAGES, STAGE_STATES, PROJECT_STATES } from '../tools/status.mjs';
import { ARTIFACTS } from '../tools/validate.mjs';

const R = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const exists = (p) => fs.existsSync(new URL(`../${p}`, import.meta.url));

const AGENTS = [
  ['01-translator', 'translator', '03_translation.json', 'translation'],
  ['02-clip-picker', 'clip-picker', '04_candidates.json', 'candidates'],
  ['03-commentator', 'commentator', '05_commentary.json', 'commentary'],
  ['04-reviewer', 'reviewer', '08_review.json', 'review'],
  ['05-packager', 'packager', '09_metadata.json', 'metadata'],
];
const SKILL = '.claude/skills/cut/SKILL.md';
const DOCS = [SKILL, ...AGENTS.map(([f]) => `.claude/agents/${f}.md`)];

const front = (txt) => {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/.exec(txt);
  assert.ok(m, 'frontmatter 없음');
  return Object.fromEntries(m[1].split(/\r?\n/).filter((l) => l.includes(':')).map((l) => [l.slice(0, l.indexOf(':')).trim(), l.slice(l.indexOf(':') + 1).trim()]));
};

for (const [file, name, out, artifact] of AGENTS) {
  test(`직원 ${name}: frontmatter, 산출물, 검증, 상태`, () => {
    const t = R(`.claude/agents/${file}.md`);
    const f = front(t);
    assert.equal(f.name, name);
    assert.ok(f.description?.length > 5, 'description');
    assert.ok(f.tools?.includes('Bash'), 'tools에 Bash');
    assert.ok(t.includes(out), `${out} 언급`);
    assert.ok(t.includes(`node tools/validate.mjs ${artifact} projects/<id>/${out}`), '검증 명령');
    assert.ok(t.includes('status.mjs'), '상태 갱신');
  });
}

test('commentator: 틈에만, 번역 낭독 금지, 조롱·왜곡 금지, 과거 해설 확인, rewrite_count', () => {
  const t = R('.claude/agents/03-commentator.md');
  for (const s of ['gaps.mjs', '번역을 읽지', '조롱', '사실과 다른', 'history.mjs list', 'rewrite_count', 'revision.json']) assert.ok(t.includes(s), s);
});

test('translator: 의미 유지, [확인필요], 오타 후보', () => {
  const t = R('.claude/agents/01-translator.md');
  for (const s of ['[확인필요]', '오타 후보', '의미']) assert.ok(t.includes(s), s);
});

test('clip-picker: yt-shorts 방식, 3초 후크, 30~59초, 5개', () => {
  const t = R('.claude/agents/02-clip-picker.md');
  for (const s of ['yt-shorts', '3초', '30~59초', '5개']) assert.ok(t.includes(s), s);
});

test('reviewer: 08_checks.json blocks면 reject, 원문 대조, 왜곡 판정', () => {
  const t = R('.claude/agents/04-reviewer.md');
  for (const s of ['08_checks.json', 'blocks', 'reject', 'return_to', '원문', '왜곡']) assert.ok(t.includes(s), s);
});

test('packager: yt-package 방식, 출처는 metadata.mjs가 넣으므로 중복 금지', () => {
  const t = R('.claude/agents/05-packager.md');
  for (const s of ['yt-package', 'metadata.mjs', '#Shorts']) assert.ok(t.includes(s), s);
});

test('cut 스킬: 시작·대기·이어가기·대시보드 실행 진입점', () => {
  const t = R(SKILL);
  assert.equal(front(t).name, 'cut');
  for (const s of [
    'waiting_choice', 'awaiting_approval', 'resume', '이어서 진행해', '04_choice.json', 'revision.json', 'rewrite_count',
    'needs_rewrite', '해설을 직접 줄이거나 B로 바꿔 주세요', '대시보드 [원작자]', 'status.mjs next', 'status.mjs init',
    'status.mjs newid', 'upload_failed', 'source.mjs', 'transcribe.mjs', 'tts.mjs', 'render.mjs', 'checks.mjs check', 'return_to', '최종 판단은 유튜브',
    'translator', 'clip-picker', 'commentator', 'reviewer', 'packager',
  ]) assert.ok(t.includes(s), s);
});

test('cut 스킬: 백그라운드 대기·date 명령을 쓰지 않는다', () => {
  const t = R(SKILL);
  assert.doesNotMatch(t, /백그라운드로 실행/);
  assert.doesNotMatch(t, /\bdate \+/);
});

test('reviewer: 틈 비교는 gaps.mjs와 clip.start 변환으로', () => {
  const t = R('.claude/agents/04-reviewer.md');
  assert.ok(t.includes('node tools/gaps.mjs projects/<id>/02_transcript.json --start <clip.start> --end <clip.end>'));
  assert.ok(t.includes('clip.start'));
});

test('업로드·인증 도구는 어떤 지침에도 실행 명령으로 나오지 않는다', () => {
  for (const d of DOCS) {
    assert.doesNotMatch(R(d), /node tools\/(upload-youtube|auth-youtube)\.mjs/, d);
  }
});

test('지침에 나오는 node tools/<x>.mjs는 모두 실제 파일이다', () => {
  for (const d of DOCS) {
    const names = [...R(d).matchAll(/node tools\/([\w-]+\.mjs)/g)].map((m) => m[1]);
    assert.ok(names.length > 0, `${d}: 명령이 하나도 없음`);
    for (const n of names) assert.ok(exists(`tools/${n}`), `${d}: tools/${n} 없음`);
  }
});

test('status.mjs·validate.mjs 인자는 실제 단계·상태·산출물 이름이다', () => {
  for (const d of DOCS) {
    const t = R(d);
    for (const m of t.matchAll(/status\.mjs (\w+)(?: ([^\s`]+))?(?: ([^\s`]+))?(?: ([^\s`]+))?/g)) {
      const [, cmd, , a, b] = m;
      assert.ok(['init', 'set', 'project', 'get', 'next', 'newid'].includes(cmd), `${d}: status.mjs ${cmd}`);
      if (cmd === 'set') {
        if (!a.startsWith('<')) assert.ok(STAGES.includes(a), `${d}: 단계 ${a}`);
        if (b && !b.startsWith('<')) assert.ok(STAGE_STATES.includes(b), `${d}: 상태 ${b}`);
      }
      if (cmd === 'project' && a && !a.startsWith('<')) assert.ok(PROJECT_STATES.includes(a), `${d}: 프로젝트 상태 ${a}`);
    }
    for (const m of t.matchAll(/validate\.mjs ([^\s`]+)/g)) {
      if (!m[1].startsWith('<')) assert.ok(ARTIFACTS.includes(m[1]), `${d}: 산출물 ${m[1]}`);
    }
  }
});

// 스킬·직원 지침이 실제로 쓰는 도구만 하나씩 허용한다 (node tools/* 처럼 넓게 열지 않는다)
const ALLOWED_TOOLS = ['checks', 'gaps', 'history', 'metadata', 'render', 'source', 'status', 'transcribe', 'tts', 'validate'];

test('settings: 허용·차단 목록이 정확히 승인된 것', () => {
  const s = JSON.parse(R('.claude/settings.json'));
  assert.deepEqual([...s.permissions.allow].sort(), [
    ...ALLOWED_TOOLS.flatMap((t) => [`Bash(node tools/${t}.mjs:*)`, `Bash(node tools/${t}.mjs *)`]),
    'Edit(projects/**)', 'Write(projects/**)',
  ].sort());
  assert.ok(!s.permissions.allow.some((a) => /tools\/\*|upload-youtube|auth-youtube/.test(a)), '넓은 허용·업로드 허용 없음');
  assert.deepEqual([...s.permissions.deny].sort(), [
    'Bash(node tools/auth-youtube.mjs*)', 'Bash(node tools/upload-youtube.mjs*)', 'Read(config/youtube-*.json)',
    // 승인 기록·상태·업로드 결과는 Claude가 직접 쓰지 못한다 (상태는 status.mjs로만)
    'Write(.approvals/**)', 'Edit(.approvals/**)', 'Read(.approvals/**)',
    'Write(projects/*/status.json)', 'Edit(projects/*/status.json)',
    'Write(projects/*/09_upload.json)', 'Edit(projects/*/09_upload.json)',
    // 프로그램·설정·권한 파일은 고치지 못한다 (고친 뒤 허용된 명령으로 실행하는 우회 방지)
    ...['tools/**', 'dashboard/**', 'config/**', '.claude/**', 'schemas/**', 'node_modules/**', 'package.json', 'package-lock.json'].flatMap((p) => [`Write(${p})`, `Edit(${p})`]),
  ].sort());
});

test('settings: 지침에 나오는 도구는 모두 허용 목록에 있고, 허용 목록에는 지침에 없는 도구가 없다', () => {
  const used = new Set(DOCS.flatMap((d) => [...R(d).matchAll(/node tools\/([\w-]+)\.mjs/g)].map((m) => m[1])));
  assert.deepEqual([...used].sort(), [...ALLOWED_TOOLS].sort());
});

test('허락 증거 파일 기능은 없다: 지침·CLI·대시보드 화면에 증거 파일 안내가 없다', () => {
  for (const f of [...DOCS, 'tools/creators.mjs', 'dashboard/public/app.js', 'dashboard/server.mjs']) {
    assert.doesNotMatch(R(f), /증거 파일|add-evidence|addEvidence|\/evidence/, f);
  }
});

test('지침은 status.json·09_upload.json·승인 기록을 직접 쓰라고 하지 않고, 업로드 상태로 바꾸라고 하지 않는다', () => {
  for (const d of DOCS) {
    const t = R(d);
    assert.doesNotMatch(t, /\.approvals|approval\.json/, d);
    assert.doesNotMatch(t, /status\.mjs project \S+ (uploading|uploaded)\b/, d);
    for (const line of t.split('\n')) {
      if (/status\.json|09_upload\.json/.test(line)) assert.doesNotMatch(line, /(Write|Edit)\b|직접 (쓰|고치|수정)|에 (적|쓴)는다/, `${d}: ${line}`);
    }
  }
});

test('.gitignore에 .approvals/', () => {
  assert.ok(R('.gitignore').split(/\r?\n/).includes('.approvals/'));
});

test('대시보드 이어가기와 지침은 acceptEdits를 쓰지 않는다, CLI는 프로그램 옵션을 받지 않는다', () => {
  for (const f of ['dashboard/runner.mjs', SKILL, 'README.md']) assert.doesNotMatch(R(f), /--permission-mode\s+acceptEdits/, f);
  assert.doesNotMatch(R('tools/source.mjs'), /opts\.ytdlp/);
  for (const d of DOCS) assert.doesNotMatch(R(d), /--ytdlp|history\.mjs uploaded|transcribe\.py/, d);
});
