# 에이전트 쉬운 연결 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 프로젝트 멤버가 에이전트 화면에서 연결 키를 만들고 터미널에 명령 한 줄을 붙여 넣으면 자기 PC 의 Claude Code 가 D-Flow 에 연결되게 한다.

**Architecture:** D-Flow 서버가 킷(스킬 묶음)을 공개 라우트 `/api/kit/[file]` 로 내려 주고, 새 셸 스크립트 `connect.sh` 가 스킬 설치·`.env` 작성·훅 등록·점검을 한 번에 한다. 화면은 기존 서버 액션(`createAgentToken`·`listMyAgentTokens`)만 써서 키와 명령을 만들어 준다. `dflow.sh doctor` 는 기존 `/api/v1/agent/me` 응답으로 원인을 말해 준다.

**Tech Stack:** POSIX sh + jq + curl(스크립트), Next.js 15 App Router 라우트 핸들러·클라이언트 컴포넌트(React 19, Tailwind v4), vitest(셸은 `spawnSync` + 가짜 curl, 화면은 jsdom).

**Spec:** `docs/superpowers/specs/2026-12-15-agent-easy-connect-design.md` — 각 작업은 이 문서의 절 번호를 가리킨다. 구현자는 자기 작업이 가리키는 절을 먼저 읽는다.

## 진행 상황과 이어서 할 일 (2026-12-15 — 구현·리뷰·전체 확인 끝, 머지는 사람이 정한다)

> 이 절이 실행 기록이다. 작업 폴더 `.superpowers/sdd/…` 의 기록(ledger)·지시서·리뷰 자료는 git 에 올라가지 않는다. 다른 PC 에서는 이 절을 보고 이어 가고, 작업을 끝낼 때마다 이 절의 표와 아래 체크박스를 고친다.

### 어디까지 했나

| 작업 | 상태 | 커밋 |
|---|---|---|
| Task 1 — 스크립트가 `.env` 를 실행하지 않고 읽기, 오류 뒤 처방, 빈 목록 안내 | **끝** (리뷰 통과, 수정 1회) | `4dd0de0c`, `5ba57bf8` |
| Task 2 — `doctor` 가 원인을 말한다 | **끝** (리뷰 통과, 수정 1회 — 고른 키 판정을 `pick_token` 과 맞춤) | `f78b2ae9`, `ff6c5611` |
| Task 8 — 스킬 지시문에서 `.env` 소싱을 없앤다 | **끝** (리뷰 통과) | `92d2575f` |
| Task 3 — 서버가 킷을 내려 준다(`/api/kit/…`), `install.sh` | **끝** (리뷰 통과) | `df2bee8c` |
| Task 4 — 한 줄 연결 `connect.sh` | **끝** (리뷰 통과, 수정 1회 — settings.json 모드 보존·쓰기 실패 때 원본 보존·키 임시 파일을 git 디렉터리 안에·`--server` 줄바꿈 거부) | `938cc731`, `308a038c` |
| Task 5 — 화면(「내 PC 연결」, 토큰 기본값, 계정 추가 안내) | **끝** (리뷰 통과) | `1401de02` |
| Task 6 — 매뉴얼·킷 문서 | **끝** (리뷰 통과) | `bdcd7ee2` |
| Task 7 — 전체 확인 | **끝** (아래 「Task 7 에서 확인한 것」) | |
| 브랜치 전체 리뷰 → 수정 묶음 1회 → 재리뷰 | **끝** (치명 0·중요 2 를 고침, 재리뷰에서 전부 해결 확인) | `cc9fb10d`, `34fdf913`, `6fe70678` |

- 브랜치 `feat/agent-easy-connect` (`main` `42f7d4a2` 에서 분기). `main` 은 건드리지 않았다.
- 실행 순서: **2 → 8 → 3 → 4 → 5 → 6 → 7**. 2·8 은 같은 `dflow.sh` 를 고치고, 4 는 2·3 뒤, 6 은 4·5 뒤다.
- 구현 6개 작업과 전체 확인이 끝났다. 남은 것은 사람의 눈 확인과 `main` 머지·push 결정이다(아래 「전부 끝난 뒤 남는 일」).

### Task 7 에서 확인한 것 (`6fe70678` 기준)

- 타입 검사 통과, `npm run lint` 오류 0(경고 15건은 이 작업과 무관한 기존 파일), 전체 테스트 1,198 파일 / 16,468건 통과, `npm run build` 통과.
- 빌드의 `prebuild` 가 `kit-dist/` 세 파일을 만들고, 라우트 추적 파일(`.next/server/app/api/kit/[file]/route.js.nft.json`)에 그 세 파일이 실린다.
- `next start` 에 세션 없이: `VERSION`·`connect.sh`(`#!/bin/sh`, `kit/connect.sh` 와 바이트 동일)·`dflow-kit.tgz`(gzip, 150항목) 200, `install.sh`·`..%2Fpackage.json`·`VERSION.bak` 404, `/kit/connect.sh`(api 없이)는 로그인으로 307.
- 끝에서 끝까지(로컬 Supabase, 격리한 `HOME`, 빈 git 저장소, 실제 `curl … | sh`): 로컬 DB 에 시험 키 한 줄을 넣어(확인 뒤 삭제) 「연결 준비 완료」까지 갔고, 설치된 `dflow.sh` 의 `doctor --strict`·`list` 가 돈다. 틀린 키는 「연결 키가 틀렸거나 만료·폐기」로 1. 키가 둘인 `.env` 에서 같은 키로 다시 실행하면 `.env` 가 바이트 동일, 다른 키면 2 로 멈추고 `.env`·`HOME` 이 그대로다. 어느 출력에도 키의 비밀 부분이 없다.
- 화면: 진짜 사전·진짜 Modal 로 「내 PC 연결」 패널을 구동해 글자를 읽었다(열기·키 만들기·연결 확인 세 결과). 사전에 없는 키가 그대로 보이는 곳은 없다.
- **확인하지 못한 것**: 로그인한 실제 브라우저 화면의 눈 확인(패널 창 크기, 계정 화면 안내 문구 간격), Windows(Git Bash·WSL), jq 1.6 실행(이 PC 는 1.7.1), dash 에서 키 입력 중 Ctrl-C, GNU tar 의 HTML 판정, Vercel 빌드 이미지의 `sh`·`tar`, 자체 호스팅(standalone) 번들에 `kit-dist/` 가 실리는지.

### 다른 PC 에서 이어 하는 법

1. `git fetch origin && git switch feat/agent-easy-connect && npm install` (`npm install` 이 pre-push 훅을 건다). 이 PC 의 커밋이 push 됐는지 먼저 확인한다(작업 중에는 push 하지 않았다).
2. 남은 일은 아래 「전부 끝난 뒤 남는 일」뿐이다.

### 계획 본문과 다르게 정한 것 (본문보다 우선한다)

- **커밋**: 작업 브랜치에 작업마다 커밋한다. `main` 머지·push 는 사람이 정한다(Global Constraints 에 반영함).
- **설명뿐인 테스트**: 본문이 `/* … */` 설명뿐인 테스트는 그 설명대로 실제 단언을 쓴다. 단언 없는 테스트는 두지 않는다.
- **전체 테스트**: 구현자는 커밋 전에 `npm run test -- --maxWorkers=4`(약 90초)를 한 번 돌려도 된다. 빌드는 Task 7 에서 한다.
- **타입 검사**: 구현자는 커밋 전에 `NODE_OPTIONS=--max-old-space-size=4096 npx tsc --noEmit --incremental false -p tsconfig.json`(약 15초)도 돌린다. 테스트 파일도 `next build` 의 타입 검사 대상인데 vitest 는 타입을 보지 않는다. Task 1 의 테스트에 `spawnSync` 의 `env` 에 `NODE_ENV` 가 빠진 타입 오류가 있었고, 멈출 때 찾아 고쳤다(조정자가 직접 고친 한 줄이라 리뷰를 거치지 않았다).
- **Task 1 — 처방 줄**: 오류 뒤의 처방 한 줄은 터미널 여부와 무관하게 늘 찍고 `DFLOW_HINTS=0` 만 끈다. 빈 목록 안내만 "표준오류가 터미널일 때" 규칙을 따른다(`DFLOW_HINTS=1` 은 늘, `0` 은 절대). 계획의 오류 테스트가 비-터미널에서 처방을 기대해 본문끼리 부딪혔다.
- **Task 1 — 우선순위**: `heartbeat.sh` 도 환경이 `.env` 를 이긴다(키마다). 예전에는 `.env` 가 덮었다.
- **Task 1 — `.env` 값 규칙**(리뷰에서 추가): 따옴표 없는 값은 공백·탭 뒤의 `#` 부터 줄 끝까지를 주석으로 버린다(`KEY=값   # 설명`). 따옴표 값은 여는 따옴표와 다음 같은 따옴표 사이이고 그 뒤의 주석은 버린다. 닫는 따옴표 뒤에 다른 글자가 오면 따옴표 없는 규칙을 쓴다. 이스케이프(`\"`)는 다루지 않는다.
- **Task 5 — 표식**: `data-connect-create`(만들기 단추)·`data-connect-check`(연결 확인 단추)를 더한다. 테스트가 쓰는데 Interfaces 목록에 빠졌다.
- **모델**: 토큰을 다루는 셸 작업(1·2·4·8)의 구현·리뷰와 최종 전체 리뷰는 상위 모델, 3·5·6 은 중간 모델로 했다/한다.
- **범위 밖으로 둔 것**: `dflow.sh` 가 토큰을 `curl -H` 인자로 넘기는 것은 이 작업 이전부터의 구조다. 스펙의 금지는 사용자가 붙여 넣는 명령줄·출력·로그다. 후속 제안으로 남긴다(`curl -K -` 로 표준입력에 싣기).

### Task 2 를 구현할 때 지킬 결정

