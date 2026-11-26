# 분해 쇼츠(shorts-cut) Implementation Plan

> **2026-11-26: 허락 증거 파일 기능은 사용자 결정으로 제거됨** — 아래의 증거 파일(evidence) 관련 단계는 더 이상 맞지 않습니다. 설계 문서 6.1절·9절 참고.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 허락받은 해외 영상 링크를 받아 번역 자막 + 겹치지 않는 해설을 입힌 한국어 쇼츠를 만들고, 전용 대시보드에서 승인하면 이 채널에 업로드하는 Claude Code 기반 시스템을 새 저장소에 만든다.

**Architecture:** 클래식 저장소(`/home/user/Kwansu`)와 같은 구조 — `tools/*.mjs`는 결정적 작업(다운로드, 자막, 맞추기, 렌더, 검사, 업로드), Claude Code 직원(서브에이전트)은 판단 작업(번역, 구간 고르기, 해설, 검수, 제목), 단계 간 공유는 `projects/<id>/`의 JSON 파일. 대시보드(포트 4310)는 멈춘 지점에서 `claude -p`를 백그라운드로 실행해 이어간다.

**Tech Stack:** Node.js ≥ 22.18 (ESM, `node --test`), ffmpeg/ffprobe, yt-dlp, faster-whisper(Python, CPU, int8), ajv, googleapis. Remotion 없음.

**Spec:** `docs/superpowers/specs/2026-11-25-shorts-cut-design.md`

## Global Constraints

- 저장소 루트는 `tools/lib/paths.mjs`의 `root()` (테스트는 `SHORTS_ROOT` 임시 폴더). 모든 JSON 쓰기는 `writeJsonAtomic`.
- 윈도우가 1차 플랫폼: 외부 프로그램은 `tools/lib/proc.mjs`(`spawnProgram`, `spawnShell`, `killTree`)로만 실행. CI는 windows-latest + ubuntu-latest.
- 대시보드 포트 **4310**, `127.0.0.1` 전용, 클래식과 같은 Host/Origin/`x-shorts: 1` 검사.
- 유튜브 OAuth 콜백 포트는 클래식(4301)과 겹치지 않게 **4311**.
- TTS: 클래식 저장소의 Qwen3 서버 `http://127.0.0.1:9890/tts`, 같은 본인 목소리. 테스트는 `engine: "mock"`.
- Whisper는 **CPU** (`device="cpu"`, `compute_type="int8"`). 테스트는 `engine: "mock"`.
- 최종 영상 길이 **30~59초**, 1080×1920, 30fps.
- 번역 자막: 화면 하단 1/3. 해설 문구: 다른 색(노랑 `#FFD84D`)으로 구분. 번역을 음성으로 읽지 않는다.
- 해설 비중 경고 기준 **30%** (임의값, 유튜브 기준 아님). 해설 0개면 승인 차단.
- 틈 맞추기: 해설 음성이 틈보다 길면 다시 쓰기 최대 **2회** → 그래도 길면 B(정지 화면). 틈 < **1초**인데 꼭 필요한 해설은 바로 B.
- 업로드는 사람 승인 후에만. `upload-youtube.mjs`, `auth-youtube.mjs`는 Claude 권한에서 deny.
- 사용자에게 보이는 모든 문구는 한국어, 초보자 기준.
- 커밋 메시지 끝에 저장소 규칙의 Co-Authored-By / Claude-Session 줄.

## Review Focus

