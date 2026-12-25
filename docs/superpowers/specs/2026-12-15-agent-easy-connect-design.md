# 에이전트 쉬운 연결 — 설계 (2026-12-15)

| 항목 | 내용 |
|---|---|
| 상태 | **설계 승인(2026-12-15).** 흐름(§5)과 결정 D1~D4 를 보여 주고 사용자가 「이대로 진행」을 결정. 그 뒤 새 사용자 따라 하기(§10)와 builder check 1회(§11)를 반영했다 — 반영하며 내린 판단은 §11 에 모았다. 구현 계획은 `docs/superpowers/plans/2026-12-15-agent-easy-connect.md` |
| 크기 | 설계 문서가 필요한 프로젝트 — 마이그레이션 0 · 새 서버 액션 0 · 새 공개 라우트 1(`/api/kit/[file]`) · 빌드 단계 1(킷 묶기) · 셸 스크립트(신규 1·수정 5) · 화면 3곳 · 매뉴얼 2편 · 킷 문서 · 테스트 |
| 기준 코드 | main `42f7d4a2` |
| 계기 | 2026-12-15 「에이전트 설정을 사용자가 쉽게 할 수 있는지」 점검. 2027-01 착수하는 구축 프로젝트(약 50명)에서 MES 개발자들이 각자 PC 의 에이전트를 붙여야 한다 |

## 1. 의도와 이유

지금 에이전트를 내 PC 에 붙이려면 사람이 8~10단계를 손으로 한다 — 킷을 구하고, 설치하고, 토큰을 만들고, `.env` 세 줄을 채우고,
`~/.claude/settings.json` 에 JSON 을 손으로 합치고, 점검 명령을 읽는다. 단계마다 함정이 있고 화면·매뉴얼·킷 안내서 어디에도 전체 길이 없다.
혼자 PC 네 대를 붙일 때는 운영자가 다 알고 있어 넘어갔지만, 수십 명이 각자 붙일 때는 한 사람이 막힐 때마다 운영자에게 온다.

**목표는 "웹에서 세 번 누르고 터미널에 한 줄 붙여 넣으면 끝"이다.** 사용자가 아는 것은 「에이전트 화면에 가면 된다」 하나면 된다.

## 2. 점검에서 확인된 문제(코드 근거)

| # | 문제 | 근거 |
|---|---|---|
| P1 | 토큰 발급 기본값이 「조회」 한 칸 — 그대로 발급하면 작업을 가져가지 못한다 | `src/components/account/MyTokensSection.tsx:48` `useState(['work:read'])` |
| P2 | `claim` 칸 설명이 "조회 포함"인데 서버는 조회를 따로 요구한다 — `claim` 만 고르면 목록이 403 | `src/lib/i18n/dict/account.ts:4`, `src/lib/agent/externalApi.ts:141-148` |
| P3 | 발급 뒤 할 일을 알려 주지 않는다(토큰만 보여 주고 끝) | `MyTokensSection.tsx:243-253` |
| P4 | 프로젝트 ID 를 화면에서 복사할 길이 없다(주소창에서 잘라 온다) | 사전 전체에 「프로젝트 ID」 문구 0건 |
| P5 | 사용자 매뉴얼이 설치를 다루지 않고 두 장이 서로 떠넘긴다 | `src/content/manual/01-getting-started.md:505`, `11-agents.md:25` |
| P6 | 계정 추가 때 프로젝트 권한 기본값이 「조회」 — 그 사람의 에이전트는 403 | `src/components/admin/AccountsManager.tsx:333` |
| P7 | 배포된 킷이 없다 — 킷 안내서 첫 줄이 없는 저장소를 clone 하라고 한다 | `kit/README.md:12` (`<your-org>/dflow-kit`), GitHub 에 그 저장소 없음 |
| P8 | 점검 명령(doctor)이 알 수 있는 것을 알려 주지 않는다 — `/me` 응답에 스코프·접근 가능 프로젝트가 있는데 인증 성공과 계약 버전만 본다 | `.claude/skills/dflow-work/scripts/dflow.sh` `cmd_doctor`, `src/app/api/v1/agent/me/route.ts` |
| P9 | 실시간 신호 훅 등록이 손 JSON 병합이다 — 가장 자주 빠뜨리는 단계 | `kit/install.sh:58-63`("settings.json 은 건드리지 않는다"), `kit/README.md:67-72` |

(P10~ : 새 사용자 역할로 공식 문서만 보고 격리 설치를 따라 한 결과 — §10 에 합친다.)

## 3. 목표 · 비목표 · 해서는 안 되는 것

**목표**
- G1. 프로젝트 멤버가 운영자 도움 없이 자기 PC 의 에이전트를 붙인다. 사용자가 하는 일: ① 에이전트 화면 「내 PC 연결」에서 연결 키 만들기 ② 저장소 폴더에서 명령 한 줄 ③ 물으면 키 붙여 넣기.
- G2. 막히면 **무엇을 어디서 고치라는 말**이 그 자리에 나온다(점검 명령·화면).
- G3. 자체 설치(사내망) 배포에서도 같은 방식으로 된다 — 킷을 D'Flow 서버가 직접 내려 준다(GitHub 불필요).
- G4. 기존 손 설치 길(`install.sh` + `.env` 직접 작성)은 그대로 동작한다.