1. **기존 테스트가 고정한 줄은 글자 그대로 둔다**(`tests/skills/dflow-key-select.test.ts` 163~187행): `프로필 3: CCCCCCCCCCCC 인증 실패`(고르지 않은 프로필은 그 뒤에 아무 글자도 없다), `⚠ 토큰이 3개인데 DFLOW_AS 가 없습니다 — 첫 토큰을 씁니다(.env 에 DFLOW_AS=<prefix>).`, `⚠ DFLOW_AS=… 에 맞는 토큰이 없습니다 — dflow.sh profiles 의 prefix 를 적으세요.` 원인은 다음 줄에 덧붙인다. `dflow-env-reader`·`dflow-errors`·`dflow-team-kit`(F1) 테스트도 `doctor` 를 돌린다 — 그 테스트를 고쳐서 맞추지 않는다.
2. 실패한 프로필 줄: 401 은 `프로필 N: <prefix> 인증 실패`, 그 밖(네트워크·404·5xx)은 `프로필 N: <prefix> 확인 실패`. 고른 키면 끝에 ` [선택됨]`.
3. 키가 여럿이면 권한·프로젝트·실패 점검은 **고른 키에 대해서만 문제**(`  ✗ `)로 센다. 고르지 않은 키의 실패는 경고(`  ⚠ `)다. 키와 무관한 점검(프로젝트 ID·훅·폴더)은 한 번만 센다.
4. `DFLOW_AS` 가 어느 키와도 안 맞으면: 기존 `⚠ DFLOW_AS=…` 줄을 그대로 찍고 바로 아래에 문제 한 줄(고른 키가 없어 모든 명령이 멈춘다 + 할 일). 문제 1건으로 세고 그 `⚠` 줄을 경고로 또 세지 않는다. `⚠ 토큰이 N개인데…` 줄은 경고 1건이다.
5. 바인딩한 프로젝트 = `DFLOW_PROJECT_ID` + `DFLOW_PROJECT_MAP` 오른쪽의 모든 UUID(`claim` 이 쓰는 `ALLOWED_PROJECTS` 를 그대로 쓴다). 빠진 프로젝트마다 문제 한 줄 — 그 ID 앞 8자와 쓸 수 있는 프로젝트 이름들(없으면 없다고).
6. `/me` 응답에 `scopes` 나 `projects` 가 배열로 없으면(옛 서버) 문제로 단정하지 않고 "확인하지 못했다" 경고를 한 건씩 낸다. `token_expires_at` 이 없으면 만료 없음 — 경고하지 않는다.
7. 토큰 형식 점검(`dflow_pat_` 접두)은 키마다, 그 키로 서버를 부르기 전에 한다. 형식이 틀린 키는 값의 어느 부분도 찍지 않는다(예: `프로필 N: (형식이 틀린 키)`).
8. 종료 코드: `--strict` 없이는 지금처럼 0. `.env` 없음·토큰 없음·`DFLOW_API_BASE` 없음은 지금처럼 2(문구 유지). `--strict` 는 문제가 1건 이상이면 1. `doctor` 의 모르는 옵션은 2.
9. `doctor` 의 출력은 전부 표준출력이다. `doctor` 안에서는 `api_raw` 의 표준오류를 버려 같은 말이 두 번 나오지 않게 한다. `profiles` 명령이 죽은 키(auth)와 닿지 않는 서버(unreachable)를 이미 가르므로 그 방법을 먼저 본다.
10. 마지막 줄: 문제·경고가 모두 0 이면 정확히 `연결 준비 완료`, 아니면 정확히 `문제 N건 · 경고 M건`(N 이 0 이어도).
11. 계획의 테스트 스케치에 나오는 `iso(+60)` 은 테스트 안에 두는 도우미다(지금부터 그만큼 뒤 날짜의 ISO 문자열).

### 실행 중 조정자가 정한 것 (스펙·계획이 답하지 않은 자리)

- 연결 스크립트의 점검은 **방금 받은 킷의** `dflow.sh` 로 한다(저장소에 커밋된 옛 판이 거짓 「연결 준비 완료」를 내지 않게). 저장소의 `dflow.sh` 가 킷과 다르면 경고한다.
- 숨김 입력을 쓸 수 없으면(터미널·`stty` 없음) 키를 화면에 보이게 받지 않고 2 로 멈추며 `DFLOW_TOKEN` 으로 넘기는 법을 안내한다. 그렇게 넘긴 경우 끝에 `unset DFLOW_TOKEN` 을 하라고 찍는다.
- 키는 스킬 설치보다 먼저 받는다(틀리면 아무것도 남기지 않고 멈춘다).
- 고르지 않은 키는 인증 실패만 경고한다(권한·프로젝트는 보지 않는다).
- 키가 여럿인 `.env` 에 **다른** 새 키를 넣으려 하면 쓰기 전에 2 로 멈춘다(같은 키면 토큰 줄·`DFLOW_AS` 를 그대로 둔다). 어느 키를 대신하는지 스크립트가 알 길이 없어 덧붙이거나 갈아 끼우지 않는다.
- `DFLOW_AS`·`--as` 에 키 전체가 들어 있으면 값을 찍지 않는다(`dflow.sh env DFLOW_AS` 는 2).

### 미뤄 둔 작은 지적 (후속 과제 — 머지를 막지 않는다고 리뷰가 분류했다)

- `/dflow-team`: `DFLOW_AS` 에 키 전체가 들어 있으면 `dflow.sh env DFLOW_AS` 가 빈 값·2 라 지시문이 「DFLOW_AS 없음」 갈래로 가서 키를 자동으로 고른다 — 지시문에 「env 가 2 면 멈춘다」를 적거나 표식을 내게 한다.
- `dflow.sh env` 의 그 가림이 허용된 모든 키에 걸리고 문구는 `DFLOW_AS` 전용이다.
- `.env.local.example` 의 `DFLOW_KIT_DIST` 설명 「비우면」은 「없으면」이 맞다(빈 값은 기본값으로 물러서지 않는다).
- 훅 경고·매뉴얼 표의 괄호(심볼릭 링크·읽기 불가)가 실제 원인(파일 만들기·백업·쓰기 실패 포함)보다 좁다.
- 매뉴얼 「직접 설정하기」 4번: 이 방법은 훅을 등록하지 않아 끝 줄이 `문제 0건 · 경고 1건` 인데 「연결 준비 완료 가 나오면」이라고만 적혀 있다.
- 연결 스크립트의 키 세기는 쉼표 칸 단위다 — 공백으로 키 둘을 적은 `DFLOW_PATS` 는 하나로 본다.
- 킷 내려받기 `curl` 에 시간 제한이 없다(`--connect-timeout`·`--max-time`). `.gitignore` 판정은 `.env`·`/.env` 줄만 본다(`git check-ignore` 가 낫다). `--server http://`(localhost 가 아닌 곳)에 경고가 없다.
- `DFLOW_PROJECT_MAP` 이 있는 저장소는 패널이 만든 단일 프로젝트 키로 점검을 통과할 수 없다(계정 화면에서 여러 프로젝트 키를 만들라는 안내가 없다). `CLAUDE_CONFIG_DIR` 을 쓰는 사람은 훅이 다른 파일에 등록된다.
- `dflow-kit.tgz` 항목에 빌드한 계정 이름·uid 가 들어간다(자체 설치에서 공개 파일에 실린다).
- 스킬 문서(`.claude/skills/**`)에 저장소 밖 절대 경로나 `docs/superpowers` 가 들어가면 `prebuild` 가 실패해 배포가 멈춘다 — `CLAUDE.md` 에 한 줄 적어 둘 만하다.
- 터미널이 없는 환경에서는 `.env` 에 키가 이미 있어도 다시 실행이 2 로 멈춘다(빈 입력으로 유지하려면 터미널이 필요하다).
- 서버의 DB 가 죽어 있으면 `/api/v1/agent/me` 가 401 이라 점검이 「키가 틀렸다」고 말한다(이전부터의 동작).
- 이전부터 있던 것: `dflow.sh` 가 토큰을 `curl -H` 인자로 넘긴다(`curl -K -` 로 바꾸기), `dflow-export`·`dflow-wbs-nlevel` 지시문이 PAT 를 직접 쓴다.
- 테스트 빈틈: Task 1 의 소문자 키 거부·"환경이 이긴다", doctor 의 403·기타 4xx·`scopes:[]`, 다시 쓴 지시문 줄의 회귀, 연결 스크립트의 심볼릭 링크·`TMPDIR`·`stty -echo` 만 실패. 가짜 curl 틀이 여러 테스트 파일에 거의 같은 꼴로 있다.
- 화면: 만드는 중에 창을 닫으면 키가 서버에만 생긴다(이름 하나가 남는다), 이름 제안이 오기 전에 만들기를 누르면 「이미 있는 이름」이 나올 수 있다, `latestSeenKey` 가 만료된 키를 뺀다.

### 전부 끝난 뒤 남는 일

1. **눈 확인**: `npm run dev` 로 로그인해 에이전트 화면의 「내 PC 연결」 창과 계정 화면의 토큰 안내 문구를 본다(UI 위험 파일은 건드리지 않았다).
2. **`main` 머지와 push 는 사람이 정한다** — `main` push 가 곧 운영 배포다. 이 작업에는 마이그레이션이 없다. 배포 뒤 `https://d-flow-eight.vercel.app/api/kit/VERSION` 의 `source: d-flow <sha>` 가 배포 커밋과 같은지(= `prebuild` 가 Vercel 에서 돌았는지) 보고 `npm run smoke:prod` 를 돌린다.
3. **실제 PC 에서 한 줄 연결을 직접 해 본다.** 자동으로 확인하지 못하는 것: Windows(Git Bash·WSL), 자체 호스팅(standalone) 번들에 `kit-dist/` 가 들어가는지.
4. 킷을 이미 쓰는 저장소는 **킷을 다시 설치**해야 이번 변경(과 `42f7d4a2` 의 인수인계 수정)이 들어간다.

## Global Constraints

- 화면 문구는 한국어로 `src/lib/i18n/dict/*` 에만 둔다. 영어 사전·다크 테마를 만들지 않는다.
- **토큰은 출력·명령줄 인자·파일 이름·로그 어디에도 나오지 않는다.** 셸에서는 변수 확장으로만 다룬다.
- 셸 스크립트는 POSIX sh — `sh -n` 과 `dash -n` 을 통과해야 한다(`tests/skills/shell-syntax.test.ts`). bash 전용 문법(`[[`, 배열, `local`) 금지. jq 는 1.6 에서 도는 문법만.
- 인증 미들웨어(`src/middleware.ts`)와 UI 위험 파일(`src/app/globals.css`, 레이아웃, `src/components/app/*`)을 건드리지 않는다.
- 권한 가드·RLS·서버의 스코프 규칙을 바꾸지 않는다. 마이그레이션을 만들지 않는다.
- `dflow.sh doctor` 의 기존 출력 줄(`base: …`, `프로필 N: …`)과 종료 코드 규약(0·2·3·4·5·6·7·10)을 유지한다.
- `.claude/skills/**` 와 `kit/**` 의 `.md`·`.sh` 에 저장소 밖 절대경로(`/Users/`, `/home/`, `~/project/`)나 `docs/superpowers` 를 적지 않는다(`scripts/kit-build.sh` 가 빌드를 실패시킨다).
- 작업 브랜치 `feat/agent-easy-connect` 에서 작업마다 커밋한다. **`main` 에 커밋·머지·push 하지 않는다**(사람이 정한다). 커밋은 파일 이름을 하나씩 적어 stage 한다(`git add -A`·`git add .` 금지). 메시지는 한국어로 "무엇"보다 "왜". 각 작업 Step 의 "보고"는 커밋한 뒤에 한다.
- 구현자는 자기 작업의 테스트 파일만 돌린다(`npx vitest run <파일>`). 전체 스위트·빌드는 Task 7 에서 조정자가 돌린다. 다른 작업의 파일을 고치지 않는다.
- 실제 홈(`~/.dflow`, `~/.claude`)과 운영 서버를 건드리지 않는다. 셸 테스트는 격리한 `HOME` 과 가짜 curl 을 쓴다(본보기: `tests/skills/dflow-handoff-spec.test.ts`).

## Review Focus

테스트가 없으면 실제 사용자 PC 에서 가장 먼저 깨질 것 다섯. 각 줄의 테스트는 표시한 작업에 들어 있다.

1. **저장소 경로에 공백·한글이 있다**(`/Users/me/내 작업/mes repo`) — 설치·`.env`·점검이 그대로 된다. → Task 4
2. **`.env` 가 Windows 편집기로 저장됐다**(BOM + CRLF) — 첫 줄의 `DFLOW_API_BASE` 가 읽힌다. → Task 1
3. **붙여 넣은 키 앞뒤에 공백·줄바꿈·따옴표가 붙었다** — 다듬어 쓰고, 형식이 틀리면 키를 화면에 찍지 않고 알린다. → Task 4
4. **서버 주소 끝에 `/` 가 붙었다**(`--server https://host/`) — `//api/…` 로 부르지 않는다. → Task 4
5. **`stty` 가 없는 터미널**(일부 Windows 환경)에서 `DFLOW_TOKEN` 으로 키를 주면 그대로 된다. → Task 4

---

### Task 1: 스크립트가 `.env` 를 실행하지 않고 읽고, 오류가 다음 할 일을 말한다 (스펙 §10.1, P10·P12~P15)