1. **등록 안 된 채널의 링크 / 채널은 맞지만 범위 밖 영상** — 처리 시작 전에 멈추고 이유를 보여야 함 (Task 2·3 테스트).
2. **말이 쉬지 않는 구간(틈이 하나도 없음)** — 해설을 버리지 않고 B로 넣거나 "해설 넣을 자리 없음"으로 실패해야지, 해설 0개로 조용히 렌더되면 안 됨 (Task 5 테스트).
3. **TTS 서버가 꺼져 있음** — 무한 대기 없이 "Qwen3 서버를 켜 주세요"로 실패 (Task 6 테스트).
4. **`claude -p` 실행 실패 / 대시보드 재시작 중 실행 중이던 이어가기** — 프로젝트가 `running`에 영원히 멈추지 않고 `failed` + 직접 실행 안내 (Task 10 테스트).
5. **경로·이름에 한글/공백/따옴표가 든 원본 제목** — 파일명은 프로젝트 ID로만 만들고 제목은 JSON 안에만 둔다; ASS 자막에 `{`, `\`, 줄바꿈이 든 번역문이 깨지지 않아야 함 (Task 7 테스트).

---

## 파일 구조

```
package.json, .gitignore, CLAUDE.md, README.md
.github/workflows/test.yml
.claude/settings.json
.claude/skills/cut/SKILL.md
.claude/agents/{01-translator,02-clip-picker,03-commentator,04-reviewer,05-packager}.md
config/{tts.json, tts.qwen3.example.json, whisper.json, upload.json, channel.json}
tools/lib/{paths.mjs, proc.mjs}            ← 클래식에서 복사
tools/status.mjs                            단계·프로젝트 상태
tools/creators.mjs                          원작자 등록·허락 검사
tools/source.mjs                            링크 → 영상 정보·다운로드 (01)
tools/transcribe.mjs + tools/transcribe.py  Whisper (02)
tools/gaps.mjs                              말하는 구간 → 틈 계산
tools/validate.mjs + schemas/*.json         03·04·05·08·09 검증
tools/tts.mjs                               해설 음성 (06)  ← 클래식 synthesizeSpeech 복사
tools/fit.mjs                               틈 맞추기·해설 비중
tools/subtitles.mjs                         ASS 자막 생성
tools/render.mjs                            ffmpeg 렌더 (07)
tools/checks.mjs                            자동 검수·승인 가능 여부
tools/history.mjs                           업로드 이력·유사도
tools/metadata.mjs                          설명란 출처 삽입
tools/upload-youtube.mjs, tools/auth-youtube.mjs  ← 복사 후 포트·경로 수정
dashboard/server.mjs, dashboard/runner.mjs, dashboard/public/*
tests/*.test.mjs, tests/helpers.mjs, tests/fixtures/
```

---

### Task 1: 저장소 뼈대 + 상태 관리

**Files:**
- Create: `package.json`, `.gitignore`, `.github/workflows/test.yml`, `tools/lib/paths.mjs`, `tools/lib/proc.mjs`, `tools/status.mjs`, `tests/helpers.mjs`, `tests/status.test.mjs`, `CLAUDE.md`

**Interfaces:**
- Produces:
  - `STAGES = ['source','transcript','translation','candidates','commentary','voice','render','review','metadata','upload']`
  - `PROJECT_STATES = ['running','waiting_choice','awaiting_approval','uploading','uploaded','upload_failed','failed']`
  - `STAGE_STATES = ['waiting','working','done','rejected','failed']`
  - `initStatus(id, { url, creatorId }) -> status`, `readStatus(id)`, `setStage(id, stage, state, note='')`, `setProjectState(id, state, note='')`, `nextStage(id) -> string|null` (첫 번째 `done`이 아닌 단계)
  - CLI: `node tools/status.mjs init|set|project|get|next <id> ...`
  - `tests/helpers.mjs`: `tempRoot() -> dir` (SHORTS_ROOT 설정)

- [ ] **Step 1:** `paths.mjs`, `proc.mjs`를 `/home/user/Kwansu/tools/lib/`에서 그대로 복사. `package.json`은 클래식 것을 바탕으로 `name: "shorts-cut"`, 의존성은 `ajv`, `googleapis`만, scripts `test`, `dashboard`, `auth:youtube`. `.gitignore`에 `node_modules/ projects/ creators/ config/youtube-*.json channel/history.json`. CI는 클래식 `.github/workflows/test.yml` 복사(브랜치 `main`, `claude/**`).
- [ ] **Step 2: 실패하는 테스트** `tests/status.test.mjs`
  - `initStatus` 후 모든 단계 `waiting`, `project_state === 'running'`, `status.url`/`creator_id` 저장
  - `setStage(id,'source','done')` 후 `nextStage(id) === 'transcript'`
  - 알 수 없는 단계/상태는 throw
  - `setStage(..., 'rejected')`는 `rework_count` 1 증가
- [ ] **Step 3:** `npm test` → FAIL 확인
- [ ] **Step 4:** `tools/status.mjs` 구현 (클래식 `tools/status.mjs` 구조 그대로, 위 상수·`nextStage` 추가)
- [ ] **Step 5:** `npm test` → PASS
- [ ] **Step 6:** `CLAUDE.md` 작성: 한국어·초보자 설명, 확실하지 않으면 "확인 필요", 업로드 자동 금지, 키·토큰 출력 금지, 해설 필수 원칙(스펙 7절 요약), 설계/계획 문서 경로.
- [ ] **Step 7: Commit** `feat: 저장소 뼈대와 단계 상태 관리`

### Task 2: 원작자 등록과 허락 검사

**Files:**
- Create: `tools/creators.mjs`, `tests/creators.test.mjs`

**Interfaces:**
- Produces:
  - 저장: `creators/<channelId>/creator.json`, 증거는 `creators/<channelId>/evidence/<파일명>`
  - `creator.json`: `{ channel_id, channel_name, channel_url, permitted_at, scope: 'all'|'listed', video_ids: string[], download_edit_permitted: boolean, evidence: string[], credit_text }`
  - `saveCreator(data) -> creator`, `addEvidence(channelId, fileName, buffer) -> relPath` (파일명은 `[\w.\-가-힣]` 외 문자를 `_`로), `getCreator(channelId) -> creator|null`, `listCreators()`
  - `checkPermission(creator|null, { channel_id, video_id }) -> { ok: boolean, reasons: string[] }`

- [ ] **Step 1: 실패하는 테스트**
  - 미등록(null) → `ok:false`, reasons에 `'등록되지 않은 원작자'`
  - 채널 ID 불일치 → `'영상 채널이 원작자 채널과 다름'`
  - 증거 0개 → `'허락 증거 파일 없음'`
  - `download_edit_permitted:false` → `'다운로드·편집 허락 체크 없음'`
  - `scope:'listed'`이고 video_id가 목록에 없음 → `'허락 범위 밖 영상'`
  - 모두 충족 → `{ ok:true, reasons:[] }`; 여러 문제면 reasons 여러 개
  - `addEvidence`에 `../x.png` 이름 → 저장 경로가 `evidence/` 밖으로 나가지 않음
- [ ] **Step 2:** FAIL 확인 → **Step 3:** 구현 → **Step 4:** PASS
- [ ] **Step 5: Commit** `feat: 원작자 등록과 허락 검사`

### Task 3: 링크 → 영상 정보·다운로드 (01_source)

**Files:**
- Create: `tools/source.mjs`, `tests/source.test.mjs`, `tests/fixtures/ytdlp-info.json`

**Interfaces:**
- Consumes: `getCreator`, `checkPermission` (Task 2), `setStage` (Task 1)
- Produces:
  - `parseVideoId(url) -> string` (`youtube.com/watch?v=`, `youtu.be/`, `/shorts/` 지원, 아니면 throw `'유튜브 영상 링크가 아닙니다'`)
  - `fetchInfo(url, { ytdlp = 'yt-dlp' }) -> { video_id, title, channel_id, channel_name, duration }` (`yt-dlp -J --no-playlist`)
  - `prepareSource(id, url, { ytdlp }) -> source` : 정보 → 허락 검사 → 실패면 `setStage(id,'source','failed', reasons.join(', '))` 후 throw; 성공이면 `yt-dlp -f "bv*[height<=1080]+ba/b" --merge-output-format mp4 -o projects/<id>/source/original.mp4`, `01_source.json` = `{ url, ...info, creator_id, permission: {ok, reasons}, file: 'source/original.mp4' }`
  - CLI: `node tools/source.mjs <id> <url>`
- 테스트는 `ytdlp` 인자로 가짜 스크립트(`node tests/fixtures/fake-ytdlp.mjs`)를 넘긴다: `-J`면 fixture JSON 출력, 아니면 ffmpeg `testsrc`+`sine` 10초 mp4 생성.

- [ ] **Step 1: 실패하는 테스트**
  - `parseVideoId` 세 형식 + 잘못된 링크 throw
  - 미등록 채널 → throw, `status.stages.source.state === 'failed'`, note에 `'등록되지 않은 원작자'`, `source/original.mp4` 없음
  - 등록 + 허락 OK → `01_source.json.permission.ok === true`, mp4 존재
- [ ] **Step 2:** FAIL → **Step 3:** 구현 (`fake-ytdlp.mjs` 포함) → **Step 4:** PASS
- [ ] **Step 5: Commit** `feat: 링크로 원본 영상 정보 확인과 다운로드`

### Task 4: Whisper 자막 (02_transcript) + 틈 계산

**Files:**
- Create: `tools/transcribe.py`, `tools/transcribe.mjs`, `tools/gaps.mjs`, `config/whisper.json`, `tests/transcribe.test.mjs`, `tests/gaps.test.mjs`

**Interfaces:**
- Produces:
  - `config/whisper.json`: `{ "engine": "mock"|"command", "model": "medium", "command": "python tools/transcribe.py --model {model} --in {infile} --out {outfile}" }` (PC 설정 시 모델은 1분 영상 처리 시간을 보고 사용자와 결정)
  - `transcribe.py`: faster-whisper `WhisperModel(model, device="cpu", compute_type="int8")`, `word_timestamps=True`, 언어 자동 감지 → JSON `{ language, segments:[{ start, end, text, words:[{start,end,word}] }] }`
  - `transcribeProject(id) -> transcript` : 원본에서 16kHz mono wav 추출 → 엔진 실행 → `02_transcript.json` = 위 JSON + `speech: [{start,end}]` (단어 간격 0.3초 미만은 하나로 합침). mock 엔진은 fixture(`tests/fixtures/transcript-mock.json`)를 복사.
  - `gaps.mjs`: `findGaps(speech, { start, end }, { minGap = 0.4 }) -> [{ start, end, length }]` — 클립 구간 안에서 말이 없는 틈, **클립 시작 기준 상대 초**

- [ ] **Step 1: 실패하는 테스트** (`gaps.test.mjs`)
  - speech `[{1,3},{5,9}]`, clip `{0,10}` → 틈 `[{0,1},{3,5},{9,10}]`
  - clip `{2,8}` → `[{1,3}]` (상대 초: 3-2=1, 5-2=3)
  - minGap 미만 틈 제외
  - 말이 쉬지 않음 → `[]`
- [ ] **Step 2: 실패하는 테스트** (`transcribe.test.mjs`): mock 엔진으로 `02_transcript.json` 생성, `speech` 병합 규칙 확인, command 엔진에 존재하지 않는 프로그램 → `'Whisper 실행 실패'` 포함 에러
- [ ] **Step 3:** FAIL → **Step 4:** 구현 → **Step 5:** PASS
- [ ] **Step 6: Commit** `feat: CPU Whisper 자막과 해설 틈 계산`

### Task 5: 산출물 검증 + 틈 맞추기

**Files:**
- Create: `schemas/{translation,candidates,commentary,review,metadata}.json`, `tools/validate.mjs`, `tools/fit.mjs`, `tests/validate.test.mjs`, `tests/fit.test.mjs`

**Interfaces:**
- Produces:
  - `03_translation.json`: `{ lines:[{ start, end, source_text, ko_text }] }` (Whisper segment 시간 그대로)
  - `04_candidates.json`: `{ candidates:[{ index:1..5, start, end, title, why, hook }] }` — 각 `end-start` 30~59
  - `04_choice.json`: `{ index, chosen_at }` (대시보드가 씀)
  - `05_commentary.json`: `{ clip:{start,end}, lines:[{ id, text, onscreen_text, at, gap:{start,end}, required:boolean, mode:'auto'|'A'|'B', rewrite_count:0 }] }` — `at`, `gap`은 클립 상대 초
  - `validateArtifact(name, data) -> { ok, errors[] }`, CLI `node tools/validate.mjs <name> <file>`; 클래식 `tools/validate.mjs`의 ajv 방식
  - `fit.mjs`:
    - `fitLine(line, voiceSec) -> { status:'fits'|'rewrite'|'freeze', freeze_sec }`
    - `planFit(commentary, durations:{[id]:sec}) -> { lines:[{ id, mode:'A'|'B', freeze_sec, status }], needs_rewrite:string[] }`
    - `commentaryRatio(plan, durations, finalSec) -> number`
- `fitLine` 규칙 (스펙 + 빌더 결정):
  - `mode:'A'` 강제(사용자가 정지 화면을 원하지 않음) → 들어가면 `fits`, 길면 항상 `rewrite`. 한도(2회)를 넘어도 `rewrite`로 남기고, 상위(`/cut resume`)가 `failed` + "해설을 직접 줄이거나 B로 바꿔 주세요"로 멈춤
  - `mode:'B'` 강제 → `freeze`, `freeze_sec = max(0, voiceSec - gapLen) + 0.2`
  - `auto`: `voiceSec <= gapLen - 0.1` → `fits`; gapLen < 1.0 && required → `freeze`; rewrite_count < 2 → `rewrite`; 그 외 → `freeze` (빌더 결정: 2회 후에도 길면 틈 길이와 관계없이 정지 화면)

- [ ] **Step 1: 실패하는 테스트** (`fit.test.mjs`)
  - gap 3초, 음성 2초 → `fits`, A
  - gap 0.6초, required, 음성 2초 → `freeze`, `freeze_sec` ≈ 1.6
  - 틈이 전혀 없는 장면: gap `{start:4,end:4}`(길이 0), required, 음성 2초 → `freeze`, `freeze_sec` ≈ 2.2 (해설이 버려지지 않음)
  - gap 2초, 음성 3초, rewrite_count 0 → `rewrite`; rewrite_count 2 → `freeze`
  - 강제 A, 길고 rewrite_count 2 → `rewrite` 유지, `planFit(...).needs_rewrite`에 포함
  - `commentaryRatio`: 해설 합 12초 / 40초 → 0.3
- [ ] **Step 2: 실패하는 테스트** (`validate.test.mjs`): 후보 길이 29초 → 에러, 후보 6개 → 에러, commentary `lines: []` → 에러 `'해설이 하나도 없음'`, 정상 fixture → ok
- [ ] **Step 3:** FAIL → **Step 4:** 구현 → **Step 5:** PASS
- [ ] **Step 6: Commit** `feat: 산출물 검증과 해설 틈 맞추기`

### Task 6: 해설 음성 (06_voice)

**Files:**
- Create: `tools/tts.mjs`, `config/tts.json`(mock), `config/tts.qwen3.example.json`, `tests/tts.test.mjs`

**Interfaces:**
- Consumes: `planFit` (Task 5)
- Produces:
  - `synthesizeSpeech(text, outFile, config)` — 클래식 `/home/user/Kwansu/tools/tts.mjs`의 함수를 그대로 복사(mock/http/command, 타임아웃)
  - `voiceProject(id) -> { durations:{[id]:sec}, plan }` : `05_commentary.json` 각 줄 → `06_voice/<lineId>.wav`, `probeDuration`(클래식 `tools/audio-cut.mjs`에서 복사), `planFit` 결과를 `06_voice/voice.json`에 `{ engine, durations, plan }`로 저장
  - http 엔진 연결 실패(ECONNREFUSED) → 에러 메시지 `'Qwen3 TTS 서버가 꺼져 있습니다 — 클래식 저장소의 start-qwen3.bat을 실행해 주세요'`
  - `tts.qwen3.example.json`은 클래식 `config/tts.qwen3.example.json` 복사

- [ ] **Step 1: 실패하는 테스트**
  - mock 엔진: 줄마다 wav 생성, durations 기록, plan 저장
  - http 엔진 `url: http://127.0.0.1:1/tts` → 위 한국어 메시지로 reject, `timeout_sec: 2`로 2초 안에 끝남
- [ ] **Step 2:** FAIL → **Step 3:** 구현 → **Step 4:** PASS
- [ ] **Step 5: Commit** `feat: 해설 음성 생성과 길이 측정`

### Task 7: 자막과 렌더 (07_render)

**Files:**
- Create: `tools/subtitles.mjs`, `tools/render.mjs`, `tests/subtitles.test.mjs`, `tests/render.test.mjs`

**Interfaces:**
- Consumes: `03_translation.json`, `05_commentary.json`, `06_voice/voice.json`
- Produces:
  - `buildTimeline(clip, plan, durations) -> { segments:[{ kind:'play', src_start, src_end } | { kind:'freeze', at_src, sec }], map(srcSec)->outSec, total }` — B 줄마다 해당 틈 위치에서 정지 구간 삽입
  - `buildAss(translation, commentary, timeline) -> string` — 스타일 `Trans`(흰 글자, 검은 테두리, 하단 1/3, 크기 64), `Comment`(`#FFD84D`, 화면 위쪽 1/3, 크기 72). 텍스트의 `\`, `{`, `}` 이스케이프, 줄바꿈은 `\N`
  - `renderProject(id) -> { file, duration }` : 타임라인대로 자르고(정지는 `tpad=stop_mode=clone`) 이어 붙이기 → 배경 `scale=1080:1920:force_original_aspect_ratio=increase,crop,boxblur=20` + 가운데 `scale=1080:-2` 오버레이 → `ass` 필터 → 원본 소리는 해설 구간에서 `volume=0.25`(enable 식), 해설 wav는 `adelay`로 배치 후 `amix` → `07_render/final.mp4` + `preview.jpg`
  - 길이가 30~59초 밖이면 렌더 후 `setStage(id,'render','failed','길이 X초: 30~59초여야 합니다')`

- [ ] **Step 1: 실패하는 테스트** (`subtitles.test.mjs`)
  - `buildTimeline`: clip 10초, 4초 지점 B 1.5초 → total 11.5, `map(5) === 6.5`
  - `buildAss`: 번역문 `"a{b}\\c\nd"` → 결과에 `a\{b\}` 이스케이프와 `\N` 포함, `Comment` 스타일 색이 `&H004DD8FF`
- [ ] **Step 2: 실패하는 테스트** (`render.test.mjs`): ffmpeg로 만든 40초 테스트 원본 + mock 음성 2줄(A 1개, B 1개)로 렌더 → mp4 존재, ffprobe 1080×1920, 길이 ≈ 40 + freeze_sec(±0.2); 15초 클립 → render 단계 `failed`, note에 `'30~59초'`
- [ ] **Step 3:** FAIL → **Step 4:** 구현 (렌더 테스트 fixture는 `tests/helpers.mjs`에 `makeTestVideo(file, sec)` 추가) → **Step 5:** PASS
- [ ] **Step 6: Commit** `feat: ffmpeg 렌더 — 흐린 배경, 번역 자막, 해설 문구, 덕킹, 정지 화면`

### Task 8: 자동 검수, 이력, 설명란 출처

**Files:**
- Create: `tools/checks.mjs`, `tools/history.mjs`, `tools/metadata.mjs`, `tests/checks.test.mjs`, `tests/metadata.test.mjs`

**Interfaces:**
- Consumes: `checkPermission`, `commentaryRatio`, `readStatus`
- Produces:
  - `history.mjs`: `readHistory() -> { videos:[{ project_id, commentary_text, url, uploaded_at }] }`, `addVideo(id)`, `markUploaded(id, url)` (클래식 구조 응용, 파일 `channel/history.json`)
  - `similarity(a, b) -> 0..1` — 공백 제거 후 문자 3-gram Jaccard
  - `autoChecks(id) -> { blocks:string[], warnings:string[], ratio, max_similarity }` → `08_checks.json`
    - blocks: 허락 검사 실패 reasons, 해설 0줄(`'해설 필수'`), 렌더 없음
    - warnings: `ratio < 0.30` → `'해설 비중 낮음 (NN%) — 재사용 콘텐츠 위험'`, 최근 20개 업로드와 `similarity > 0.5` → `'과거 해설과 비슷함'`, 정지 화면 3개 이상 → `'정지 화면 많음'`
  - `canApprove(id) -> { ok, reasons }` : project_state ∈ {awaiting_approval, upload_failed} && `08_review.json.verdict === 'pass'` && `08_checks.blocks.length === 0`
  - `metadata.mjs`: `buildDescription(meta, creator, source) -> string` — 본문 + 빈 줄 + `원본: <source.url>` + `원작자: <creator.channel_name> <creator.channel_url>` + `creator.credit_text`(있으면) + `#Shorts`; 이미 포함된 줄은 중복 추가하지 않음
- [ ] **Step 1: 실패하는 테스트**
  - 해설 0줄 → blocks에 `'해설 필수'`, `canApprove.ok === false`
  - ratio 0.2 → warnings 1개, blocks 없음, review pass면 `canApprove.ok === true`
  - 허락 증거 삭제 후 → blocks에 `'허락 증거 파일 없음'`
  - `similarity('오늘 공항에서','오늘 공항에서')===1`, 무관한 문장 < 0.2
  - `buildDescription` 두 번 적용해도 출처 줄이 한 번만
- [ ] **Step 2:** FAIL → **Step 3:** 구현 → **Step 4:** PASS
- [ ] **Step 5: Commit** `feat: 자동 검수, 업로드 이력, 설명란 출처`

### Task 9: 유튜브 업로드 (채널 분리)

**Files:**
- Create: `tools/upload-youtube.mjs`, `tools/auth-youtube.mjs`, `config/upload.json`, `tests/upload.test.mjs`

**Interfaces:**
- Consumes: `buildDescription` (Task 8), `09_metadata.json` `{ title, description, tags, lang:'ko' }`
- Produces:
  - 클래식 `/home/user/Kwansu/tools/upload-youtube.mjs`, `auth-youtube.mjs` 복사 후: 포트 4311, `categoryId` 기본 `'24'`(엔터테인먼트), 설명은 `buildDescription` 적용, 결과를 `09_upload.json`에 저장
  - `buildYoutubeRequest(metadata, config, creator, source)` — description에 출처 포함
- [ ] **Step 1: 실패하는 테스트**: `buildYoutubeRequest` 결과 description에 원본 링크·원작자 포함, `#Shorts` 1번, privacy 기본 `private`; `extractCode`는 클래식 테스트(`/home/user/Kwansu/tests/auth-youtube.test.mjs`)를 포트만 바꿔 복사
- [ ] **Step 2:** FAIL → **Step 3:** 구현 → **Step 4:** PASS
- [ ] **Step 5: Commit** `feat: 이 채널 계정으로 유튜브 업로드`

### Task 10: 대시보드 서버 + 이어가기 실행기

**Files:**
- Create: `dashboard/server.mjs`, `dashboard/runner.mjs`, `tests/dashboard.test.mjs`, `tests/runner.test.mjs`

**Interfaces:**
- Consumes: status, creators, checks(`canApprove`, `autoChecks`), render(`renderProject`), history
- Produces:
  - `runner.mjs`: `startResume(id, { reason }) -> { started:boolean, error? }` — 한 번에 하나만(이미 실행 중이면 `started:false, error:'다른 작업이 실행 중'`); 명령 `process.env.CUT_CLAUDE_CMD ?? 'claude'`, 인자 `['-p', '.claude/skills/cut/SKILL.md를 읽고 프로젝트 <id>를 이어서 진행해. 이유: <reason>', '--permission-mode', 'acceptEdits']`, cwd 저장소 루트; 출력은 `projects/<id>/logs/resume-<ISO>.log`; 종료 코드 ≠ 0 또는 spawn 오류 → `setProjectState(id,'failed','이어가기 실패 — Claude Code에서 직접 /cut resume <id> 를 실행해 주세요')`; `isRunning(id)`
  - 서버 시작 시 `project_state==='running'`인데 runner가 모르는 프로젝트는 손대지 않음(사용자가 Claude Code에서 직접 돌리는 중일 수 있음); `uploading`은 클래식처럼 `upload_failed`로
  - API (POST는 `x-shorts: 1` 필수):
    - `GET /api/creators`, `POST /api/creators` (JSON), `POST /api/creators/:cid/evidence?name=` (본문 = 파일 바이트, 20MB 제한)
    - `GET /api/projects`, `GET /api/projects/:id` → `{ status, checks, can_approve, candidates, commentary, plan, video, running }`
    - `POST /api/projects/:id/choose {index}` → state가 `waiting_choice`일 때만, `04_choice.json` 쓰고 `startResume(id,{reason:'구간 선택'})`
    - `POST /api/projects/:id/revise {note}` → `revision.json` 추가 기록, `setStage(id,'commentary','rejected',note)`, `startResume`
    - `POST /api/projects/:id/mode {lineId, mode:'A'|'B'|'auto'}` → `05_commentary.json` 수정 → `B`/`auto`는 대시보드에서 바로 `voice.json` 재계획+`renderProject`+`autoChecks`; `A`로 바꿔 다시 쓰기가 필요하면 `startResume(id,{reason:'해설 다시 쓰기'})`
    - `POST /api/projects/:id/approve` → `canApprove` 통과 시에만, 클래식과 같은 업로드 흐름(`SHORTS_UPLOAD_CMD` 테스트 훅 유지)
    - `GET /files/:id/...` 클래식과 같은 경로 검사 + Range
    - `GET /events` SSE
  - 포트: `process.env.CUT_DASHBOARD_PORT ?? 4310`
- [ ] **Step 1: 실패하는 테스트** (`runner.test.mjs`, `CUT_CLAUDE_CMD`에 가짜 node 스크립트)
  - 성공 스크립트 → 로그 파일 생성, 상태 유지
  - `exit 1` 스크립트 → `project_state === 'failed'`, note에 `'/cut resume'`
  - 실행 중 두 번째 `startResume` → `started:false`
- [ ] **Step 2: 실패하는 테스트** (`dashboard.test.mjs`, 클래식 테스트 구조 응용)
  - `waiting_choice` 아닌 프로젝트에 choose → 409
  - choose → `04_choice.json` 생성, 가짜 claude 실행됨(MARK 파일)
  - `x-shorts` 없는 POST → 403, 잘못된 Host → 403
  - 허락 증거 없는 프로젝트 approve → 409, 응답 error에 `'허락 증거 파일 없음'`
  - 증거 업로드 이름 `../../x.png` → `creators/<cid>/evidence/` 안에 저장
- [ ] **Step 3:** FAIL → **Step 4:** 구현 → **Step 5:** PASS
- [ ] **Step 6: Commit** `feat: 대시보드 서버와 이어가기 실행기`

### Task 11: 대시보드 화면

**Files:**
- Create: `dashboard/public/{index.html, app.js, style.css, util.js}`

**Interfaces:**
- Consumes: Task 10 API
- Produces: 탭 [원작자] [작업 목록] [업로드됨]. 스펙 6.3 / 설계 대화의 화면 스케치를 따른다:
  - 원작자: 등록 폼(채널 이름·링크·채널 ID·허락일·범위·영상 ID 목록·다운로드/편집 체크·증거 파일·출처 문구), 목록
  - 작업 카드: 상태 한국어 표시, `waiting_choice`면 후보 5개(원본 해당 구간 미리보기 `<video>` + `#t=start,end`) + [선택], 완성 영상, 해설 비중·허락·경고 배지, 해설 줄별 A/B/자동 전환, `running`이면 "작업 중", `failed`면 note와 직접 실행 안내, [수정 요청](입력창) [승인](can_approve일 때만 활성, 아니면 이유 표시)
  - 모든 POST에 `x-shorts: 1`, SSE로 자동 새로고침, 사용자 입력은 `textContent`로만 넣는다(HTML 주입 금지)
- [ ] **Step 1:** 클래식 `/home/user/Kwansu/dashboard/public/`를 출발점으로 복사 후 위 구성으로 고침
- [ ] **Step 2:** 확인: `CUT_DASHBOARD_PORT=4399 SHORTS_ROOT=<fixture가 든 임시 폴더> node dashboard/server.mjs` 실행 후 Playwright로 세 탭 스크린샷, 후보 선택 버튼 클릭 시 POST가 나가는지 확인 (자동 테스트 아님, 결과를 보고에 기록)
- [ ] **Step 3: Commit** `feat: 대시보드 화면 — 원작자, 구간 선택, 승인`

### Task 12: Claude Code 팀장 스킬과 직원

**Files:**
- Create: `.claude/skills/cut/SKILL.md`, `.claude/agents/01-translator.md`, `02-clip-picker.md`, `03-commentator.md`, `04-reviewer.md`, `05-packager.md`, `.claude/settings.json`, `tests/company.test.mjs`

**Interfaces:**
- Consumes: 모든 tools CLI, 산출물 형식(Task 5)
- Produces:
  - `/cut <링크>`: ID `YYYYMMDD-HHmm-<영상ID>` → `status.mjs init` → `source.mjs` (실패면 이유와 "대시보드 [원작자]에서 등록" 안내 후 종료) → `transcribe.mjs` → translator → clip-picker → `status.mjs project <id> waiting_choice` → "대시보드에서 구간을 골라 주세요"로 종료
  - `/cut resume <id>` (그리고 runner의 `-p` 프롬프트): `status.mjs next <id>`부터. commentary → `tts.mjs` 음성 → `needs_rewrite` 있으면 commentator 다시(해당 줄 `rewrite_count` +1, 최대 2) → `render.mjs` → `checks.mjs` → reviewer → packager → `awaiting_approval`. `revision.json`이 있으면 commentator에게 전달
  - 직원 지침 핵심:
    - translator: 원문 의미 유지, 말투만 다듬기, 모르는 고유명사는 `[확인필요]`, Whisper 오타 후보 목록
    - clip-picker: `/yt-shorts` 방식(사용 가능하면 그 스킬 참조), 앞 3초 후크, 30~59초, 5개
    - commentator: 해설은 틈에만, 원본 발언과 겹치지 않음, 번역을 읽지 말 것, 인물 조롱·사실과 다른 해석 금지, 재미있는 톤, 과거 해설과 다른 표현(`history.mjs` 확인)
    - reviewer: `08_checks.json` blocks 있으면 reject, 번역을 원문과 대조해 인물 발언 왜곡 여부 판정 → `08_review.json { verdict:'pass'|'reject', return_to, reasons }`
    - packager: `/yt-package` 방식 제목·설명·태그, 출처는 `metadata.mjs`가 넣음
  - `settings.json`: allow `Bash(node tools/*)`, `Bash(python tools/transcribe.py*)`, `Edit/Write(projects/**)`; deny `Bash(node tools/upload-youtube.mjs*)`, `Bash(node tools/auth-youtube.mjs*)`
- [ ] **Step 1: 실패하는 테스트** (`company.test.mjs`): 에이전트 5개 파일 존재·frontmatter `name`/`description`/`tools` 있음, SKILL.md에 `waiting_choice`와 `resume` 포함, settings deny에 업로드·인증 포함
- [ ] **Step 2:** FAIL → **Step 3:** 작성 → **Step 4:** PASS
- [ ] **Step 5: Commit** `feat: /cut 팀장 스킬과 직원 5명`

### Task 13: 전체 흐름 테스트 + README

**Files:**
- Create: `tests/e2e.test.mjs`, `tests/fixtures/e2e/*`, `README.md`

**Interfaces:**
- Consumes: 전부
- [ ] **Step 1: 실패하는 테스트** (`e2e.test.mjs`): 가짜 yt-dlp + mock Whisper + fixture 번역/후보/해설/검수/메타데이터 JSON(직원 대신) + mock TTS로 `source → … → metadata`를 도구 CLI만으로 실행 → `awaiting_approval`, `canApprove.ok`, 대시보드 approve → 가짜 업로드 실행, `channel/history.json`에 기록
- [ ] **Step 2:** FAIL → **Step 3:** 빠진 연결 고치기 → **Step 4:** `npm test` 전체 PASS
- [ ] **Step 5:** `README.md`: 이 채널 용도, PC 설치(`C:\shorts-cut`에 clone, Node·ffmpeg·yt-dlp·Python faster-whisper 설치, Qwen3는 클래식 저장소 서버 공유), 유튜브 연결(이 채널 계정으로 새로 인증), 허락 받는 문장 예시, 재사용 콘텐츠 주의(최종 판단은 유튜브), 사용법(`npm run dashboard` → `/cut <링크>`), 막힐 때 표
- [ ] **Step 6: Commit** `test: 전체 흐름 테스트와 설치 안내`