**비목표**
- 로컬 러너·기기 등록·웹에서 PC 원격 제어(`docs/agent-office/local-runner-upgrade-plan.md` — 별도 계획).
- Windows 네이티브(PowerShell) 설치기. Windows 는 지금처럼 Git Bash 또는 WSL 에서 같은 명령을 쓴다.
- 서버의 스코프 규칙 변경(`work:claim` 이 조회를 포함하게 하는 것). 화면 기본값·설명을 고쳐 푼다(§6.2 D4).
- 계정 추가 기본 권한을 「멤버」로 바꾸는 것. 최소 권한 기본값은 두고 안내를 단다(§6.4 D3).
- Claude Code·git·jq 자체의 설치 자동화. 없으면 무엇을 깔라고 알려 주는 데까지.

**해서는 안 되는 것(anti-goal)**
- 토큰이 명령줄·셸 기록·화면 출력·로그에 남는 것. 토큰은 프롬프트(숨김 입력) 또는 환경변수로만 받는다.
- 사용자의 `~/.claude/settings.json` 을 조용히 망가뜨리는 것. 백업 없이 쓰지 않고, 읽을 수 없는 JSON 이면 손대지 않는다.
- 킷 묶기가 실패했는데 운영 빌드가 성공하는 것(연결 명령이 404 인 채로 배포). 운영·CI 빌드는 실패해야 한다.
- 권한 판정을 느슨하게 하는 것.

## 4. 접근 — 세 가지 가운데 B

| | 방식 | 사용자가 하는 일 | 만드는 양 | 판정 |
|---|---|---|---|---|
| A | 함정만 정리(화면 문구·기본값·매뉴얼·doctor) | 지금과 같은 8~10단계. 헷갈리는 곳만 준다 | 작음 | 손으로 하는 일이 그대로 남는다 — "아주 쉽게"에 못 미친다 |
| **B** | **한 줄 연결** — A 전부 + 화면이 명령을 만들어 주고, 명령 하나가 설치·`.env`·훅·점검을 한다 | 3단계 | 중간~큼 | **선택.** 착수 전에 끝낼 수 있는 가장 쉬운 길 |
| C | 로컬 러너(PC 프로그램 + 기기 등록) | 프로그램 설치 뒤 웹에서 연결 | 매우 큼 | 착수 전에는 무리. B 는 C 로 가는 길을 막지 않는다 |

사용자는 결과("아주 쉽게")를 말했고 방법은 맡겼다 — B 는 이 문서의 판단이다.

## 5. 사용자가 보는 흐름(B)

```
[프로젝트] 팀 › 에이전트 › 위임·승인
  ┌ 상태 줄 ─────────────────────────────────────────────┐
  │ 에이전트 켜짐   감시 없음   [내 PC 연결]   내 토큰      │
  └──────────────────────────────────────────────────────┘
        │ 누르면
        ▼
  ┌ 내 PC 연결 ─────────────────────────────────────────┐
  │ ① 연결 키 만들기                                      │
  │    이 PC 이름 [ 맥북            ]  [연결 키 만들기]     │
  │    dflow_pat_ab12…              [복사]  ← 한 번만 보임  │
  │    (이미 키가 있으면 이 단계는 건너뜁니다)              │
  │ ② 저장소 폴더에서 이 명령을 실행                       │
  │    curl -fsSL https://…/api/kit/connect.sh | sh -s -- \ │
  │      --server https://… --project 1a2b…      [복사]    │
  │    Windows 는 Git Bash 또는 WSL 에서 실행합니다         │
  │ ③ 키를 물으면 붙여 넣기 → 「연결 준비 완료」가 나오면 끝 │
  │    [연결 확인]  ✓ 방금 이 키로 접속했습니다              │
  │ ▸ 직접 설정하기(서버 주소·프로젝트 ID·.env 예시)        │
  └──────────────────────────────────────────────────────┘
```

터미널에서는 이렇게 보인다(성공):

```
$ curl -fsSL https://d-flow.example/api/kit/connect.sh | sh -s -- --server https://d-flow.example --project 1a2b…
D'Flow 에이전트 연결 — 저장소: /Users/me/work/mes
  ✓ 필요한 도구: git curl jq tar
  ✓ 스킬 설치: .claude/skills (dflow-work 외 6)
D'Flow 연결 키를 붙여 넣고 Enter (화면에 보이지 않습니다):
  ✓ .env 작성 (DFLOW_API_BASE · DFLOW_PROJECT_ID · DFLOW_PATS)
  ✓ 실시간 신호 훅 등록: ~/.claude/settings.json (백업: settings.json.dflow-bak)
  ✓ 서버 인증: me@example.com · 키 「맥북」
  ✓ 권한: 조회 · 착수
  ✓ 프로젝트: MES 재구축 (멤버)
연결 준비 완료. 다음: ① 바뀐 파일을 커밋합니다 ② 이 폴더에서 claude 를 열고 /dflow-work 를 입력합니다
```