**Files:**
- Modify: `.claude/skills/dflow-work/scripts/dflow.sh` — `.env` 로드(55~59행), `base()`, `tokens()`·`pick_token` 의 토큰 없음 경로, `api_raw`, `cmd_list`, `resolve_ref` 호출부 여섯 곳(239·324·341·367·423·454행)
- Modify: `.claude/skills/dflow-poll/scripts/poll.sh:81`, `kit/hooks/heartbeat.sh:82`
- Test: Create `tests/skills/dflow-env-reader.test.ts`, `tests/skills/dflow-errors.test.ts`

**Interfaces:**
- Produces: 셸 함수 `load_dflow_env <파일>` — 세 스크립트에 **같은 글자로** 둔다. 앞뒤를 `# >>> load_dflow_env` / `# <<< load_dflow_env` 주석 줄로 감싼다(동일성 테스트가 이 사이를 비교한다).
- Produces: 환경변수 `DFLOW_HINTS` — `1` 이면 안내를 항상, `0` 이면 절대 찍지 않는다. 없으면 표준오류가 터미널일 때만.
- 종료 코드는 그대로다.

`load_dflow_env` 의 규칙(이 밖의 줄은 **읽지도 실행하지도 않는다**):
- 맨 앞 BOM 과 줄 끝 CR 을 뗀다. 빈 줄·`#` 주석은 건너뛴다.
- `KEY=값`, `export KEY=값` 만 받는다. `=` 양옆 공백을 허용한다. KEY 는 `DFLOW_` 로 시작하고 `[A-Z0-9_]` 만.
- 값의 앞뒤 공백을 떼고, 양끝이 같은 따옴표(`"…"` 또는 `'…'`)면 한 쌍만 벗긴다. 값 안의 `$`·백틱·`;` 는 글자 그대로다.
- 환경에 이미 값이 있는 KEY 는 덮지 않는다. **키마다** 판단한다(지금은 토큰이 환경에 있으면 파일 전체를 건너뛴다 — 그 조건을 없앤다). 읽은 값은 export 한다.

- [x] **Step 1: `tests/skills/dflow-env-reader.test.ts` 를 쓴다**

틀은 `tests/skills/dflow-handoff-spec.test.ts` 의 `setupRepo`(임시 폴더·가짜 curl·격리 HOME)를 따른다. 가짜 curl 은 받은 인자를 `<tmp>/curl.log` 에 한 줄로 남기고(`Authorization` 헤더 포함), `/api/v1/agent/me` 에 `{"ok":true,"contract_version":"2.5","user_email":"me@x.test","token_name":"맥북","scopes":["work:read","work:claim"],"projects":[]}`, `/api/v1/agent/work/mine` 에 `FAKE_MINE` 환경변수의 본문을 준다.

```ts
const TOKEN = `dflow_pat_AAAAAAAAAAAA_${'x'.repeat(24)}`
const P = '11111111-1111-4111-8111-111111111111', Q = '22222222-2222-4222-8222-222222222222'

it('DFLOW_ 줄만 읽고 다른 줄은 실행하지 않는다', () => {
  writeEnv(['APP_NAME=My Portal App', 'EVIL=$(touch PWNED)', '`touch PWNED2`', '# 주석',
    'export DFLOW_API_BASE="https://x.test/"', `DFLOW_PATS = '${TOKEN}'`].join('\n'))
  const r = run(['doctor'])
  expect(r.stderr).not.toMatch(/command not found/)
  expect(existsSync(join(repo, 'PWNED'))).toBe(false)
  expect(existsSync(join(repo, 'PWNED2'))).toBe(false)
  expect(r.stdout).toContain('base: https://x.test')
  expect(readFileSync(curlLog, 'utf8')).toContain(`Bearer ${TOKEN}`)
})
it('BOM 과 CRLF 로 저장된 .env 도 첫 줄부터 읽는다', () => {
  writeEnv(`﻿DFLOW_API_BASE=https://x.test\r\nDFLOW_PATS=${TOKEN}\r\n`)
  expect(run(['doctor']).stdout).toContain('base: https://x.test')
})
it('토큰 줄에 Bearer·공백이 섞여도 토큰이 화면에 찍히지 않는다', () => {
  writeEnv(`DFLOW_API_BASE=https://x.test\nDFLOW_PATS= Bearer ${TOKEN}\n`)
  const r = run(['doctor'])
  expect(r.stdout + r.stderr).not.toContain('x'.repeat(24))
})
it('환경에 토큰이 있어도 .env 의 프로젝트 ID 는 읽는다', () => {
  writeEnv(`DFLOW_API_BASE=https://x.test\nDFLOW_PATS=dflow_pat_BBBBBBBBBBBB_${'y'.repeat(24)}\nDFLOW_PROJECT_ID=${P}\n`)
  const mine = { claimed: [], assigned: [], available: [
    { id: 'aaaaaaaa-0000-4000-8000-000000000001', project_id: P, status: 'ready', priority: 1, item: { name: '내 것' } },
    { id: 'bbbbbbbb-0000-4000-8000-000000000002', project_id: Q, status: 'ready', priority: 1, item: { name: '남의 것' } }] }
  const r = run(['list'], { DFLOW_PATS: TOKEN, FAKE_MINE: JSON.stringify(mine) })
  expect(readFileSync(curlLog, 'utf8')).toContain(`Bearer ${TOKEN}`)     // 환경의 토큰이 이긴다
  expect(r.stdout).toContain('내 것'); expect(r.stdout).not.toContain('남의 것')   // .env 의 프로젝트로 거른다
})
it('세 스크립트의 load_dflow_env 는 글자까지 같다', () => {
  const block = (f: string) => readFileSync(join(ROOT, f), 'utf8').split('# >>> load_dflow_env')[1]?.split('# <<< load_dflow_env')[0]
  const a = block('.claude/skills/dflow-work/scripts/dflow.sh')
  expect(a).toBeTruthy()
  expect(block('.claude/skills/dflow-poll/scripts/poll.sh')).toBe(a)
  expect(block('kit/hooks/heartbeat.sh')).toBe(a)
})
it('heartbeat 훅도 앱용 .env 줄을 실행하지 않는다', () => { /* tests/skills/heartbeat-hook.test.ts 의 실행 틀로 훅을 한 번 돌린다:
  위 첫 테스트의 .env, agent/ 브랜치, 진행 중 state.json → PWNED 없음 · stderr 에 command not found 없음 · curl.log 에 `Bearer ${TOKEN}` */ })
```

`poll.sh` 는 같은 입력으로 한 번 돌릴 실행 틀이 `tests/skills/dflow-team.test.ts` 에 있으면 그것으로 같은 단언을 더한다. 없으면 동일성 테스트와 "`set -a; .` 가 세 스크립트 어디에도 없다" 단언으로 갈음한다.

- [x] **Step 2: 돌려서 실패를 본다** — `npx vitest run tests/skills/dflow-env-reader.test.ts` → 전부 FAIL(첫 테스트는 `command not found`, 동일성 테스트는 표식 없음).

- [x] **Step 3: `load_dflow_env` 를 세 스크립트에 넣고 기존 `set -a; . 파일; set +a` 를 바꾼다.** `dflow.sh` 는 "토큰이 환경에 없을 때만"이라는 바깥 조건을 없애고 파일이 있으면 늘 부른다. `heartbeat.sh` 는 지금처럼 어떤 실패에도 조용히 `exit 0` 한다.

- [x] **Step 4: 통과를 본다** — 같은 명령 → PASS. `npx vitest run tests/skills/heartbeat-hook.test.ts tests/skills/dflow-team-kit.test.ts tests/skills/shell-syntax.test.ts` 도 PASS.

- [x] **Step 5: `tests/skills/dflow-errors.test.ts` 를 쓴다**

가짜 curl 은 `FAKE_CODE`·`FAKE_BODY` 로 응답하고, `FAKE_CURL_EXIT` 가 있으면 그 코드로 죽는다. `.env` 는 `DFLOW_API_BASE=https://x.test` + 토큰 + `DFLOW_PROJECT_ID`.

```ts
it.each([
  [401, '{"error":"인증이 필요합니다.","code":"unauthorized"}', 3, /연결 키.*(만료|폐기)/],
  [403, '{"error":"이 작업에는 work:read 스코프가 필요합니다.","code":"insufficient_scope"}', 5, /두 권한/],
  [403, '{"error":"그 프로젝트의 멤버 이상만 실행할 수 있습니다.","code":"forbidden_role"}', 5, /멤버 권한/],
  [404, '{"error":"Not Found"}', 7, /주소.*에이전트 기능/],
])('HTTP %i %s → 서버 본문 뒤에 처방 한 줄', (code, body, exit, hint) => {
  const r = run(['me'], { FAKE_CODE: String(code), FAKE_BODY: body })
  expect(r.status).toBe(exit)
  expect(r.stderr).toContain(body)
  expect(r.stderr).toMatch(hint)
})
it('서버에 닿지 않으면 시도한 주소를 말한다', () => {
  const r = run(['me'], { FAKE_CURL_EXIT: '7' })
  expect(r.status).toBe(6); expect(r.stderr).toContain('https://x.test')
})
it('참조를 풀지 못하면 서버를 부르지 않고 끝난다', () => {
  const r = run(['show', 'zzzzzzzz'])
  expect(r.status).toBe(2); expect(existsSync(curlLog) ? readFileSync(curlLog, 'utf8') : '').toBe('')
})
it('토큰이 없으면 그 한 줄만 찍는다', () => {
  writeEnv('DFLOW_API_BASE=https://x.test\n')
  const r = run(['list'])
  expect(r.status).toBe(2)
  expect(r.stderr.trim().split('\n')).toHaveLength(1)
  expect(r.stderr).toContain('DFLOW_PATS'); expect(r.stderr).not.toContain('DFLOW_AS')
})
it('.env 가 없으면 그 사실과 폴더를 말한다', () => {
  rmSync(join(repo, '.env'))
  const r = run(['doctor'])
  expect(r.status).toBe(2); expect(r.stderr).toContain('.env 가 없습니다'); expect(r.stderr).toContain(repo)
})
it('목록이 비면 표준출력은 비우고, 안내는 표준오류로만 낸다', () => {
  const empty = JSON.stringify({ claimed: [], assigned: [], available: [] })
  const on = run(['list'], { FAKE_MINE: empty, DFLOW_HINTS: '1' })
  expect(on.status).toBe(0); expect(on.stdout).toBe('')
  expect(on.stderr).toMatch(/위임/); expect(on.stderr).toMatch(/doctor/)
  expect(run(['list'], { FAKE_MINE: empty, DFLOW_HINTS: '0' }).stderr).toBe('')
  expect(run(['list'], { FAKE_MINE: empty }).stderr).toBe('')          // 터미널이 아니면 조용하다(다른 스크립트가 읽는다)
})
```

- [x] **Step 6: 실패를 본다** — `npx vitest run tests/skills/dflow-errors.test.ts` → FAIL.

- [x] **Step 7: 고친다.** `api_raw` 는 본문을 찍은 뒤 처방 한 줄을 표준오류에 더한다(스펙 §10.1 의 다섯 경우). 네트워크 실패 문구에 `$_base` 를 넣는다. `resolve_ref` 호출부 여섯 곳에 `|| exit $?`. 토큰 없음은 `tokens()` 의 한 줄로 끝낸다. `.env` 없음은 `base()`·`tokens()` 가 죽기 전에 `${DFLOW_ENV_FILE:-./.env}` 가 없는지 보고 "현재 폴더에 .env 가 없습니다(<절대경로>) — 저장소 최상위에서 실행하거나, 에이전트 화면의 「내 PC 연결」 명령을 실행하세요"를 낸다. `cmd_list` 는 걸러 낸 결과가 0건이면 `DFLOW_HINTS` 규칙에 따라 안내한다.

