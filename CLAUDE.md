# shorts-cut — 해외 영상을 한국어 쇼츠로 만드는 파이프라인

이 저장소는 Claude Code가 해외 유튜브 영상(허락받은 크리에이터의 영상)을 한국어 쇼츠로 만들도록 돕는 도구 모음입니다.
사용자는 프로그래밍 초보자입니다. 모든 설명과 화면 문구는 **한국어, 초보자 눈높이**로 씁니다.

## 지켜야 할 원칙

1. **확실하지 않으면 "확인 필요"라고 적는다.** 추측을 사실처럼 쓰지 않습니다. 근거가 있으면 [확인함], 없으면 [추정]이라고 표시합니다.
2. **업로드는 절대 자동으로 하지 않는다.** 유튜브 업로드는 사람이 대시보드에서 승인한 뒤에만 실행합니다. `tools/upload-youtube.mjs`, `tools/auth-youtube.mjs`는 Claude가 직접 실행하지 않습니다(권한에서 deny). `.claude/settings.json`은 지침이 쓰는 도구만 하나씩 허용합니다. 또 업로드 도구는 상태가 `uploading`이고 대시보드가 승인 때 환경변수로만 넘기는 확인값이 맞을 때만 동작합니다. 확인값의 sha256은 저장소 루트의 `.approvals/<id>.json`에만 있고(대시보드만 씀, git 제외), Claude는 `.approvals/`를 읽거나 쓰지 않습니다(deny). `projects/*/status.json`·`projects/*/09_upload.json`은 직접 쓰거나 고치지 않고(deny), 상태는 `node tools/status.mjs`로만 바꿉니다. 이 CLI는 `uploading`·`uploaded`로 바꾸기를 거절합니다.
3. **키·토큰·비밀번호를 출력하지 않는다.** 로그, 대화, 커밋 어디에도 남기지 않습니다. `config/youtube-*.json`은 git에 올리지 않습니다.
4. **외부 프로그램은 `tools/lib/proc.mjs`로만 실행한다.** 윈도우가 1차 플랫폼입니다.
5. **JSON 파일 쓰기는 `writeJsonAtomic`으로 한다.** 저장소 루트는 `tools/lib/paths.mjs`의 `root()`이며, 테스트에서는 `SHORTS_ROOT` 임시 폴더를 씁니다.

## 해설 필수 원칙 (재사용 콘텐츠 대응, 스펙 7절 요약)

1. 해설이 없는 쇼츠는 **승인 차단**합니다.
2. 해설 비중(**해설 음성 길이 합만** ÷ 완성 영상 길이, 해설 문구 노출 시간은 넣지 않음 — `tools/fit.mjs`의 `commentaryRatio`)이 **30%** 미만이면 경고합니다. 30%는 임의 기준이며 유튜브가 정한 숫자가 아닙니다.
3. 과거 업로드와 해설이 너무 비슷하면 반복 경고를 합니다.
4. 번역은 **자막으로만** 보여 주고(화면 하단 1/3), 해설 문구는 다른 색(노랑 `#FFD84D`)으로 구분합니다. 번역을 음성으로 읽지 않습니다.
5. 문서와 대시보드에 "최종 판단은 유튜브"라고 안내합니다.

## 단계와 상태

단계: source → transcript → translation → candidates → commentary → voice → render → review → metadata → upload.
`node tools/status.mjs init|set|project|get|next <id> ...`로 `projects/<id>/status.json`을 다룹니다. 새 프로젝트 ID는 `node tools/status.mjs newid <유튜브링크>`로 만듭니다. `next`는 아직 끝나지 않은 첫 단계를 알려 줍니다.

## 테스트

`npm test` (Node 22.18 이상). 외부 서비스(TTS, Whisper)는 테스트에서 `engine: "mock"`을 씁니다.

## 문서 위치

- 설계: `docs/superpowers/specs/2026-11-25-shorts-cut-design.md`
- 구현 계획: `docs/superpowers/plans/2026-11-25-shorts-cut.md`