## 6. 설계

### 6.1 킷을 서버가 내려 준다

- **공개 라우트 `GET /api/kit/[file]`** 가 세 파일만 내려 준다: `connect.sh`, `dflow-kit.tgz`(지금 `scripts/kit-build.sh` 의 산출물 그대로), `VERSION`. 그 밖의 이름은 404. 응답은 `Cache-Control: no-store`.
  - `public/` 정적 파일로 두지 않는 이유: 인증 미들웨어가 `/kit/…` 를 로그인으로 보낸다(`src/middleware.ts:84` matcher — 제외는 `api`·`login`·`share/`·`invite/`·이미지 확장자뿐). matcher 는 세션 검증과 한 몸이라 넓히지 않는다는 방침이 있고(`src/lib/http/securityHeaders.ts:10-11`), matcher 를 글자 그대로 고정한 테스트도 있다. `/api/**` 는 원래 라우트가 스스로 인증을 정하는 자리다.
  - `api/v1` 아래에는 두지 않는다(`tests/skills/api-paths-frozen.test.ts` 가 v1 경로를 고정한다). 관문 목록 `tests/gates/manifest.ts` 에 `public` 가드와 사유를 적고 `CORE_ROUTE_ALLOW` 에 올린다.
  - 파일이 번들에 없으면(묶기를 건너뛴 개발 서버) 404 와 "이 서버에는 킷이 없습니다"를 낸다 — 빈 파일이나 HTML 을 내지 않는다.
- 빌드 때 킷을 묶어 `kit-dist/` 에 둔다(git 에 올리지 않는다 — .gitignore). 새 스크립트 `scripts/kit-pack.mjs` 가 `sh scripts/kit-build.sh <임시 폴더>` → `tar czf` 를 하고 `connect.sh`·`VERSION` 을 옆에 둔다. `next.config.ts` 의 `outputFileTracingIncludes`(이미 쓰고 있다)에 `kit-dist/**` 를 그 라우트용으로 더해 서버리스 번들·standalone 산출물에 싣는다.
  - `package.json` 의 `prebuild` 에 건다. **묶기에 실패하면 어느 빌드든 실패한다**(운영·CI·자체 설치 모두 — 연결 명령이 404 인 배포를 만들지 않는다). `sh`·`tar` 가 없는 개발 PC 만 `DFLOW_KIT_SKIP=1` 로 건너뛸 수 있다.
  - `predev`(지금의 env 점검 뒤)에는 실패해도 경고만 찍는 모드로 건다 — 로컬에서도 연결 명령을 시험할 수 있게.
  - `kit-build.sh` 의 VERSION 은 git 이 없어도 나오게 한다: `DFLOW_KIT_SOURCE` 환경변수 → `git rev-parse` → `unknown` 순. `kit-pack.mjs` 는 `VERCEL_GIT_COMMIT_SHA` 앞 8자를 넘긴다.
- **D1(이 문서의 판단): 킷은 로그인 없이 내려받는다.** 연결 명령이 로그인 없이 돌아야 하고, 킷에는 비밀값이 없으며(스킬 지시문·셸 스크립트), 이 저장소가 지금 공개다. 저장소를 비공개로 돌릴 계획이 있으면 토큰을 먼저 받고 인증해 내려받게 바꿀 수 있다(후속).
- 킷이 늘 서버와 같은 판이므로 "계약 버전 불일치 → 킷 갱신"은 **연결 명령을 `--update-skills` 로 다시 실행**하는 것으로 끝난다(§6.2).

### 6.2 연결 스크립트 `kit/connect.sh`(신규)

`curl -fsSL <서버>/api/kit/connect.sh | sh -s -- --server <서버> --project <UUID> [--no-hooks] [--update-skills]` — 프로젝트 저장소 안에서 실행한다. POSIX sh.

1. 인자 검사: `--server`(http/https), `--project`(UUID 꼴) 필수. 틀리면 사용법과 "에이전트 화면의 「내 PC 연결」에서 명령을 복사하세요"를 찍고 2.
2. 자리 검사: git 저장소 안이 아니면 "프로젝트 저장소 폴더에서 실행하세요"로 2. 저장소 최상위를 대상으로 삼는다.
3. 도구 검사: `git curl jq tar` 가 없으면 OS 별 설치 명령과 함께 2. `node`·`gh`·`claude` 는 없으면 경고만(무엇에 필요한지 한 줄).
4. `<서버>/api/kit/dflow-kit.tgz` 를 임시 폴더에 받아 푼다. 받은 것이 gzip 이 아니면(로그인 화면·오류 HTML) 풀지 않고 "서버 주소를 확인하세요 / 서버가 옛 판이면 운영자에게"로 6.
   - **스킬이 저장소에 이미 커밋돼 있으면(`.claude/skills/dflow-work` 가 git 추적 중) 스킬·`.claude/settings.json`·버전 표식을 건드리지 않는다.** 여러 명이 한 저장소를 쓸 때 사람마다 공유 파일을 바꿔 충돌하는 커밋을 만들지 않게 한다(지금 `install.sh` 는 스킬을 지우고 다시 복사하고, 그 PC 의 git 경로 규칙과 배포마다 바뀌는 버전 표식을 쓴다). "스킬은 저장소에 있는 것을 씁니다"를 찍는다.
   - 스킬이 없거나 추적되지 않으면(저장소의 첫 사람) 킷의 `install.sh <저장소 최상위>` 를 돌리고, 끝에 "바뀐 파일을 커밋해 팀과 공유하세요"를 알린다.
   - `--update-skills` 는 커밋돼 있어도 다시 설치한다(팀에서 한 사람이 갱신해 커밋하는 용도).
   - 훅 파일(`~/.dflow/hooks/heartbeat.sh`)은 사용자 PC 의 것이라 어느 경우든 킷의 것으로 맞춘다(`--no-hooks` 가 아니면).