- [x] **Step 8: 통과를 본다** — 두 새 파일과 `npx vitest run tests/skills/` 전체 PASS.

- [x] **Step 9: 보고** — 바꾼 파일, 테스트 결과, 스펙과 다르게 한 점.

---

### Task 2: `doctor` 가 원인을 말한다 (스펙 §6.3, P8·P11) — Task 1 뒤에 한다(같은 파일)

**Files:**
- Modify: `.claude/skills/dflow-work/scripts/dflow.sh` — `cmd_doctor`, `usage` 의 doctor 줄
- Test: Create `tests/skills/dflow-doctor.test.ts`

**Interfaces:**
- Consumes: Task 1 의 `load_dflow_env`, 가짜 curl 틀.
- Produces: `dflow.sh doctor [--strict]`. 출력은 표준출력. 기존 줄 유지 + 문제 줄은 `  ✗ ` 로, 경고 줄은 `  ⚠ ` 로 시작. 마지막 줄은 `연결 준비 완료` 또는 `문제 N건 · 경고 M건`. 종료 코드: 기본 0(호환), `--strict` 면 문제가 1건 이상일 때 1.
- `/api/v1/agent/me` 응답에서 읽는 칸: `contract_version`, `user_email`, `token_name`, `scopes`(문자열 배열), `token_expires_at`(ISO), `projects`(`[{id,name,role}]` — 조회 전용·기능 꺼짐·키 허용 범위 밖인 프로젝트는 애초에 없다).

| 점검 | 분류 | 찍는 말에 꼭 들어갈 낱말 |
|---|---|---|
| 서버에 닿지 않음(curl 실패·5xx) | 문제 | `서버에 닿지 않습니다`, 시도한 주소 |
| 401 | 문제 | `연결 키`, `만료`, `내 PC 연결` |
| 404 | 문제 | `주소`, `D-Flow` |
| 토큰이 `dflow_pat_` 로 시작하지 않음(서버를 부르기 전) | 문제 | `dflow_pat_` — 토큰 값은 찍지 않는다 |
| `scopes` 에 `work:claim`(또는 옛 `work:report`) 없음 | 문제 | `착수`, `내 PC 연결` |
| `scopes` 에 `work:read` 없음 | 문제 | `조회`, `내 PC 연결` |
| `DFLOW_PROJECT_ID` 없음(`DFLOW_PROJECT_MAP` 도 없음) | 문제 | `DFLOW_PROJECT_ID 가 없습니다` |
| 바인딩한 프로젝트가 `projects` 에 없음 | 문제 | `조회`, `멤버 권한`, `에이전트 기능`, `허용 프로젝트`, 그리고 쓸 수 있는 프로젝트 이름들 |
| `token_expires_at` 이 7일 안 | 경고 | `만료` |
| `$HOME/.dflow/hooks/heartbeat.sh` 가 실행 파일이 아니거나 `$HOME/.claude/settings.json` 에 `heartbeat.sh` 가 없음 | 경고 | `실시간`, `연결 명령` |
| 현재 폴더가 git 저장소 최상위가 아니거나 `.claude/skills/dflow-work` 가 없음 | 경고 | `저장소 최상위` |
| 계약 major 불일치(기존) | 경고 | 기존 문구 + `--update-skills` |

- [x] **Step 1: `tests/skills/dflow-doctor.test.ts` 를 쓴다** (가짜 curl·격리 HOME. 기본 상태: `.env` 세 키, 저장소 최상위, 스킬 폴더·훅·settings.json 모두 있음)

```ts
const ME = (over = {}) => JSON.stringify({ ok: true, contract_version: '2.5', user_email: 'me@x.test', token_name: '맥북',
  scopes: ['work:read', 'work:claim'], token_expires_at: iso(+60), projects: [{ id: P, name: 'MES 재구축', role: 'member' }], ...over })

it('다 맞으면 기존 줄을 유지하고 「연결 준비 완료」로 끝난다', () => {
  const r = run(['doctor', '--strict'], { FAKE_BODY: ME() })
  expect(r.status).toBe(0)
  expect(r.stdout).toContain('base: https://x.test')
  expect(r.stdout).toMatch(/^프로필 1: AAAAAAAAAAAA 맥북 me@x\.test \(계약 2\.5, 프로젝트 1\) \[선택됨\]$/m)
  expect(r.stdout.trim().split('\n').at(-1)).toBe('연결 준비 완료')
})
it.each([
  ['착수 권한이 없는 키', { scopes: ['work:read'] }, [/착수/, /내 PC 연결/]],
  ['조회 권한이 없는 키', { scopes: ['work:claim'] }, [/조회/, /내 PC 연결/]],
  ['프로젝트에 접근할 수 없음', { projects: [{ id: Q, name: '다른 프로젝트', role: 'member' }] },
    [/멤버 권한/, /에이전트 기능/, /허용 프로젝트/, /다른 프로젝트/]],
])('%s → 문제로 세고 --strict 는 1', (_n, over, hints) => {
  const strict = run(['doctor', '--strict'], { FAKE_BODY: ME(over) })
  expect(strict.status).toBe(1)
  for (const h of hints) expect(strict.stdout).toMatch(h)
  expect(strict.stdout.trim().split('\n').at(-1)).toMatch(/^문제 1건 · 경고 0건$/)
  expect(run(['doctor'], { FAKE_BODY: ME(over) }).status).toBe(0)       // --strict 없이는 지금처럼 0
})
it('옛 work:report 는 착수 권한으로 친다', () => {
  expect(run(['doctor', '--strict'], { FAKE_BODY: ME({ scopes: ['work:read', 'work:report'] }) }).status).toBe(0)
})
it.each([
  ['401', { FAKE_CODE: '401', FAKE_BODY: '{"error":"인증이 필요합니다.","code":"unauthorized"}' }, [/연결 키/, /만료/]],
  ['404', { FAKE_CODE: '404', FAKE_BODY: '{"error":"Not Found"}' }, [/주소/]],
  ['네트워크', { FAKE_CURL_EXIT: '7' }, [/서버에 닿지 않습니다/, /https:\/\/x\.test/]],
])('%s 는 서로 다른 말로 알린다', (_n, env, hints) => {
  const r = run(['doctor', '--strict'], env)
  expect(r.status).toBe(1)
  for (const h of hints) expect(r.stdout).toMatch(h)
  expect(r.stdout).not.toMatch(/닿지 않습니다[\s\S]*연결 키가 틀렸/)            // 한 가지 원인만 말한다
})
it('형식이 틀린 토큰은 서버를 부르지 않고, 값을 찍지 않고 알린다', () => {
  writeEnv(`DFLOW_API_BASE=https://x.test\nDFLOW_PATS=Bearer ${TOKEN}\nDFLOW_PROJECT_ID=${P}\n`)
  const r = run(['doctor', '--strict'])
  expect(r.status).toBe(1); expect(r.stdout).toContain('dflow_pat_')
  expect(r.stdout + r.stderr).not.toContain('x'.repeat(24))
  expect(existsSync(curlLog)).toBe(false)
})
it('프로젝트 ID 가 없으면 문제다', () => { /* .env 에서 DFLOW_PROJECT_ID 를 뺀다 → status 1, 'DFLOW_PROJECT_ID 가 없습니다' */ })
it('경고만 있으면 --strict 도 0 이다', () => {
  rmSync(join(home, '.claude/settings.json'))
  const r = run(['doctor', '--strict'], { FAKE_BODY: ME({ token_expires_at: iso(+3) }) })
  expect(r.status).toBe(0)
  expect(r.stdout).toMatch(/실시간/); expect(r.stdout).toMatch(/만료/)
  expect(r.stdout.trim().split('\n').at(-1)).toBe('문제 0건 · 경고 2건')
})
```

- [x] **Step 2: 실패를 본다** — `npx vitest run tests/skills/dflow-doctor.test.ts` → FAIL.
- [x] **Step 3: `cmd_doctor` 를 고친다.** `api_raw` 는 실패하면 `exit` 하므로 doctor 는 서브셸에서 부르고 종료 코드(3·6·7)로 원인을 가른다(처방 줄이 두 번 나오지 않게 doctor 안에서는 `api_raw` 의 표준오류를 버리고 doctor 의 말만 찍는다). 토큰이 여럿이면 프로필마다 점검하되 프로젝트·권한 점검은 고른 토큰(`[선택됨]`)으로만 센다. 날짜 비교는 `date -u +%s` 와 jq 의 `fromdateiso8601`(소수 초는 잘라 낸다)로 한다.
- [x] **Step 4: 통과를 본다** — 새 파일과 `tests/skills/dflow-team-kit.test.ts`(F1 doctor 테스트) PASS.
- [x] **Step 5: 보고.**

---

### Task 3: 킷을 서버가 내려 준다 (스펙 §6.1, P7·P16·P17) — Task 1·2 와 파일이 겹치지 않는다

**Files:**
- Modify: `kit/install.sh`, `scripts/kit-build.sh`, `package.json`(`prebuild`·`predev`), `.gitignore`, `next.config.ts`(`outputFileTracingIncludes`), `tests/gates/manifest.ts`
- Create: `scripts/kit-pack.mjs`, `src/app/api/kit/[file]/route.ts`
- Test: Create `tests/skills/kit-pack.test.ts`, `tests/api/kit-route.test.ts`; Modify `tests/skills/dflow-team-kit.test.ts`(install.sh 문구가 바뀌어 깨지는 단언만)

**Interfaces:**
- Produces: `scripts/kit-build.sh <출력 폴더>` — `connect.sh` 를 킷 최상위에 싣는다(Task 4 가 만들기 전에는 파일이 없으면 건너뛴다 — Task 4 가 끝나면 필수로 바꾼다). VERSION 첫 줄 `source: d-flow <값>` 의 값은 `DFLOW_KIT_SOURCE` → `git rev-parse --short HEAD` → `unknown` 순.
- Produces: `node scripts/kit-pack.mjs [--soft]` — 출력 폴더는 `DFLOW_KIT_DIST`(없으면 `<저장소>/kit-dist`). 만드는 파일: `dflow-kit.tgz`(풀면 최상위에 `install.sh`·`skills/`·`hooks/`·`VERSION` 이 바로 나온다 — 감싸는 폴더 없음), `connect.sh`(있을 때), `VERSION`. 실패하면 종료 코드 1. `--soft` 면 경고를 찍고 0. `DFLOW_KIT_SKIP=1` 이면 아무것도 하지 않고 0. `VERCEL_GIT_COMMIT_SHA` 가 있으면 앞 8자를 `DFLOW_KIT_SOURCE` 로 넘긴다.
- Produces: `GET /api/kit/[file]` — 허용 이름과 `Content-Type`: `connect.sh` → `text/x-shellscript; charset=utf-8`, `dflow-kit.tgz` → `application/gzip`, `VERSION` → `text/plain; charset=utf-8`. 모두 `Cache-Control: no-store`. 그 밖의 이름 → 404 `{"error":"Not Found"}`. 허용 이름인데 파일이 없으면 404 `{"error":"이 서버에는 킷이 없습니다.","code":"kit_unavailable"}` + `console.error`. 파일은 `process.env.DFLOW_KIT_DIST ?? path.join(process.cwd(), 'kit-dist')` 에서 읽는다. `export const dynamic = 'force-dynamic'`. 인증·DB 없음.
- Produces: `kit/install.sh <대상 리포> [--hooks]` — `--hooks` 를 어느 자리에 써도 받는다. 필수 명령은 `git curl jq`, `gh`·`node` 는 없으면 `경고:` 한 줄씩(무엇에 필요한지)만 찍고 계속한다.

- [x] **Step 1: `tests/skills/kit-pack.test.ts`**

```ts
it('kit-build.sh 는 git 없이도 VERSION 을 쓴다', () => {
  const r = spawnSync('sh', ['scripts/kit-build.sh', out], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, DFLOW_KIT_SOURCE: 'abc12345' } })
  expect(r.status, r.stderr).toBe(0)
  expect(readFileSync(join(out, 'VERSION'), 'utf8')).toMatch(/^source: d-flow abc12345$/m)
})
it('kit-pack 은 풀면 바로 쓸 수 있는 묶음과 VERSION 을 만든다', () => {
  const r = spawnSync('node', ['scripts/kit-pack.mjs'], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, DFLOW_KIT_DIST: dist, VERCEL_GIT_COMMIT_SHA: 'deadbeefcafe0000' } })
  expect(r.status, r.stderr).toBe(0)
  const names = spawnSync('tar', ['tzf', join(dist, 'dflow-kit.tgz')], { encoding: 'utf8' }).stdout.split('\n').map(s => s.replace(/^\.\//, ''))
  for (const f of ['install.sh', 'VERSION', 'hooks/heartbeat.sh', 'skills/dflow-work/scripts/dflow.sh']) expect(names).toContain(f)
  expect(readFileSync(join(dist, 'VERSION'), 'utf8')).toContain('d-flow deadbeef')
})
it('묶기에 실패하면 빌드를 실패시키고, --soft 와 DFLOW_KIT_SKIP 만 넘어간다', () => {
  const env = { ...process.env, DFLOW_KIT_DIST: dist, PATH: binWithoutTar }   // node·sh 만 있는 PATH
  expect(spawnSync('node', ['scripts/kit-pack.mjs'], { cwd: ROOT, env }).status).toBe(1)
  expect(spawnSync('node', ['scripts/kit-pack.mjs', '--soft'], { cwd: ROOT, env }).status).toBe(0)
  expect(spawnSync('node', ['scripts/kit-pack.mjs'], { cwd: ROOT, env: { ...env, DFLOW_KIT_SKIP: '1' } }).status).toBe(0)
})
it('install.sh 는 --hooks 를 앞에 써도 받고, gh·node 가 없어도 설치한다', () => {
  // PATH = git·curl·jq 등 기본 명령만 심링크한 폴더(gh·node 없음), HOME 격리, 대상 = 빈 git 저장소
  const r = spawnSync('sh', [join(out, 'install.sh'), '--hooks', target], { encoding: 'utf8', env })
  expect(r.status, r.stderr).toBe(0)
  expect(existsSync(join(target, '.claude/skills/dflow-work/scripts/dflow.sh'))).toBe(true)
  expect(existsSync(join(home, '.dflow/hooks/heartbeat.sh'))).toBe(true)
  expect(r.stdout + r.stderr).toMatch(/경고:.*gh/); expect(r.stdout + r.stderr).toMatch(/경고:.*node/)
})
it('package.json 은 빌드 앞에 킷을 묶는다', () => {
  const s = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).scripts
  expect(s.prebuild).toBe('node scripts/kit-pack.mjs')
  expect(s.predev).toBe('node scripts/check-env-target.mjs && node scripts/kit-pack.mjs --soft')
})
```

- [x] **Step 2: `tests/api/kit-route.test.ts`** (`@vitest-environment node`. `DFLOW_KIT_DIST` 를 임시 폴더로 두고 `connect.sh`=`#!/bin/sh\necho hi\n`, `dflow-kit.tgz`=gzip 매직 `1f 8b` 로 시작하는 바이트, `VERSION`=`source: d-flow test\n` 를 둔다)

```ts
const call = (file: string) => GET(new Request(`https://x.test/api/kit/${file}`), { params: Promise.resolve({ file }) })
it.each([
  ['connect.sh', 'text/x-shellscript; charset=utf-8'], ['dflow-kit.tgz', 'application/gzip'], ['VERSION', 'text/plain; charset=utf-8'],
])('%s 를 세션 없이 내려 준다', async (file, type) => {
  const res = await call(file)
  expect(res.status).toBe(200)
  expect(res.headers.get('content-type')).toBe(type)
  expect(res.headers.get('cache-control')).toBe('no-store')
  expect(Buffer.from(await res.arrayBuffer())).toEqual(readFileSync(join(dist, file)))
})
it.each(['install.sh', '..%2Fpackage.json', '../package.json', 'VERSION.bak', ''])('허용하지 않은 이름 %j 는 404', async (file) => {
  expect((await call(file)).status).toBe(404)
})
it('파일이 없으면 빈 응답이 아니라 404 와 사유를 준다', async () => {
  rmSync(join(dist, 'dflow-kit.tgz'))
  const res = await call('dflow-kit.tgz')
  expect(res.status).toBe(404); expect(await res.json()).toEqual({ error: '이 서버에는 킷이 없습니다.', code: 'kit_unavailable' })
})
```

- [x] **Step 3: 실패를 본다** — 두 파일 FAIL.
- [x] **Step 4: 구현한다.**
  - `tests/gates/manifest.ts`: `[`${R('kit/[file]')}#GET`]: nul('public', '에이전트 킷 내려받기 — 무인증(연결 명령이 로그인 없이 받는다). 허용 이름 셋만, 빌드 때 묶은 정적 파일을 그대로 준다. 표·RPC 를 읽지 않는다')` 와 `CORE_ROUTE_ALLOW` 의 `'/api/kit/[file]': '운영 — 에이전트 킷 내려받기(무인증, 정적 파일)'`.
  - `next.config.ts`: `outputFileTracingIncludes` 에 `"/api/kit/[file]": ["./kit-dist/**"]`.
  - `.gitignore`: `/kit-dist/`.
  - `kit/install.sh` 끝의 "다음 단계" 안내를 이렇게 바꾼다(첫 줄 `설치 완료: … dflow-team …` 은 그대로 — 테스트가 본다): ① D-Flow 웹 → 우상단 계정 → 「개인 액세스 토큰(PAT)」에서 발급(조회·claim 두 칸 모두) ② `<대상>/.env` 에 `DFLOW_API_BASE`·`DFLOW_PATS`·`DFLOW_PROJECT_ID` ③ `cd <대상> && sh .claude/skills/dflow-work/scripts/dflow.sh doctor` ④ Claude Code 를 그 폴더에서 열고 `/dflow-work` ⑤ 한 줄로 하려면: 프로젝트의 에이전트 화면 「내 PC 연결」의 명령.
- [x] **Step 5: 통과를 본다** — 두 새 파일, `tests/skills/dflow-team-kit.test.ts`, `tests/gates/`(열거 게이트가 새 라우트를 본다), `tests/skills/api-paths-frozen.test.ts` PASS. `node scripts/kit-pack.mjs && ls kit-dist` 로 실제 저장소에서도 만들어지는지 본 뒤 `kit-dist/` 는 그대로 둔다(gitignore).
- [x] **Step 6: 보고.**

---

### Task 4: 연결 스크립트 `connect.sh` (스펙 §6.2) — Task 2·3 뒤에 한다

**Files:**
- Create: `kit/connect.sh`
- Modify: `scripts/kit-build.sh`(`connect.sh` 를 필수로), `scripts/kit-pack.mjs`(`connect.sh` 를 `kit-dist/` 에 필수로 둔다)
- Test: Create `tests/skills/dflow-connect.test.ts`

**Interfaces:**
- Consumes: Task 2 `dflow.sh doctor --strict`, Task 3 킷 묶음(풀면 최상위에 `install.sh`·`hooks/heartbeat.sh`·`skills/`).
- Produces: `sh connect.sh --server <URL> --project <UUID> [--no-hooks] [--update-skills]`. 표준입력으로 흘려도(`curl … | sh -s -- …`) 같다.
- 종료 코드: 0 연결 준비 완료 / 1 설치는 됐지만 점검에 문제 / 2 사용법·환경(인자, 저장소 밖, 도구 없음, 토큰을 받을 길 없음, 토큰 형식, `.env` 가 git 추적 중) / 6 킷 내려받기 실패.
- 토큰: 환경변수 `DFLOW_TOKEN` → 없으면 `/dev/tty` 에서 숨김 입력(안내는 `D-Flow 연결 키를 붙여 넣고 Enter (화면에 보이지 않습니다):`). 앞뒤 공백·줄바꿈·따옴표 한 쌍을 뗀다. `dflow_pat_` 로 시작하지 않으면 프롬프트에서는 세 번까지 다시 묻고, 환경변수면 바로 2.
- 훅 원소(없을 때만 `hooks.PostToolUse` 에 더한다 — 판정은 기존 원소의 `command` 에 `.dflow/hooks/heartbeat.sh` 가 들어 있는지):
  ```json
  { "matcher": "*", "hooks": [ { "type": "command", "timeout": 5,
    "command": "if [ -x \"${HOME-}/.dflow/hooks/heartbeat.sh\" ]; then /bin/sh \"${HOME-}/.dflow/hooks/heartbeat.sh\"; else cat >/dev/null 2>&1 || :; fi" } ] }
  ```
  `~/.claude/settings.json` 을 고치기 전에 `settings.json.dflow-bak` 이 없으면 한 번 백업한다.

- [x] **Step 1: `tests/skills/dflow-connect.test.ts`** — `beforeAll` 에서 `kit-pack.mjs` 로 묶음을 한 번 만든다. 가짜 curl 은 `*/api/kit/dflow-kit.tgz` 에 그 파일을(또는 `FAKE_KIT_HTML=1` 이면 `<!doctype html>…` 을), `/api/v1/agent/me` 에 Task 2 의 `ME()` 를 준다. `run(args, env)` 는 `cat kit/connect.sh | sh -s -- …args` 꼴로 돌린다(파이프 실행이 실제 쓰임이다). 기본 env 에 `DFLOW_TOKEN`.

```ts
const ARGS = ['--server', 'https://x.test', '--project', P]
it('빈 저장소에서 한 번에 연결까지 간다', () => {
  writeFileSync(join(repo, '.env'), 'APP_NAME=My Portal App\n')
  writeFileSync(join(home, '.claude/settings.json'), JSON.stringify({ theme: 'x', hooks: { PostToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'echo other' }] }] } }))
  const r = run(ARGS)
  expect(r.status, r.stdout + r.stderr).toBe(0)
  expect(r.stdout.trim().split('\n').some(l => l.startsWith('연결 준비 완료'))).toBe(true)
  expect(r.stdout + r.stderr).not.toContain('x'.repeat(24))                       // 토큰을 찍지 않는다
  const env = readFileSync(join(repo, '.env'), 'utf8')
  expect(env).toContain('APP_NAME=My Portal App')
  expect(env).toMatch(/^DFLOW_API_BASE=https:\/\/x\.test$/m); expect(env).toMatch(new RegExp(`^DFLOW_PROJECT_ID=${P}$`, 'm')); expect(env).toMatch(new RegExp(`^DFLOW_PATS=${TOKEN}$`, 'm'))
  expect(statSync(join(repo, '.env')).mode & 0o777).toBe(0o600)
  expect(readFileSync(join(repo, '.gitignore'), 'utf8')).toMatch(/^\.env$/m)
  expect(existsSync(join(repo, '.claude/skills/dflow-work/scripts/dflow.sh'))).toBe(true)
  const s = JSON.parse(readFileSync(join(home, '.claude/settings.json'), 'utf8'))
  expect(s.theme).toBe('x'); expect(s.hooks.PostToolUse).toHaveLength(2)
  expect(s.hooks.PostToolUse[0].hooks[0].command).toBe('echo other')
  expect(JSON.stringify(s.hooks.PostToolUse[1])).toContain('.dflow/hooks/heartbeat.sh')
  expect(existsSync(join(home, '.claude/settings.json.dflow-bak'))).toBe(true)
  expect(existsSync(join(home, '.dflow/hooks/heartbeat.sh'))).toBe(true)
})
it('다시 실행해도 훅이 늘지 않고 .env 가 같다', () => { /* run 두 번 → PostToolUse 길이 그대로, .env 바이트 동일, status 0 */ })
it('스킬이 이미 커밋된 저장소에서는 공유 파일을 건드리지 않는다', () => {
  run(ARGS); git('add', '-A', '.claude', '.gitattributes', '.gitignore'); git('commit', '-qm', 'kit')
  rmSync(join(repo, '.env'))
  const r = run(ARGS)
  expect(r.status).toBe(0)
  expect(git('status', '--porcelain').trim()).toBe('')                            // .env 는 ignore, 추적 파일 변경 0
  expect(r.stdout).toContain('스킬은 저장소에 있는 것을 씁니다')
})
it('--update-skills 는 커밋된 스킬도 다시 설치한다', () => { /* 커밋 뒤 dflow.sh 에 한 줄을 더해 커밋 → run([...ARGS, '--update-skills']) → 그 줄이 사라져 git status 가 그 파일을 변경으로 본다 */ })
it('.env 가 git 에 올라가 있으면 토큰을 쓰지 않고 멈춘다', () => {
  writeFileSync(join(repo, '.env'), 'A=1\n'); git('add', '-f', '.env'); git('commit', '-qm', 'env')
  const r = run(ARGS)
  expect(r.status).toBe(2); expect(r.stderr).toContain('git rm --cached .env')
  expect(readFileSync(join(repo, '.env'), 'utf8')).toBe('A=1\n')
})
it('받은 것이 킷이 아니면(로그인 화면) 아무것도 설치하지 않는다', () => {
  const r = run(ARGS, { FAKE_KIT_HTML: '1' })
  expect(r.status).toBe(6); expect(r.stderr).toMatch(/서버 주소/)
  expect(existsSync(join(repo, '.claude'))).toBe(false); expect(existsSync(join(repo, '.env'))).toBe(false)
})
it.each([
  ['저장소 밖', () => ({ cwd: tmp }), /프로젝트 저장소 폴더/],
  ['--project 없음', () => ({ args: ['--server', 'https://x.test'] }), /내 PC 연결/],
  ['UUID 가 아닌 --project', () => ({ args: ['--server', 'https://x.test', '--project', 'abc'] }), /내 PC 연결/],
  ['http 가 아닌 --server', () => ({ args: ['--server', 'x.test', '--project', P] }), /내 PC 연결/],
  ['형식이 틀린 토큰', () => ({ env: { DFLOW_TOKEN: 'Bearer abc' } }), /dflow_pat_/],
  ['토큰을 받을 길이 없음', () => ({ env: { DFLOW_TOKEN: '' } }), /DFLOW_TOKEN/],       // spawnSync 에는 터미널이 없다
])('%s → 2 로 끝나고 할 일을 말한다', (_n, over, hint) => { /* status 2, stderr 가 hint 와 맞음, .env 에 DFLOW_PATS 없음 */ })
it('점검에 문제가 있으면 1 로 끝나고 doctor 의 말을 그대로 보여 준다', () => {
  const r = run(ARGS, { FAKE_BODY: ME({ scopes: ['work:read'] }) })
  expect(r.status).toBe(1); expect(r.stdout).toMatch(/착수/); expect(r.stdout).not.toContain('연결 준비 완료')
})
it('--no-hooks 는 홈의 설정을 건드리지 않는다', () => { /* settings.json 없음 유지, ~/.dflow/hooks 없음, doctor 의 훅 경고는 있어도 status 0 */ })
it('읽을 수 없는 settings.json 은 손대지 않고 경고만 한다', () => { /* '{ not json' 그대로, stderr 에 손 등록 안내, status 0 */ })
// Review Focus
it('경로에 공백·한글이 있어도 된다', () => { /* repo = <tmp>/내 작업/mes repo → 첫 테스트와 같은 단언 */ })
it('키 앞뒤의 공백·줄바꿈·따옴표를 다듬는다', () => { /* DFLOW_TOKEN = `  "${TOKEN}"\n` → .env 의 DFLOW_PATS 가 정확히 TOKEN */ })
it('서버 주소 끝의 / 를 뗀다', () => { /* --server https://x.test/ → .env 는 https://x.test, curl.log 에 'x.test//api' 없음 */ })
it('stty 가 없어도 DFLOW_TOKEN 으로 된다', () => { /* PATH 에서 stty 를 뺀 채 status 0 */ })
it('토큰이 바뀌면 옛 DFLOW_AS 를 비운다', () => { /* .env 에 DFLOW_AS=ZZZZZZZZZZZZ → 실행 뒤 그 줄의 값이 비어 있다 */ })
```

- [x] **Step 2: 실패를 본다** — FAIL(파일 없음).
- [x] **Step 3: `kit/connect.sh` 를 쓴다.** 스펙 §6.2 의 1~9 순서 그대로. 스킬이 커밋돼 있는지는 `git -C <최상위> ls-files --error-unmatch .claude/skills/dflow-work/scripts/dflow.sh` 로, `.env` 가 추적 중인지는 같은 명령의 `.env` 로 본다. 묶음이 gzip 인지는 `tar tzf` 가 성공하는지로 본다. `.env` 는 임시 파일에 다시 써서 `mv` 한다(쓰다 죽어도 반쪽 파일이 남지 않게). 임시 폴더는 `trap` 으로 지운다. 출력은 스펙 §5 의 터미널 예시 모양(`  ✓ …` 줄)을 따른다.
- [x] **Step 4: 통과를 본다** — 새 파일, `tests/skills/kit-pack.test.ts`, `tests/skills/shell-syntax.test.ts` PASS. `sh -n kit/connect.sh && dash -n kit/connect.sh`.
- [x] **Step 5: 보고.**

---

### Task 5: 화면 — 「내 PC 연결」, 토큰 발급 기본값, 계정 추가 안내 (스펙 §6.4) — 다른 작업과 파일이 겹치지 않는다

**Files:**
- Create: `src/lib/domain/agentConnect.ts`, `src/components/agent-hub/ConnectPcPanel.tsx`
- Modify: `src/components/agent-hub/HubStatusBar.tsx`, `src/components/agent-hub/AgentHubView.tsx`(170행 근처 — `workspaceId` 전달), `src/components/account/MyTokensSection.tsx`(48·90행 기본값, 스코프 안내, 발급 결과 아래 한 줄), `src/components/admin/AccountsManager.tsx`(프로젝트 권한 고르는 칸 아래 안내), `src/app/actions/agentTokens.ts`(82~85행), `src/lib/i18n/dict/agentsUi.ts`·`account.ts`·`adminUi.ts`·`serverUi.ts`
- Test: Create `tests/domain/agent-connect.test.ts`, `tests/components/agent-hub-connect.test.tsx`; Modify `tests/actions/agent-tokens.test.ts`, `tests/components/accounts-manager.test.tsx`, 그리고 `MyTokensSection` 을 그리는 기존 테스트 파일(`tests/ui/account-sections.test.tsx` — 없으면 `tests/ui/my-tokens-section.test.tsx` 를 만든다)

**Interfaces:**
- Produces (`src/lib/domain/agentConnect.ts`, 순수 함수):
  ```ts
  /** origin 끝의 / 는 뗀다 */
  export function connectCommand(origin: string, projectId: string): string
  // → `curl -fsSL ${origin}/api/kit/connect.sh | sh -s -- --server ${origin} --project ${projectId}`
  /** base 가 taken 에 없으면 base, 있으면 "base 2", "base 3" … 가운데 없는 첫 이름. 비교는 앞뒤 공백을 뗀 글자 그대로 */
  export function suggestKeyName(base: string, taken: readonly string[]): string
  export function envExample(origin: string, projectId: string): string
  // → `DFLOW_API_BASE=${origin}\nDFLOW_PROJECT_ID=${projectId}\nDFLOW_PATS=<연결 키>`
  ```
- Produces: `ConnectPcPanel({ projectId, workspaceId }: { projectId: string; workspaceId: string | null })` — 기존 `Modal`(`src/components/ui/Modal.tsx`) 안에 그린다. 테스트용 표식: `data-connect-open`(상태 줄의 단추), `data-connect-panel`, `data-connect-key`(만든 키), `data-connect-command`, `data-connect-status`.
- Consumes(기존 서버 액션, 새로 만들지 않는다): `createAgentToken({ name, workspaceId?, projectIds, scopes, expiresDays })` → 성공하면 토큰과 prefix 를 돌려준다(정확한 모양은 `src/app/actions/agentTokens.ts:35` 와 `MyTokensSection.tsx` 의 쓰임을 본다), `listMyAgentTokens()` → `tokens[]` 의 `name`·`token_prefix`·`project_ids`·`revoked_at`·`expires_at`·`last_seen_at`.
- 복사 단추는 `CopyText`(`src/components/agents/OfficeJournal.tsx`, `stable` 로)를 쓴다.

패널의 동작:
1. 열릴 때 `listMyAgentTokens()` 로 내 키 이름을 읽어 이름 칸을 `suggestKeyName('내 PC', 이름들)` 로 채운다. 읽기 실패는 사유를 보이되 이름 칸은 `내 PC` 로 쓸 수 있게 둔다.
2. **[연결 키 만들기]** → `createAgentToken({ name, ...(workspaceId ? { workspaceId } : {}), projectIds: [projectId], scopes: ['work:read', 'work:claim'], expiresDays: 90 })`. 성공하면 키를 한 번 보여 주고(`이 창을 닫으면 다시 볼 수 없습니다`) 복사 단추를 둔다. 실패 사유는 그대로 보인다.
3. 명령 칸은 마운트 뒤에 `connectCommand(window.location.origin, projectId)` 로 채운다(서버 렌더에는 없다 — 하이드레이션 불일치 방지). 그 아래 `Windows 는 Git Bash 또는 WSL 에서 실행합니다`.
4. **[연결 확인]** → `listMyAgentTokens()` 를 다시 읽어, 이 프로젝트에 쓸 수 있고(`project_ids` 가 null 이거나 이 프로젝트 포함) 폐기되지 않은 내 키 가운데 `last_seen_at` 이 가장 최근인 것을 본다. 있으면 `✓ 「{name}」 키로 접속했습니다 · {시각}`, 없으면 `아직 접속 기록이 없습니다. 명령이 「연결 준비 완료」로 끝났는지 확인하세요`.
5. 접이식 「직접 설정하기」: 서버 주소·프로젝트 ID(각각 복사 단추)와 `envExample`.

- [x] **Step 1: `tests/domain/agent-connect.test.ts`**

```ts
it('연결 명령은 서버가 킷을 주는 주소와 프로젝트를 싣는다', () => {
  expect(connectCommand('https://d.example/', 'p-1')).toBe('curl -fsSL https://d.example/api/kit/connect.sh | sh -s -- --server https://d.example --project p-1')
})
it.each([[[], '내 PC'], [['내 PC'], '내 PC 2'], [['내 PC', '내 PC 2', ' 내 PC 3 '], '내 PC 4'], [['내 PC 2'], '내 PC']])('이름 %j 다음은 %s', (taken, want) => {
  expect(suggestKeyName('내 PC', taken)).toBe(want)
})
it('.env 예시에는 키 자리표시만 있다', () => {
  expect(envExample('https://d.example', 'p-1')).toBe('DFLOW_API_BASE=https://d.example\nDFLOW_PROJECT_ID=p-1\nDFLOW_PATS=<연결 키>')
})
```

- [x] **Step 2: `tests/components/agent-hub-connect.test.tsx`** (jsdom, **진짜 `LocaleProvider`**, 액션 둘만 mock — 틀은 `tests/components/agent-hub-view.test.tsx`)

```tsx
it('키를 이 프로젝트에 한정해 두 권한으로 만들고 한 번 보여 준다', async () => {
  list.mockResolvedValue({ ok: true, tokens: [{ name: '내 PC', token_prefix: 'OLD', project_ids: null, revoked_at: null, expires_at: FAR, last_seen_at: null }] })
  create.mockResolvedValue({ ok: true, token: TOKEN, prefix: 'AAAAAAAAAAAA' })
  render(<HubStatusBar projectId="p-1" workspaceId="w-1" registered enabled watchers={[]} isAdmin={false} />)
  await click('[data-connect-open]')
  expect(input('[data-connect-panel] input').value).toBe('내 PC 2')
  await click('[data-connect-create]')
  expect(create).toHaveBeenCalledWith({ name: '내 PC 2', workspaceId: 'w-1', projectIds: ['p-1'], scopes: ['work:read', 'work:claim'], expiresDays: 90 })
  expect(text('[data-connect-key]')).toContain(TOKEN)
})
it('명령에 지금 주소와 프로젝트가 들어 있고, 서버 렌더에는 명령이 없다', async () => {
  expect(renderToString(tree)).not.toContain('connect.sh')
  /* 열면 */ expect(text('[data-connect-command]')).toContain(`${window.location.origin}/api/kit/connect.sh`)
  expect(text('[data-connect-command]')).toContain('--project p-1')
})
it('연결 확인은 이 프로젝트에 쓸 수 있는 키의 최근 접속으로 판정한다', async () => {
  list.mockResolvedValueOnce({ ok: true, tokens: [] })                                    // 열 때
    .mockResolvedValueOnce({ ok: true, tokens: [
      { name: '다른 프로젝트 키', token_prefix: 'X', project_ids: ['p-9'], revoked_at: null, expires_at: FAR, last_seen_at: '2026-12-15T03:00:00Z' },
      { name: '폐기한 키', token_prefix: 'Y', project_ids: null, revoked_at: '2026-12-14T00:00:00Z', expires_at: FAR, last_seen_at: '2026-12-15T04:00:00Z' }] })
    .mockResolvedValueOnce({ ok: true, tokens: [{ name: '맥북', token_prefix: 'Z', project_ids: ['p-1'], revoked_at: null, expires_at: FAR, last_seen_at: '2026-12-15T05:00:00Z' }] })
  /* 열고 [연결 확인] */ expect(text('[data-connect-status]')).toContain('아직 접속 기록이 없습니다')
  /* 다시 [연결 확인] */ expect(text('[data-connect-status]')).toContain('「맥북」')
})
it('만들기 실패 사유를 그대로 보이고 키는 없다', async () => { /* create → { ok:false, error:'같은 이름의 키가 이미 있습니다…' } → 그 문구가 보이고 [data-connect-key] 없음 */ })
it('화면에 번역 키가 그대로 보이지 않는다', async () => { /* 패널을 연 뒤 본문에 /\b(agentHub|account|agents)\.[a-zA-Z]+\.[a-zA-Z]/ 가 없다 */ })
```

- [x] **Step 3: 나머지 세 화면의 테스트**
  - `MyTokensSection`: 처음 그리면 두 스코프 칸이 모두 체크돼 있다 / 한 칸을 끄면 `에이전트를 연결하려면 두 칸이 모두 필요합니다` 가 보이고 다시 켜면 사라진다 / 발급 뒤 `내 PC 연결` 이 든 안내 한 줄이 보인다 / 발급 뒤 다시 두 칸 체크로 돌아간다 / 화면 어디에도 `조회 포함` 이 없다.
  - `AccountsManager`: 프로젝트 권한 고르는 칸 옆에 `멤버 이상` 이 든 안내가 보인다. 기본값은 여전히 「조회」다(기존 단언 유지).
  - `createAgentToken`: insert 가 `{ code: '23505' }` 로 실패하면 `error` 가 `같은 이름의 키가 이미 있습니다(폐기된 키 포함). 다른 이름을 쓰세요.` 이고 DB 원문(`duplicate key`)이 없다. 다른 오류는 지금 문구 그대로.
- [x] **Step 4: 실패를 본다** — 새 테스트 FAIL.
- [x] **Step 5: 구현한다.** 사전 문구(낱말은 고쳐도 되지만 테스트가 보는 낱말은 지킨다):
  - `agentsUi.ts`: `agentHub.connect.open`='내 PC 연결' · `.title`='내 PC 연결' · `.lede`='내 컴퓨터의 Claude Code 가 이 프로젝트의 내 작업을 가져가게 연결합니다. 세 단계입니다.' · `.step1`='① 연결 키 만들기' · `.nameLabel`='이 PC 이름' · `.defaultName`='내 PC' · `.create`='연결 키 만들기' · `.creating`='만드는 중…' · `.keyOnce`='이 창을 닫으면 다시 볼 수 없습니다. 지금 복사하세요.' · `.copyKey`='키 복사' · `.haveKey`='이미 키가 있으면 이 단계는 건너뜁니다.' · `.step2`='② 프로젝트 저장소 폴더에서 이 명령을 실행' · `.copyCommand`='명령 복사' · `.windows`='Windows 는 Git Bash 또는 WSL 에서 실행합니다.' · `.step3`='③ 키를 물으면 붙여 넣으세요. 「연결 준비 완료」가 나오면 끝입니다.' · `.check`='연결 확인' · `.seen`='✓ 「{name}」 키로 접속했습니다 · {time}' · `.notSeen`='아직 접속 기록이 없습니다. 명령이 「연결 준비 완료」로 끝났는지 확인하세요.' · `.manual`='직접 설정하기' · `.server`='서버 주소' · `.project`='프로젝트 ID' · `.loadFailed`='내 키 목록을 불러오지 못했습니다: '
  - `account.ts`: `account.scope.workClaim.desc`='작업 착수(claim)·반납(release)·진행·완료 보고·WBS import. 목록·상세 조회는 「조회」 칸이 따로 필요합니다' · `account.pat.bothNeeded`='에이전트를 연결하려면 두 칸이 모두 필요합니다.' · `account.pat.nextStep`='이 키는 프로젝트의 에이전트 화면 「내 PC 연결」 안내에서 씁니다.'
  - `adminUi.ts`: `wsAccounts.projectRoleHint`='조회는 읽기만 합니다. 실적 입력·이슈 등록·에이전트 연결을 할 사람은 멤버 이상으로 주세요.'
  - `serverUi.ts`: `srv.agentTokens.nameTaken`='같은 이름의 키가 이미 있습니다(폐기된 키 포함). 다른 이름을 쓰세요.'
  - `HubStatusBar` 는 `workspaceId: string | null` prop 을 받고 「내 토큰」 링크 앞에 단추를 둔다. `AgentHubView` 는 `wbs.actorView?.workspaceId ?? null` 을 넘긴다. 시각은 `formatStampIn`(`src/lib/i18n/format.ts`)에 화면의 `timeZone` 을 쓴다 — `HubStatusBar` 가 `timeZone` 을 받지 않으면 `AgentHubView` 에서 함께 넘긴다.
- [x] **Step 6: 통과를 본다** — 새·고친 테스트와 `tests/components/agent-hub-*.test.tsx`, `tests/gates/`, `tests/i18n/`(사전 검사가 있으면) PASS. `NODE_OPTIONS=--max-old-space-size=4096 npx tsc --noEmit -p tsconfig.json` 통과.
- [x] **Step 7: 보고.**

---

### Task 6: 문서 — 매뉴얼·킷 문서 (스펙 §6.5·§10.2, P5·P18) — Task 4·5 뒤에 한다(명령·화면 이름이 정해진 뒤)

**Files:**
- Modify: `src/content/manual/11-agents.md`, `src/content/manual/01-getting-started.md`(505행), `src/content/manual/90-faq.md`(「담당자에게 문의」가 설치를 가리키는 곳), `src/content/manual/chapters.generated.json`·`.ts`(`npm run manual:build` 로만), `kit/README.md`, `kit/.env.example`, `.claude/skills/dflow-work/README.md`, `.claude/skills/dflow-work/references/troubleshooting.md`, `docs/agent-office/agent-office-four-pc-guide.md`(머리에 한 줄)

**Interfaces:**
- Consumes: Task 4 의 명령·종료 문구, Task 2 의 doctor 문구, Task 5 의 화면 이름(「내 PC 연결」, 「연결 키 만들기」, 「연결 확인」, 「직접 설정하기」).

- [x] **Step 1: `11-agents.md`** — 25행의 "설치·연결은 다루지 않으니 담당자에게 문의"를 지우고 "내 컴퓨터에 연결하는 방법은 [내 PC 의 에이전트 연결하기](#내-pc-의-에이전트-연결하기)"로 바꾼다. 새 절 **「내 PC 의 에이전트 연결하기」** 를 「에이전트가 보이지 않을 때」 앞에 넣는다. 글투·표기(굵은 화면 이름, `> **주의**`·`> **팁**`)는 같은 장을 따른다. 내용:
  1. 미리 준비할 것 — Claude Code 설치와 로그인, git, jq, 프로젝트 저장소를 내려받은 폴더. 프로젝트 권한이 멤버 이상.
  2. 세 단계 — 화면 이름 그대로(**내 PC 연결** → **연결 키 만들기** → 명령 복사해 저장소 폴더에서 실행 → 키 붙여 넣기 → **연결 확인**).
  3. 연결한 뒤 — 그 폴더에서 Claude Code 를 열고 `/dflow-work`. 바뀐 파일을 커밋하라는 말은 저장소의 첫 사람에게만 나온다는 점.
  4. Windows — Git Bash 또는 WSL 에서 같은 명령. 이 조합은 아직 실제 PC 에서 확인하지 못했다고 `> **주의**` 로 적는다.
  5. 막혔을 때 — 표: 터미널에 나온 말 | 뜻 | 할 일. doctor 의 문제·경고 줄마다 한 줄(Task 2 의 표와 같은 낱말).
  6. 관리자가 먼저 해 둘 것 — 기능 켜기 두 곳, 사람을 멤버 이상으로, 작업에 개인 담당자 지정과 위임 체크. 각 항목은 이미 있는 절을 가리킨다.
  7. 직접 설정하기 — 명령을 쓸 수 없을 때 `.env` 세 줄을 손으로 적는 길(화면의 「직접 설정하기」가 값을 준다).
- [x] **Step 2: `01-getting-started.md:505`** 의 참조가 새 절을 가리키게 하고, 토큰은 두 칸이 모두 필요하다는 한 문장을 넣는다. `90-faq.md` 에서 에이전트 연결을 "담당자에게 문의"로 끝내는 답을 새 절 링크로 바꾼다.
- [x] **Step 3: `npm run manual:build`** → `chapters.generated.*` 갱신. `npx vitest run tests/manual tests/content` (있는 것만) PASS.
- [x] **Step 4: `kit/README.md`** — `## 설치` 절을 연결 명령 중심으로 다시 쓴다: 「프로젝트의 에이전트 화면 → 내 PC 연결 → 명령을 저장소 폴더에서 실행」. 없는 저장소를 clone 하라는 줄을 지운다. 손 설치는 `## 직접 설치` 로 남기되 토큰은 「개인 액세스 토큰(PAT)」에서 조회·claim 두 칸 모두, doctor 는 `sh .claude/skills/dflow-work/scripts/dflow.sh doctor`. `## 갱신` 은 "연결 명령에 `--update-skills`". `## 의존` 은 필수 `git curl jq`, 일부 기능 `gh`·`node`·`tmux`(`/dflow-team` 의 터미널 백엔드). 훅 절은 "연결 명령이 등록한다 · 손으로 할 때는 아래"로. **유지할 것**(테스트가 본다): 표의 `| dflow-team |` 줄, `## Windows(Git Bash)` 제목.
- [x] **Step 5: `kit/.env.example`** — 프로젝트 ID 설명을 "이 저장소가 맡는 D-Flow 프로젝트(주소 `/p/<UUID>/` 의 UUID). 작업 목록·착수·감시를 이 값으로 거른다"로. 토큰 설명에 화면 이름 「개인 액세스 토큰(PAT)」과 두 칸.
- [x] **Step 6: `.claude/skills/dflow-work/README.md`·`references/troubleshooting.md`** — 아래만 고친다(다시 쓰지 않는다): 토큰 화면 이름을 「개인 액세스 토큰(PAT)」으로 통일 · 계약 버전 표기를 `dflow.sh` 의 `CONTRACT_VERSION` 과 서버(2.5)에 맞춤 · 스킬 수 7 · `me`·`list` 출력 예시를 실제 출력으로(직접 돌려 붙인다 — 가짜 curl 로) · `env | grep DFLOW` 를 `sh .claude/skills/dflow-work/scripts/dflow.sh profiles` 로(토큰 값을 내지 않는다) · 예시 명령이 그대로 치면 되도록 경로를 붙임 · 빈 목록 표를 "`doctor` 를 돌린다 → 문제 줄대로" 로 · 착수 뒤 브랜치에 관한 서로 다른 두 문장을 실제(`SKILL.md`)에 맞춤 · 없는 절을 가리키는 참조를 실제 위치로.
- [x] **Step 7: `agent-office-four-pc-guide.md`** 머리에 한 줄: "2026-12-15 부터 연결은 에이전트 화면의 「내 PC 연결」 한 줄 명령으로 한다 — 사용자 매뉴얼 「내 PC 의 에이전트 연결하기」. 아래는 그 전의 손 설치 기록이다."
- [x] **Step 8: 확인** — `sh scripts/kit-build.sh <임시 폴더>` 가 통과한다(킷 밖 경로 검사). `npx vitest run tests/skills/dflow-team-kit.test.ts` PASS. `dflow-work/README.md` 와 `kit/README.md` 에서 `set -a; . ./.env` 를 없앴으면 `tests/skills/dflow-env-cmd.test.ts` 의 `dflow-work/README.md` 예외를 지우고 `kit/README.md`·`kit/install.sh` 를 검사 대상에 더한다 → PASS.
- [x] **Step 9: 보고.**