5. 토큰 받기: 환경변수 `DFLOW_TOKEN` → 없으면 `/dev/tty` 에서 숨김 입력. 둘 다 안 되면(터미널 없음) 방법을 알려 주고 2. 형식(`dflow_pat_…`)이 아니면 다시 묻는다(3회). `.env` 에 이미 토큰이 있고 빈 입력이면 기존 토큰을 그대로 쓴다.
6. `.env` 작성: `DFLOW_API_BASE`·`DFLOW_PROJECT_ID`·`DFLOW_PATS` 세 키를 넣거나 바꾼다. 다른 줄(앱이 쓰는 값 포함)은 그대로 둔다. 토큰이 바뀌면 `DFLOW_AS` 줄은 비운다(옛 prefix 가 남으면 "맞는 토큰 없음"이 된다). 권한 600.
   - **`.env` 가 git 에 올라가 있으면(추적 중) 멈춘다** — 토큰을 쓰면 저장소에 올라간다. `git rm --cached .env` 를 안내하고 2.
   - `.env` 의 백업 파일은 만들지 않는다(저장소 안의 백업은 `.gitignore` 에 걸리지 않아 옛 토큰이 커밋될 수 있다). 바꾸는 것은 `DFLOW_` 세 키뿐이고 키는 화면에서 다시 만들 수 있다.
   - `.gitignore` 에 `.env` 가 없으면 넣는다(스킬 설치를 건너뛴 경우에도).
7. 훅 등록(`--no-hooks` 가 아니면): `~/.claude/settings.json` 이 없으면 `{}` 로 만들고, 있으면 `settings.json.dflow-bak` 으로 백업(이미 있으면 덮지 않음)한 뒤 jq 로 `hooks.PostToolUse` 에 heartbeat 원소를 **없을 때만** 더한다(기존 원소·다른 키 보존). JSON 을 읽을 수 없으면 손대지 않고 손 등록 방법을 찍는다(경고, 계속 진행).
8. 점검: `dflow.sh doctor --strict`(§6.3). 통과면 "연결 준비 완료"와 다음 할 일 두 줄, 아니면 doctor 가 찍은 문제를 그대로 두고 1.
9. 토큰은 어떤 경우에도 출력하지 않는다. 임시 폴더는 끝날 때 지운다.

**D2(이 문서의 판단): 훅을 자동 등록한다.** 손 JSON 병합이 가장 자주 빠지는 단계다. 백업과 "없을 때만 추가"로 되돌릴 수 있게 하고 `--no-hooks` 로 끌 수 있다.

`kit/install.sh` 도 손본다: 끝의 "다음 단계" 안내를 지금 동작에 맞춘다(doctor 는 `.env` 를 스스로 읽으므로 `(set -a; …)` 를 뺀다, 토큰은 두 권한이 필요하다는 말, 연결 스크립트 안내). `kit-build.sh` 는 `connect.sh` 를 킷에 싣는다.

### 6.3 점검 명령 `dflow.sh doctor`

서버 변경 없이 `/api/v1/agent/me` 응답(`scopes`·`projects[{id,name,role}]`·`token_expires_at`)으로 다음을 더 본다. 문제마다 **무엇을 어디서 고치는지** 한 줄을 붙인다.

| 점검 | 문제일 때 찍는 말(요지) |
|---|---|
| 서버에 닿는가 | "서버에 닿지 않습니다 — `.env` 의 DFLOW_API_BASE(=…)를 확인하세요" (인증 실패와 구별) |
| 인증 | "연결 키가 틀렸거나 만료·폐기됐습니다 — 에이전트 화면 「내 PC 연결」에서 새로 만드세요" |
| 권한 두 칸 | "이 키에는 「착수」(또는 「조회」) 권한이 없습니다 — 「내 PC 연결」에서 만든 키는 두 권한이 함께 들어갑니다" |
| 프로젝트 | `DFLOW_PROJECT_ID` 가 접근 가능 목록에 없으면: "이 프로젝트에서 에이전트를 쓸 수 없습니다. 원인은 셋 중 하나 — ① 프로젝트 권한이 「조회」(관리자에게 멤버 권한 요청) ② 프로젝트의 에이전트 기능이 꺼짐(관리자: 프로젝트 설정 › 모듈·메뉴) ③ 키의 허용 프로젝트에 없음. 지금 쓸 수 있는 프로젝트: …" · 비어 있으면 "DFLOW_PROJECT_ID 가 없습니다" |
| 만료 임박 | 7일 안이면 경고 |
| 훅 | `~/.dflow/hooks/heartbeat.sh` 가 없거나 `~/.claude/settings.json` 에 등록이 없으면: "오피스에 실시간 상태가 보이지 않습니다 — 연결 명령을 다시 실행하세요" (경고) |
| 자리 | git 저장소 최상위가 아니거나 `.claude/skills/dflow-work` 가 없으면 경고 |