---

### Task 8: 스킬 지시문에서 `.env` 소싱을 없앤다 (스펙 §10.1 — P12 의 남은 길) — Task 2 바로 뒤에 한다(같은 `dflow.sh`). 실행 순서: 1 → 2 → 8 → 3 → 4 → 5 → 6 → 7

Task 1 구현 중 드러났다: 스크립트는 고쳤지만 `/dflow-team`·`/dflow-merge` 의 지시문 19곳이 여전히 `set -a; . ./.env; set +a` 를 앞에 붙이라고 한다. 에이전트가 그 줄을 그대로 실행하므로, 저장소에 앱용 `.env` 가 있으면 그 줄들이 명령으로 실행되는 문제(P12)가 이 길에 남는다.

**Files:**
- Modify: `.claude/skills/dflow-work/scripts/dflow.sh` — 새 명령 `env`, `usage`
- Modify: `.claude/skills/dflow-team/SKILL.md`(23·47·183·303·413~415·625·655·800·802·873·914·1236행 근처), `.claude/skills/dflow-merge/SKILL.md`(30·81행), `.claude/skills/dflow-work/SKILL.md`(18행), 그리고 `.claude/skills/dflow-*/references/*.md`·`scripts/*.sh` 에 같은 꼴이 있으면 함께
- Test: Create `tests/skills/dflow-env-cmd.test.ts`

**Interfaces:**
- Consumes: Task 1 의 `load_dflow_env`.
- Produces: `dflow.sh env <KEY>` — `.env` 를 읽은 뒤(환경이 이긴다) KEY 의 값을 한 줄로 찍는다. 값이 없으면 빈 줄이고 종료 코드 0. 허용 KEY 는 `DFLOW_API_BASE`·`DFLOW_PROJECT_ID`·`DFLOW_PROJECT_MAP`·`DFLOW_AS`·`DFLOW_AUTOMERGE` 다섯뿐. 그 밖의 KEY(특히 `DFLOW_PATS`·`DFLOW_PAT`)는 종료 코드 2 와 `env 는 토큰을 내지 않습니다` 가 든 한 줄(표준오류). 토큰·서버 주소가 없어도 동작한다(토큰을 고르기 전에 처리한다). curl 을 부르지 않는다.

지시문을 고치는 규칙(뜻이 달라지면 안 된다 — 서브셸의 종료 코드를 보던 곳은 그대로 전달되게):
- `dflow.sh` 를 부르려고 붙인 소싱은 지운다: `(set -a; . ./.env; set +a; <호출>)` → `(<호출>)`, `$(set -a; . ./.env; set +a; <호출>)` → `$(<호출>)`. `dflow.sh` 는 `.env` 를 스스로 읽는다.
- `.env` 의 값을 셸에서 직접 쓰던 곳은 `dflow.sh env` 로 읽는다. 예: `[ "${DFLOW_AUTOMERGE:-}" = 1 ]` → `[ "$(.claude/skills/dflow-work/scripts/dflow.sh env DFLOW_AUTOMERGE)" = 1 ]`, `api=${DFLOW_API_BASE%/}` → `api=$(.claude/skills/dflow-work/scripts/dflow.sh env DFLOW_API_BASE); api=${api%/}`, `${DFLOW_PROJECT_ID:-}`·`${DFLOW_PROJECT_MAP:-}`·`${DFLOW_AS:-없음}` 도 같은 식.
- `dflow-team/SKILL.md` 23행의 설명("부를 때마다 `set -a; . ./.env; set +a` 를 앞에 붙인다")과 `dflow-work/SKILL.md` 18행을 이렇게 바꾼다: `dflow.sh` 는 `.env` 를 스스로 읽는다(셸로 실행하지 않는다). 앞에 아무것도 붙이지 않는다. `.env` 의 값이 필요하면 `dflow.sh env <KEY>` 로 읽는다.