- 끝에 한 줄 요약: "연결 준비 완료" 또는 "문제 N건 · 경고 M건".
- 종료 코드는 지금처럼 0 이 기본이다(다른 스킬이 doctor 출력을 읽는다 — 호환). `--strict` 를 주면 문제가 있을 때 1. 연결 스크립트만 `--strict` 를 쓴다.
- 기존 출력 줄(`base:`, `프로필 N: …`)의 형식은 유지한다(테스트·스킬이 읽는다).

### 6.4 화면

**(a) 에이전트 화면 「내 PC 연결」** — `src/components/agent-hub/` 에 새 컴포넌트. `HubStatusBar` 에 단추를 두고 누르면 접이식 패널(또는 모달)을 연다. 프로젝트 멤버 이상 모두에게 보인다(이 화면 자체가 멤버 이상).
- ① 연결 키 만들기: PC 이름 한 칸 → 기존 액션 `createAgentToken({ name, workspaceId, projectIds: [이 프로젝트], scopes: ['work:read','work:claim'], expiresDays: 90 })`(`src/app/actions/agentTokens.ts:35`). 키는 한 번만 보이고 복사 단추가 있다(복사 실패 때는 2.0 의 선택 창 `CopyText`). 새 서버 액션은 만들지 않는다.
  - 키 이름은 폐기된 키까지 포함해 유일해야 한다(`supabase/migrations/0035_integration_credentials.sql:32-33`). 패널은 내 키 목록을 보고 겹치지 않는 이름을 미리 채운다(예: 「맥북」이 있으면 「맥북 2」). 그래도 겹치면 액션이 DB 원문 대신 "같은 이름의 키가 이미 있습니다(폐기된 키 포함)"를 돌려준다(`agentTokens.ts:82-85` 의 유일 위반 23505 를 가른다).
- ② 명령: `window.location.origin` 과 프로젝트 ID 로 조립한다(패널을 연 뒤 클라이언트에서만 그린다 — 하이드레이션 불일치 없음). 복사 단추. Windows 한 줄 안내.
- ③ 연결 확인: 기존 액션 `listMyAgentTokens()` 가 돌려주는 `last_seen_at`(DB 의 `last_used_at`)으로 "방금 이 키로 접속했습니다 / 아직 접속 기록이 없습니다"를 보여 준다(doctor 의 `/me` 호출이 `last_used_at` 을 갱신한다 — `src/lib/authz/credentials.ts:169`).
- 「직접 설정하기」 접이식: 서버 주소·프로젝트 ID(각각 복사 단추)와 `.env` 예시. P4 를 여기서 푼다.
- 문구는 `src/lib/i18n/dict/agentsUi.ts` 에 한국어로.

**(b) 계정 화면 토큰 발급(`MyTokensSection`)**
- 기본 체크를 두 칸 모두로(P1). `claim` 설명에서 "조회 포함"을 빼고 사실대로 쓴다(P2). 한 칸만 고르면 "에이전트를 연결하려면 두 칸이 모두 필요합니다"를 보인다.
- 발급 결과 아래에 한 줄: "이 키는 프로젝트의 에이전트 화면 「내 PC 연결」 안내에서 씁니다"(P3).
- **D4(이 문서의 판단): 서버 규칙은 바꾸지 않는다.** `claim` 이 조회를 포함하게 서버를 풀면 이미 발급된 `claim` 전용 토큰의 권한이 넓어진다. 기본값과 설명을 고치는 쪽이 권한을 건드리지 않는다.

**(c) 계정 추가(`AccountsManager`)**
- 「이 프로젝트 권한」 아래에 안내 한 줄: "조회는 읽기만 합니다. 실적 입력·이슈 등록·에이전트 연결을 할 사람은 멤버 이상으로 주세요"(P6).
- **D3(이 문서의 판단): 기본값 「조회」는 그대로 둔다.** 최소 권한 기본값을 바꾸는 것은 권한 정책 결정이라 안내로 푼다. doctor 와 에이전트 대기 사유가 원인을 말해 준다.

### 6.5 문서