- [x] **Step 1: `tests/skills/dflow-env-cmd.test.ts`** (Task 1 의 틀. `.env` 는 다섯 KEY 와 토큰을 모두 담는다)

```ts
it.each([
  ['DFLOW_API_BASE', 'https://x.test'], ['DFLOW_PROJECT_ID', P], ['DFLOW_PROJECT_MAP', `docs/a=${P}`], ['DFLOW_AS', 'AAAAAAAAAAAA'], ['DFLOW_AUTOMERGE', '1'],
])('env %s 는 .env 의 값을 한 줄로 찍는다', (key, value) => {
  const r = run(['env', key]); expect(r.status).toBe(0); expect(r.stdout).toBe(value + '\n')
})
it('없는 값은 빈 줄이다', () => { writeEnv('DFLOW_API_BASE=https://x.test\n'); const r = run(['env', 'DFLOW_AUTOMERGE']); expect(r.status).toBe(0); expect(r.stdout).toBe('\n') })
it.each(['DFLOW_PATS', 'DFLOW_PAT', 'DFLOW_SECRET', 'HOME', 'PATH', ''])('env %j 는 거부하고 아무 값도 내지 않는다', (key) => {
  const r = run(['env', key]); expect(r.status).toBe(2); expect(r.stdout).toBe('')
  expect(r.stderr).toContain('토큰을 내지 않습니다'); expect(r.stdout + r.stderr).not.toContain('x'.repeat(24))
})
it('토큰과 서버 주소가 없어도 동작하고 서버를 부르지 않는다', () => {
  writeEnv(`DFLOW_PROJECT_ID=${P}\n`)
  const r = run(['env', 'DFLOW_PROJECT_ID']); expect(r.status).toBe(0); expect(r.stdout).toBe(P + '\n'); expect(existsSync(curlLog)).toBe(false)
})
it('환경의 값이 .env 를 이긴다', () => { expect(run(['env', 'DFLOW_AS'], { DFLOW_AS: 'BBBBBBBBBBBB' }).stdout).toBe('BBBBBBBBBBBB\n') })
it('스킬 지시문과 스크립트 어디에도 .env 를 셸로 실행하는 줄이 없다', () => {
  // .claude/skills/dflow-*/ 아래의 모든 .md·.sh 와 kit/hooks/*.sh. dflow-work/README.md 만 뺀다(Task 6 이 고치고 이 예외를 지운다).
  for (const f of files) expect(readFileSync(f, 'utf8'), f).not.toMatch(/set -a;\s*\.\s|^\s*\.\s+(\.\/)?\.env\b/m)
})
```

- [x] **Step 2: 실패를 본다** — `npx vitest run tests/skills/dflow-env-cmd.test.ts` → FAIL(`env` 명령 없음, 지시문에 소싱 19곳).
- [x] **Step 3: `dflow.sh env` 를 넣고 지시문을 고친다.** 고치기 전에 `tests/skills/dflow-team*.test.ts`·`dflow-merge-remote.test.ts`·`dflow-team-shell-blocks.test.ts` 가 지시문의 셸 블록을 어떻게 뽑아 돌리는지 읽는다 — 테스트가 가짜 `dflow.sh` 를 쓰면 그 가짜도 `env` 를 받게 고친다.
- [x] **Step 4: 통과를 본다** — 새 파일과 `npx vitest run tests/skills/` 전체 PASS. `sh scripts/kit-build.sh <임시 폴더>` 통과(킷 밖 경로 검사).
- [x] **Step 5: 커밋하고 보고.**

---

### Task 7: 전체 확인 (조정자)

- [x] `NODE_OPTIONS=--max-old-space-size=4096 npx tsc --noEmit -p tsconfig.json --incremental false` · `npm run lint` · `npm run test -- --maxWorkers=4` · `npm run build`(prebuild 가 `kit-dist/` 를 만든다).
- [x] `npm run dev` 를 띄우고 세션 없이: `curl -s http://localhost:<포트>/api/kit/connect.sh | head -1` 이 `#!/bin/sh`, `curl -s …/api/kit/dflow-kit.tgz | tar tz | head` 가 킷 파일 목록, `curl -s -o /dev/null -w '%{http_code}' …/api/kit/install.sh` 가 `404`, `…/kit/connect.sh`(api 없이)는 `307`(로그인) — 공개 범위가 넓어지지 않았다.
- [x] 끝에서 끝: 격리한 `HOME` 과 빈 git 저장소에서 화면이 만드는 명령을 그대로 실행한다(`curl -fsSL http://localhost:<포트>/api/kit/connect.sh | DFLOW_TOKEN=<형식만 맞는 가짜 키> sh -s -- --server http://localhost:<포트> --project <UUID>`). 스킬·`.env`·훅이 생기고, doctor 가 "연결 키가 틀렸거나 만료·폐기"를 말하며 1 로 끝나는지 본다(로컬 DB 가 없으면 서버가 무엇을 돌려주는지 그대로 기록한다).
- [x] 고친 화면을 진짜 사전으로 한 번 더 구동해 본다(저장소 `verify` 스킬의 3번). 임시 검증 파일은 지운다.
- [x] 스펙의 「확인하지 못한 채 가는 것」을 결과 보고에 그대로 적는다.