- `src/content/manual/11-agents.md`: "설치·연결은 다루지 않습니다"를 지우고 **「내 PC 의 에이전트 연결하기」** 절을 넣는다 — 준비물(Claude Code 설치·로그인, git, jq), 세 단계, Windows, 막혔을 때 표(doctor 문구별 조치), 관리자가 먼저 해 둘 것(기능 켜기 두 곳, 멤버 권한, 개인 담당자 지정). `01-getting-started.md:505` 의 참조가 이 절을 가리키게 한다. `npm run manual:build`.
- `kit/README.md`: 설치 절을 연결 명령 중심으로 다시 쓴다(없는 저장소 clone 삭제 — P7). 손 설치는 "직접 설정" 절로 남긴다. 토큰은 두 권한이 필요하다는 말을 넣는다.
- `docs/agent-office/` 의 기존 안내서들은 손대지 않는다(이력 문서). 이 설계서를 정본으로 가리키는 한 줄만 `agent-office-four-pc-guide.md` 머리에 둔다.

## 7. 검증

- 셸: 기존 방식(가짜 curl·격리 HOME — `tests/skills/dflow-handoff-spec.test.ts`)으로 `connect.sh` 와 doctor 를 실제 실행한다. 성공 경로, 토큰이 출력·파일명·기록에 남지 않음, `.env` 다른 줄 보존·백업, settings.json 다른 키 보존·중복 등록 없음·깨진 JSON 은 손대지 않음, 다시 실행해도 같은 결과, 실패 경로(저장소 밖·도구 없음·받기 실패·토큰 형식·401·권한 한 칸·프로젝트 없음)의 문구와 종료 코드.
- 화면: 실제 사전으로 컴포넌트 구동 — 두 권한으로 이 프로젝트에 한정해 발급을 부르는지, 명령에 origin·프로젝트 ID 가 들어가는지, 키가 한 번만 보이는지, 연결 확인 문구.
- 빌드: `npm run build` 뒤 `kit-dist/` 세 파일이 생기고, 서버를 띄워 세션 없이 `/api/kit/connect.sh`·`/api/kit/dflow-kit.tgz` 를 curl 로 받는다. **상태 코드만 보지 않는다** — 리다이렉트를 따라가면 로그인 화면의 200 으로 거짓 통과한다. 내용이 `#!/bin/sh` 로 시작하는지, gzip 인지, 풀어서 `install.sh` 가 도는지 본다. 없는 이름은 404 인지도.
- 끝에서 끝: 로컬 개발 서버에서 화면이 만든 명령을 그대로 빈 저장소에 실행(가짜 토큰이면 doctor 가 인증 실패를 정확히 말하는 데까지). 진짜 토큰으로 "연결 준비 완료"까지 가는 확인은 운영 배포 뒤 사용자 PC 한 대에서 한다.
- 전체: lint · typecheck · `npm test` · `npm run build`.

## 8. 건드리는 곳

| 곳 | 변경 |
|---|---|
| `scripts/kit-pack.mjs`(신규), `package.json`(`prebuild`·`predev`), `.gitignore`, `next.config.ts`(`outputFileTracingIncludes`) | 킷 묶기 |
| `src/app/api/kit/[file]/route.ts`(신규), `tests/gates/manifest.ts` | 공개 라우트 |
| `src/app/actions/agentTokens.ts` | 이름 중복 오류 문구(권한 판정은 그대로) |
| `.claude/skills/dflow-poll/scripts/poll.sh`, `kit/hooks/heartbeat.sh`, `kit/.env.example` | `.env` 읽기 규칙(§10.1) |
| `scripts/kit-build.sh` | VERSION 의 git 의존 제거, `connect.sh` 싣기 |
| `kit/connect.sh`(신규), `kit/install.sh`, `kit/README.md` | 연결 스크립트·안내 |
| `.claude/skills/dflow-work/scripts/dflow.sh` | doctor 확장(`--strict`) |
| `src/components/agent-hub/`(새 패널 + `HubStatusBar`), `src/components/account/MyTokensSection.tsx`, `src/components/admin/AccountsManager.tsx`, `src/lib/i18n/dict/*` | 화면·문구 |
| `src/content/manual/11-agents.md`·`01-getting-started.md`·`chapters.generated.json` | 매뉴얼 |
| `tests/skills/*`, `tests/components/*` | 테스트 |

UI 위험 파일(`globals.css`·레이아웃·`src/components/app/*`)과 인증 미들웨어는 건드리지 않는다. 마이그레이션·새 서버 액션 없음. 새 라우트는 `/api/kit/[file]` 하나(공개·읽기 전용·DB 를 읽지 않는다). `prebuild` 추가는 운영 배포 경로를 바꾸므로 CI 와 운영 빌드에서 킷이 실제로 묶였는지 배포 뒤 `/api/kit/VERSION` 으로 확인한다.

## 9. 만드는 사람에게 맡기는 것

- 패널을 접이식으로 할지 모달로 할지, 단추·문구의 정확한 낱말.
- `connect.sh` 의 출력 모양(✓ 줄의 정확한 글자), 내부 함수 구조.
- doctor 경고의 정확한 문구 — 표의 요지를 지키면 된다.
- 테스트 파일을 어떻게 나눌지.

## 10. 새 사용자 따라 하기 결과에서 더 고칠 것

새로 투입된 개발자 역할로, 사용자가 실제로 받는 자료(킷 안내서·앱 매뉴얼·스킬 문서·스크립트 출력)만 보고 격리된 폴더에 설치를 따라 했다(2026-12-15).
문서만으로는 연결을 끝내지 못했다 — 손으로 치는 명령 11개, 손으로 고치는 파일 2개, 웹에서 복사해 올 값 3개, 스스로 판단해야 하는 갈림길 11곳, 소스를 봐야 풀린 곳 4곳.
아래는 그중 이 설계가 아직 다루지 않은 것이다(코드에서 다시 확인함).

| # | 문제 | 근거 |
|---|---|---|
| P10 | 작업 목록이 아무 말 없이 빈다 — 프로젝트 ID 오타·조회 전용·기능 꺼짐·토큰 허용 범위 밖·위임 안 함 다섯 경우 모두 출력 0줄·종료 코드 0 | `dflow.sh` `cmd_list` |
| P11 | doctor 가 401·404·5xx·네트워크 실패를 모두 "인증 실패" 한 가지로 찍고 종료 코드 0 으로 끝난다 | `dflow.sh` `cmd_doctor` — `api_raw … \|\| { printf '… 인증 실패' }` |
| P12 | `.env` 를 셸 스크립트로 실행한다 — 저장소에 앱용 `.env` 가 있으면 그 줄들이 명령으로 실행되고(`Portal: command not found`), 토큰 줄에 공백·`Bearer ` 가 섞이면 토큰 전체가 오류 문구로 화면에 찍힌다 | `dflow.sh:58`, `.claude/skills/dflow-poll/scripts/poll.sh:81`, `kit/hooks/heartbeat.sh:82` (`set -a; . 파일`) |
| P13 | 토큰이 셸 환경에 있으면 `.env` 전체를 건너뛴다 — `.env` 의 `DFLOW_PROJECT_ID` 도 안 읽히는데 오류는 ".env 에 DFLOW_PROJECT_ID 를 넣으세요"다 | `dflow.sh:56-59` |
| P14 | 참조 해석이 실패해도 그대로 진행한다 — `_id=$(resolve_ref …)` 에서 `die` 가 서브셸만 끝낸다. 빈 id 로 API 를 부른다 | `dflow.sh:239·324·341·367·423·454` |
| P15 | 토큰이 없을 때 엉뚱한 둘째 줄(`DFLOW_AS= 에 맞는 토큰이 없습니다`)이 따라 나온다 | `dflow.sh` `pick_token` 경로 |
| P16 | `install.sh` 가 `gh`·`node` 가 없으면 설치를 거부한다 — 둘 다 일부 기능에만 쓴다(`gh` 는 없으면 건너뛰게 이미 돼 있다, `dflow.sh:436`) | `kit/install.sh:18` |
| P17 | `install.sh --hooks <리포>` 순서로 쓰면 `대상 폴더 없음: --hooks` | `kit/install.sh:9·59` |
| P18 | 킷 안의 문서가 서로, 그리고 실제와 다르다 — 토큰 화면 이름이 넷, 프로젝트 ID 용도 설명, 계약 버전(2.2/2.4/2.5), 스킬 수(6/7), 출력 예시, "토큰 제외"라며 토큰이 찍히는 `env \| grep DFLOW`, tmux 의존 누락, 없는 절 참조 | `kit/README.md`, `kit/.env.example`, `.claude/skills/dflow-work/README.md`·`references/troubleshooting.md` |

### 10.1 스크립트 견고성(§6.2·§6.3 에 더한다)

- **`.env` 는 실행하지 않고 읽는다(P12·P13).** `dflow.sh`·`poll.sh`·`heartbeat.sh` 가 같은 규칙의 작은 읽기 함수를 쓴다: `DFLOW_` 로 시작하는 키의 `KEY=값`·`export KEY=값` 줄만 받고, 값 양끝의 따옴표 한 쌍과 앞뒤 공백·CR 을 뗀다. 그 밖의 줄·주석은 건드리지 않는다. 이미 환경에 있는 키는 덮지 않되 **키마다** 판단한다(환경에 토큰이 있어도 `.env` 의 프로젝트 ID 는 읽는다). 세 스크립트는 각각 따로 배포되므로(훅은 `~/.dflow/hooks`) 함수를 세 곳에 같은 모양으로 두고 테스트가 세 곳을 같은 입력으로 본다.
- **빈 목록 안내(P10).** `list` 가 0건이고 표준오류가 터미널이면 표준오류로 확인할 것(위임 체크·개인 담당자·`doctor`)을 알린다. 표준출력(스크립트가 읽는 표)은 그대로다.
- **오류 뒤 한 줄 처방.** `api_raw` 가 서버 본문을 찍은 뒤 표준오류로 한 줄을 더한다 — 401(키가 틀렸거나 만료·폐기), 403 `insufficient_scope`(두 권한이 든 새 키), 403 `forbidden_role`(관리자에게 멤버 권한 요청), 404(주소가 틀렸거나 에이전트 기능 꺼짐), 네트워크(시도한 주소). 종료 코드는 그대로.
- `.env` 가 없거나 저장소 최상위가 아닐 때: "현재 폴더에 `.env` 가 없습니다(<경로>) — 저장소 최상위에서 실행하거나 연결 명령을 실행하세요". 토큰이 `dflow_pat_` 로 시작하지 않으면 보내기 전에 알린다.
- **지시문의 소싱도 없앤다(P12 의 남은 길 — Task 1 구현 중 확인).** `/dflow-team`·`/dflow-merge`·`dflow-work` 의 지시문 19곳이 `set -a; . ./.env; set +a` 를 앞에 붙이라고 한다. `dflow.sh` 호출에는 필요 없으니 지우고, `.env` 의 값을 셸에서 직접 쓰던 곳은 새 명령 `dflow.sh env <KEY>`(토큰이 아닌 다섯 키만 — 서버 주소·프로젝트 ID·프로젝트 맵·키 선택·자동 머지)로 읽는다.
- P14: `resolve_ref` 호출부 여섯 곳에 `|| exit $?`. P15: 토큰이 없을 때는 그 한 줄만 찍고 끝낸다.
- `install.sh`(P16·P17): `gh`·`node` 는 없으면 경고(무엇에 필요한지)로 낮추고 `git curl jq` 만 필수로 둔다. `--hooks` 는 어느 자리에 써도 받는다.

### 10.2 문서(§6.5 에 더한다)

- 토큰 화면 이름을 실제 이름 「개인 액세스 토큰(PAT)」으로 통일하고, 권한은 두 칸이 모두 필요하다고 적는다(킷 안내서·`install.sh` 안내·`.env.example`·`dflow-work/README.md`·`troubleshooting.md`).
- `.env.example` 의 프로젝트 ID 설명을 "이 저장소가 맡는 D'Flow 프로젝트 — 목록·착수·감시가 이 값으로 거른다"로 고친다.
- `dflow-work/README.md`: 계약 버전·스킬 수·출력 예시를 실제에 맞추고, 토큰이 찍히는 `env | grep DFLOW` 를 `dflow.sh profiles`(토큰 값을 내지 않는다)로 바꾼다. `troubleshooting.md` 의 빈 목록 표를 doctor 중심으로 고친다. tmux 의존과 없는 절 참조를 바로잡는다.

### 10.3 이번에 하지 않는 것

- `list` 출력에 작업 코드 열을 더하는 것(다른 스크립트가 열 위치로 읽는다 — 형식 변경은 따로).
- `install.sh` 가 저장소의 공유 파일 `.claude/settings.json` 에 PC 마다 git 절대경로 허용 한 줄을 더하는 동작(`/dflow-team` 워커에 필요하다 — 그대로 둔다).

## 11. builder check 반영(2026-12-15)

이 문서만 받은 사람이 구현 계획을 세울 수 있는지 한 번 점검했다. 질문 셋과 문서·코드 불일치 넷이 나왔고, 사용자에게 되물어야 할 것은 없었다 — 아래는 이 문서의 판단이다.

| 지적 | 판단 |
|---|---|
| `public/kit/` 은 로그인 없이 받을 수 없다(미들웨어가 `/login` 으로 보낸다) — 문서대로면 연결 명령이 로그인 화면 HTML 을 실행한다 | 공개 API 라우트 `/api/kit/[file]` 로 바꿨다(§6.1). 인증 matcher 는 건드리지 않는다 |
| 한 저장소를 여러 명이 쓰면 사람마다 스킬·공유 설정·버전 표식을 바꿔 충돌하는 커밋이 생긴다 | 스킬이 이미 커밋된 저장소에서는 `.env`·훅·점검만 한다. 갱신은 `--update-skills`(§6.2-4) |
| 자체 설치 빌드에는 `VERCEL`·`CI` 가 없어 킷 묶기 실패가 경고로 넘어간다 | 묶기 실패는 어느 빌드든 실패. 건너뛰기는 `DFLOW_KIT_SKIP=1` 뿐(§6.1) |
| 액션 이름이 `createAgentToken`, 접속 시각은 `last_seen_at` | 문서를 실제 이름으로 고쳤다(§6.4) |
| 같은 이름으로 키를 다시 만들면 DB 원문 오류가 보인다 | 패널이 겹치지 않는 이름을 채우고, 액션이 유일 위반을 사람 말로 돌려준다(§6.4) |
| `.env.dflow-bak` 은 `.gitignore` 에 걸리지 않아 옛 토큰이 커밋될 수 있다 · `.env` 가 추적 중인 저장소 | 백업을 만들지 않는다. `.env` 가 추적 중이면 멈춘다(§6.2-6) |
| "200 인지 확인"은 로그인 화면의 200 으로 거짓 통과한다 | 내용(셔뱅·gzip)까지 본다(§7) |

**확인하지 못한 채 가는 것**: Windows(Git Bash·WSL)에서의 숨김 입력과 `$HOME` 위치, 자체 설치(standalone) 산출물에 `kit-dist/` 가 실리는지, 실제 운영 서버에서 진짜 키로 "연결 준비 완료"까지 가는 길. 앞의 둘은 구현 뒤에도 이 PC 에서 확인할 수 없어 매뉴얼에 미확인으로 적고, 마지막은 배포 뒤 사용자 PC 한 대에서 확인한다.
