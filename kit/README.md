# dflow-kit — D'Flow 에이전트 스킬 배포 킷

D'Flow(작업 관리) 와 Claude Code 를 잇는 스킬 묶음. **D'Flow 리포 없이** 어느 PC·어느 프로젝트 리포에서든
`/dflow-dev`, `/dflow-poll`, `/dflow-merge`, `/dflow-team`, `/dflow-wbs-nlevel`, `/dflow-export` 를 쓸 수 있게 한다.

정본은 D'Flow 리포 `.claude/skills/dflow-*` 이고 이 킷은 `scripts/kit-build.sh` 가 만든 산출물이다.
킷에서 스킬을 고치지 말 것 — 다음 빌드에 덮인다. 고칠 건 D'Flow 리포에.

## 처음 한 번만 연결하기

1. 웹에서 프로젝트의 **에이전트 → 위임·승인 → 내 PC 연결 → AI에게 보낼 설정 요청 복사**를 누른다.
2. 신뢰하는 개발 저장소를 연 Claude Code 또는 Codex에 붙여 넣는다. Node.js 20 이상과 Git 이 필요하다(macOS·Linux·WSL. Windows 는 Git for Windows 가 설치된 PC 에서 확인 중). jq 가 없으면 실행기가 설치한다(Windows 는 winget, macOS 는 brew) — Windows 에서 새로 설치했다면 연결이 끝난 뒤 IDE 를 한 번 다시 연다.
3. 같은 브라우저에서 PC에 표시된 번호가 맞는지 보고 연결을 허용한다. 자동으로 열리지 않으면 실행기가 표시한 주소를 그 브라우저에서 연다.
4. **내 작업 고르기 → AI에게 맡기기**를 누른다. 저장 후 **이 작업 시작 요청 복사**를 눌러 개발 AI에 붙여 넣는다.

**터미널에서 직접 실행하기**를 열면 같은 실행기를 명령 한 줄로 직접 설치할 수 있다(macOS·Linux 터미널, Windows PowerShell·Git Bash 공통 — Node 만 쓴다). 이때 저장소 밖이라면 기존 폴더나 복제할 HTTPS 주소를 입력한다.
다음부터 저장소 안에서 `node "$HOME/.dflow/agent.mjs"`로 다시 연다. Claude Code의 작업 확인·자동 작업·팀 도움말, Codex의 작업 조회를 선택할 수 있다.
자동 작업은 승인된 다른 브랜치도 병합할 수 있으므로 한 건만 처리하려면 해당 작업의 요청을 복사한다.
`sh` 가 없는 셸(Windows PowerShell 등)에서는 `node "$HOME/.dflow/agent.mjs" dflow <인자>` 로 `dflow.sh` 를 부른다(예: `… dflow list --scope assigned`). 출력과 종료 코드는 `dflow.sh` 그대로다.

승인 전에는 PC에서 키를 생성하고 브라우저에 접두사와 해시만 보낸다. 시작 요청은 10분간 유효하다.
AI 설정 요청의 실행기는 약 2분 30초 동안 등록을 기다린다. 직접 설치할 때는 허용 후 터미널에서 Enter를 누른다. 승인이 늦거나 설치에 실패했다면 계정에서 사용하지 않는 키를 폐기하고 다시 연결한다.
승인한 키는 프로젝트 하나의 조회·착수·보고에 한해 90일간 유효하다. 로컬 키는 기존 설치 절차대로 Git에서 제외한 `.env`에 둔다.
설정 요청은 기존 키를 덮어쓰지 않는다. 브라우저 저장소를 쓸 수 없으면 아래 직접 입력 경로를 쓴다.

### 팀 공통 개발 환경

저장소의 `.dflow/project.json`에 명령별 인자 배열을 둔다. [D'Flow 자체의 설정](../.dflow/project.json)도 같은 형식이다.

```json
{
  "node": 22,
  "setup": [["npm", "ci"]],
  "test": ["npm", "test"],
  "build": ["npm", "run", "build"],
  "start": ["npm", "run", "dev"]
}
```

`test` 는 이 프로젝트의 검사 명령이다. `dflow.sh check`·`dflow.sh rehearse` 와 개발·머지 스킬의 게이트가 이 명령 하나를 쓰고,
돌린 결과는 완료 보고의 검증 결과로 승인 화면에 실린다. `node` 를 적으면 다른 주 버전에서 돌린 검사에 그 사실이 남는다.

모든 필드는 선택이다. 직접 실행 시 node 주 버전이 맞는지 확인하고 setup 목록을 보여 준 뒤 동의를 받아 순서대로 실행한다.
test, build, start는 메뉴에서 이름을 입력하면 실행한다. AI 설정 요청에서는 AI가 초기 설정 명령을 보여 주고 동의를 받도록 안내한다.

## 기존 방식으로 연결 키 직접 입력

설치는 연결 명령 한 줄이다. 킷은 D'Flow 서버가 직접 내려 주므로 따로 받아 둘 저장소나 폴더가 없다.

1. D'Flow 웹에서 프로젝트의 **에이전트** 화면 → **내 PC 연결** 을 연다.
2. **① 연결 키 만들기** — 이 PC 이름을 확인하고 **연결 키 만들기** 를 눌러 키를 복사한다. 키는 이 창에서 한 번만 보인다.
   키는 「조회」·「착수(claim)」 두 권한이 함께 든 개인 액세스 토큰(PAT)이며 이 프로젝트에만 쓸 수 있다(90일).
3. **② 프로젝트 저장소 폴더에서 이 명령을 실행** — **명령 복사** 로 복사해 **프로젝트 리포 폴더 안에서** 실행한다:

   ```bash
   curl -fsSL <서버>/api/kit/connect.sh | sh -s -- --server <서버> --project <프로젝트 ID> [--no-hooks] [--update-skills]
   ```

4. **③** 터미널이 키를 물으면(화면에 보이지 않는다) 붙여 넣고 Enter. 끝 부분에 `연결 준비 완료` 가 나오면 된다(맨 끝 줄은 `다음: …` 안내다). 경고(⚠)만 있으면 점검 끝 줄이 `문제 0건 · 경고 M건` 이고 그 아래에 `연결 준비 완료 — 경고(⚠)는 지금 연결을 막지 않습니다. 위의 할 일을 확인하세요.` 가 따로 나온다 — 이때도 연결은 된 것이다. 창의 **연결 확인** 으로 서버가 이 키의 접속을 봤는지 확인할 수 있다.
5. Claude Code 를 **리포 루트에서** 열고 `/dflow-work` 를 입력한다 — 스킬은 프로젝트 스코프(`.claude/skills/`)라 cwd 가 리포 루트여야 한다.

연결 명령이 하는 일(이 순서): 인자·저장소·도구(git curl jq tar) 검사 → 서버에서 킷 받기(임시 폴더에만) → 연결 키 받기 →
`<리포>/.claude/skills/dflow-*` 설치(저장소에 이미 커밋돼 있으면 건너뜀) → `~/.dflow/hooks/heartbeat.sh` 설치 → `.gitignore` 에 `.env`(`.env*` 같은 다른 규칙으로 이미 무시되면 그대로) →
`<리포>/.env` 에 `DFLOW_API_BASE`·`DFLOW_PROJECT_ID`·`DFLOW_PATS` 세 줄(다른 줄은 그대로 둔다) → `~/.claude/settings.json` 에 heartbeat 훅 등록 →
서버에서 받은 킷의 `dflow.sh doctor --strict` 로 점검. 같은 명령을 다시 실행해도 같은 결과다.

| 옵션·환경변수 | 뜻 |
|---|---|
| `--no-hooks` | `~/.claude`·`~/.dflow` 의 실시간 신호 훅을 등록하지 않는다(오피스에 실시간 상태가 보이지 않는다) |
| `--update-skills` | 저장소에 커밋된 스킬도 서버의 킷으로 다시 설치한다 — 팀에서 한 사람이 하고 커밋한다 |
| `DFLOW_TOKEN` | 키를 물을 터미널이 없을 때(`stty` 없음 등) 키를 환경변수로 준다. 명령줄에는 쓰지 않는다: `read -rs DFLOW_TOKEN && export DFLOW_TOKEN`. 연결이 끝나면 같은 창에서 `unset DFLOW_TOKEN` — 키가 그 창에서 여는 Claude Code 에 넘어가지 않게(연결 명령도 끝에 `이 터미널에서 unset DFLOW_TOKEN 을 실행하세요` 로 알린다). 터미널도 `DFLOW_TOKEN` 도 없는데 `.env` 에 키가 이미 있으면 묻지 않고 그 키를 그대로 쓴다(`연결 키: 터미널이 없어 키를 묻지 않았습니다 — .env 의 기존 키를 그대로 씁니다`) |

종료 코드: 0 연결 준비 완료 · 1 설치는 됐지만 점검에 문제(✗) · 2 사용법·환경(인자, 저장소 밖, 도구 없음, 키를 받을 길 없음, 키 형식, `.env` 가 git 추적 중, 키가 여럿인 `.env` 에 없는 키 …) · 6 킷을 받거나 설치하지 못함(시간 초과·로컬 파일 쓰기 실패 포함).
`--server` 가 `localhost`·`127.0.0.1`·`[::1]` 이 아닌 `http://` 주소면 키와 스크립트가 암호화 없이 오간다는 경고(⚠)를 내고 계속한다 — `https://` 주소를 쓴다.

`DFLOW_PROJECT_MAP` 으로 여러 프로젝트를 묶은 리포는 **내 PC 연결** 이 만드는 키(그 프로젝트 하나용)로는 점검을 통과하지 못한다 — D'Flow 웹 → 우상단 계정 → **「개인 액세스 토큰(PAT)」** 의 **새 토큰 발급** 에서 **허용 프로젝트** 에 그 프로젝트들을 모두 고르고 두 권한 칸을 켠 키를 만들어 쓴다.

`.env` 의 `DFLOW_PATS` 에 키가 둘 이상이면(`/dflow-team` 구성) 그 가운데 하나를 받았을 때는 토큰 줄과 `DFLOW_AS` 를 그대로 두고(`키가 여럿인 .env — 토큰 줄은 그대로 둡니다`), 어느 것과도 다른 키를 받으면 `.env 의 DFLOW_PATS 에 연결 키가 N개 있는데 받은 키는 그 어느 것과도 다릅니다` 로 아무것도 쓰지 않고 멈춘다(2) — 바꿀 키를 `.env` 의 `DFLOW_PATS` 에서 손으로 바꾸고 다시 실행하거나, 키를 그대로 두려면 키를 물을 때 입력을 비우고 Enter.
점검 줄마다의 뜻과 할 일은 D'Flow 사용자 매뉴얼의 「내 PC 의 에이전트 연결하기」 「막혔을 때」 표에 있다.

저장소에 스킬을 처음 설치한 사람만 `다음: ① 바뀐 파일(.claude/skills · .claude/settings.json · .gitignore · .gitattributes)을 커밋해 팀과 공유합니다` 를 본다.
`.claude/skills/` 는 리포에 커밋하고 기본 브랜치에 push 한다(`/dflow-team` 팀원 워크트리는 `origin` 의 스킬을 쓴다). 팀원은 클론만으로 같은 스킬을 쓰고, 연결 명령으로 자기 `.env` 와 훅만 만든다. `.env` 는 커밋하지 않는다.

## 직접 설치

연결 명령을 쓸 수 없을 때(터미널 정책 등)의 손 설치다. 킷을 서버에서 받아 `install.sh` 를 돌린다:

```bash
mkdir dflow-kit && curl -fsSL <서버>/api/kit/dflow-kit.tgz | tar xz -C dflow-kit
sh dflow-kit/install.sh <대상 리포 경로> [--hooks]
```

install.sh 가 하는 일: 의존 명령 점검(필수 git curl jq · 일부 기능 gh node) → `<리포>/.claude/skills/dflow-*` 복사 →
`.env` 초안 + `.gitignore` 보강 → `.claude/settings.json` 에 워커 허용 목록 병합(git 은 이 PC 의 절대경로) → 다음 단계 안내.
`--hooks` 를 주면 `~/.dflow/hooks/heartbeat.sh` 도 둔다(settings.json 등록은 아래 「좌석표 heartbeat 훅」).

그 다음 사람이 할 일:

1. D'Flow 웹 → 우상단 계정 → **「개인 액세스 토큰(PAT)」** 에서 키를 발급한다. 권한 칸은 **조회(work:read)** 와 **claim/release/완료보고(work:claim)** 두 칸 모두 켠다 — 한 칸이라도 빠지면 목록을 못 보거나 착수하지 못한다(`doctor` 가 알려 준다).
2. `<리포>/.env` 에 `DFLOW_API_BASE`(서버 주소) · `DFLOW_PATS`(위 키) · `DFLOW_PROJECT_ID`(프로젝트 주소 `/p/<UUID>/` 의 UUID) 기입. 키가 둘 이상이면 `DFLOW_AS=<prefix>` 로 이 리포의 키를 고정한다(prefix 는 `dflow.sh profiles` 로 확인. `/dflow-team` 은 비어 있으면 시작할 때 묻고 적는다)
3. 확인: `cd <리포> && sh .claude/skills/dflow-work/scripts/dflow.sh doctor` — `.env` 는 `dflow.sh` 가 직접 읽는다(셸로 실행하지 않는다). 끝 줄이 `연결 준비 완료` 면 된다(경고만 있으면 `문제 0건 · 경고 M건` — 연결은 되며 ⚠ 줄의 할 일만 확인한다).
4. Claude Code 를 **리포 루트에서** 연다 — 스킬은 프로젝트 스코프(`.claude/skills/`)라 cwd 가 리포 루트여야 한다

## 들어 있는 것

| 스킬 | 역할 |
|---|---|
| dflow-work | `dflow.sh` — D'Flow Agent API 래퍼(me/list/show/claim/progress/done/release/doctor). 다른 스킬의 기반 |
| dflow-dev | 작업 1건 개발 사이클(착수 판정→설계→TDD→검증→보고). 규율 정본 `references/dev-discipline.md` 동봉 |
| dflow-poll | `poll.sh` — 에이전트 위임(tags: agent) 작업 감시 → 자동 착수. 낮 시간 반자동 |
| dflow-merge | 승인된 작업 브랜치를 main 에 반영(조상 순서, --no-ff) |
| dflow-team | 팀장. 에이전트 위임 작업을 슬롯 N개 팀원(Orca pane 또는 별도 claude -p 프로세스)에게 나눠 동시에 개발시킨다. 낮 시간 supervised |
| dflow-wbs-nlevel | levels 계약 wbs.md 생성·검증. 계약 문서·골격 샘플 동봉 |
| dflow-export | wbs.md → import payload(v2.1). 기본 dry-run |

사용법과 대화 예시는 각 스킬 폴더의 `SKILL.md`(예: `dflow-team/SKILL.md` 의 "사용 예").

## 갱신

연결 명령 끝에 `--update-skills` 를 붙여 다시 실행한다(저장소에 이미 커밋된 스킬도 서버의 킷으로 다시 설치된다). 팀에서 한 사람이 하고 바뀐 파일을 커밋한다.
손으로 설치했다면 서버에서 킷을 다시 받아 `install.sh` 를 다시 돌린다(위 「직접 설치」).

`doctor` 가 계약 버전 불일치를 알리면 이 절차로 갱신한다. `VERSION` 파일에 빌드 원본(D'Flow 커밋) 이 있다.

## 의존

필수: git · curl · jq(연결 명령은 tar 도 쓴다 — 대부분의 OS 에 기본으로 있다). 일부 기능에만: gh(GitHub CLI, `done --auto-links` 와 리포 생성용) · node 18.17+(dflow-wbs-nlevel·dflow-export 스크립트) ·
tmux(`/dflow-team` 의 터미널 백엔드 — Orca 백엔드를 쓰면 필요 없다). macOS: `brew install jq gh node tmux`.

## Windows(Git Bash)

Git for Windows 의 Git Bash(또는 WSL)에서 같은 연결 명령·`install.sh` 를 쓴다. 이 조합에서의 숨김 입력(`stty`)과 `$HOME` 위치는 아직 실제 Windows PC 에서 확인하지 못했다 — 키를 물을 수 없으면 `DFLOW_TOKEN` 환경변수로 준다. 킷과 설치 대상의 `.gitattributes` 가 스킬 줄끝을
LF 로 고정한다(이미 CRLF 로 받은 클론은 `git add --renormalize .`). `.env` 를 CRLF 로 저장해도 `dflow.sh`·
heartbeat 훅이 `\r` 을 걷어낸다. 네이티브 설치기(`irm https://claude.ai/install.ps1 | iex`)는 `~/.local/bin` 을
PATH 에 넣으라고 경고하므로 그대로 따른다. `/dflow-team` 은 `powershell.exe` 를 쓴다(프로세스 시작 시각·권한 감지).

### Windows 실기 점검표 (확인 중)

Windows 직접 설치(Git for Windows — WSL 없음)는 GitHub 러너에서만 돌려 봤다. 실제 PC 한 대에서 아래 여섯 가지를 확인하기 전까지 화면·매뉴얼은 Windows 를 "확인 중"으로 적는다.

러너에서 확인한 범위(2026-12-22 · windows-latest · Git for Windows 2.56 · Node 22 · 워크플로 `pc-connect`):

- **연결 전 과정** — Git Bash · PowerShell 7 · Windows PowerShell 5.1 에서 각각: 화면의 명령 한 줄 → 실행기 내려받기 → Git 의 sh 찾기 → 킷 설치 · `.env` · 훅 등록 → 점검 → PC 점검(OS `windows`) → 내 작업 → 같은 명령 재실행(점검만) → CRLF `.env` 로 통과 명령 → 작업 보기 → `poll.sh` 1회. 홈과 저장소 경로에 공백·한글을 넣었고, 서버만 가짜다.
- **jq 없는 PC** — 실행기가 winget 으로 jq 를 설치하고 같은 실행 안에서 연결을 끝낸다.
- **킷 스크립트** — `connect.sh` · `dflow.sh`(doctor 포함) · 훅을 Git Bash 로 실제 실행하는 테스트 286건(권한 비트·stty 처럼 Windows 에 없는 것을 보는 8건은 건너뛴다).

러너가 보지 못한 것: 브라우저의 실제 허용 · Claude Code·Codex 안에서의 실행(명령 제한 시간 포함) · 훅이 Claude Code 에서 실제로 도는지 · 착수와 보고 · 한국어 Windows(러너는 영어 Windows 다) · 회사 PC 의 네트워크 홈 · 프록시 · 백신. 아래 점검표가 이것을 본다.

준비: Node.js 20 이상 · Git for Windows · Claude Code(⑤는 Codex). jq 는 없어도 된다(실행기가 winget 으로 설치한다).

1. **연결** — 프로젝트의 에이전트 → 위임·승인 → 내 PC 연결 → 「AI에게 보낼 설정 요청 복사」 → 저장소를 연 Claude Code 에 붙여 넣기 → 같은 브라우저에서 번호를 확인하고 허용. 다시 묻는 것 없이 "내 작업"까지 나오고 끝나는가. jq 를 새로 깔았다면 "IDE 를 한 번 다시 열면…" 안내가 나오는가.
2. **PC 점검** — 프로젝트 관리자의 위임·승인 → PC 점검·테스트에 이 PC 가 **Windows** 로 보이는가(WSL 이 아니라).
3. **내 작업 조회** — IDE 를 다시 연 뒤 `node "$HOME/.dflow/agent.mjs" dflow list --scope assigned` 가 PowerShell 과 Git Bash 에서 같은 목록을 내는가. 같은 요청을 한 번 더 붙여 넣으면 "이미 연결된 저장소입니다"로 점검만 하는가.
4. **훅** — Claude Code 로 아무 도구나 한 번 쓴 뒤 훅 오류가 뜨지 않는가(좌석표 신호 훅은 `sh` 로 돈다).
5. **Codex** — 다른 저장소(또는 같은 저장소의 새 클론)에서 1~3 을 Codex 로 되풀이한다.
6. **착수·보고**(권장) — 연습용 작업 1건을 AI 에게 맡겨 착수하고, 진행 보고를 한국어로 한 번 보낸다. 웹의 작업 기록에 한글이 깨지지 않고 보이는가(러너는 조회까지만 돌린다).

통과하면 "확인 중" 표기 세 곳(화면의 준비물 문구 · 연결 키 패널의 Windows 안내 · 매뉴얼)을 뗀다. 4번에서 훅이 돌지 않으면 연결을 막지 않고 Windows 에서는 훅 등록을 건너뛰게 닫는다(`--no-hooks` — 연결 결과에 그 사실을 한 줄로 알린다).

알려진 한계: Windows 에서는 `.env`·식별 파일(`~/.dflow/installation-id`)의 권한(600)이 적용되지 않는다 — 사용자 프로필 폴더의 기본 권한에 기댄다. 여럿이 같은 Windows 계정을 쓰는 PC 에는 연결하지 않는다.

## 좌석표 heartbeat 훅

D'Flow 좌석표(`/w/<slug>/agents`)가 "진행 중/무응답/끊김"을 구분하려면 에이전트가 도구를 쓸 때마다 60초에 1회 신호가 서버에 닿아야 한다.
훅은 진행 중 작업(`docs/tasks/*/state.json` 의 phase 가 design/build/verify/refactor/rejected)이 있는 워크트리에서만 보내고,
`.dflow-agent` 가 없으면 `agent/` 브랜치에서만 보낸다. 기본 브랜치의 팀장 세션에서는 아무것도 보내지 않는다.

연결 명령이 이 훅 파일을 두고 settings.json 에 등록한다(`--no-hooks` 로 끌 수 있다). 손으로 할 때는 아래를 따른다.
연결 명령은 늘 `~/.claude/settings.json` 에 등록한다 — `CLAUDE_CONFIG_DIR` 로 Claude Code 설정 폴더를 옮겼다면 그 폴더의 `settings.json` 에 아래 2번대로 손으로 등록한다.

1. `sh dflow-kit/install.sh <리포> --hooks` → `~/.dflow/hooks/heartbeat.sh`
2. `~/.claude/settings.json` 의 `hooks.PostToolUse` 배열에 아래 원소를 추가한다(기존 원소는 그대로 둔다):
   ```json
   { "matcher": "*", "hooks": [ { "type": "command", "timeout": 5,
     "command": "if [ -x \"${HOME-}/.dflow/hooks/heartbeat.sh\" ]; then /bin/sh \"${HOME-}/.dflow/hooks/heartbeat.sh\"; else cat >/dev/null 2>&1 || :; fi" } ] }
   ```
3. 확인: 작업 리포에서 `/dflow-dev` 를 한 사이클 돌리며 D'Flow `/w/<slug>/agents` 의 그 책상이 1~2분 간격으로 갱신되는지 본다.

끄기: settings.json 에서 위 원소를 지운다. 훅은 `.env` 의 첫 PAT 를 쓰고 토큰을 출력하거나 기록하지 않는다.

**중단**: D'Flow 화면에서 사람이 "중단" 을 누르면 서버가 그 주문의 heartbeat 에 `409 code=cancelled` 를 준다. 훅은 그때만
`~/.dflow/hb/<주문>.cancelled` 표식을 남기고 `{"continue": false, "stopReason": …}` 를 출력해 세션을 세우며, state.json 의
phase 를 `cancelled` 로 바꾼다. 표식이 남아 있는 동안은 60초 절제와 무관하게 매 도구 호출마다 다시 세운다. 반응은 최대
약 1분(절제 간격)이다. 네트워크 실패·다른 409·5xx 는 지금처럼 무시한다. 같은 주문을 다시 위임받아 이어 가려면 표식 파일을 지운다.

## 여러 PC 검증

한 사람이 쓰는 PC마다 해당 PC에서 **내 PC 연결**을 별도로 진행한다. 기본 경로는 AI에게 보낼 설정 요청 복사이고, AI 대화창을 쓰기 어려우면 **터미널에서 직접 실행하기**의 명령 한 줄을 쓴다. 이미 연결한 저장소에서 같은 요청을 다시 실행하면 연결은 바꾸지 않고 점검만 한다.

연결할 때와 실행기를 다시 열 때 프로젝트별 설치 번호와 OS, Git·저장소·킷·도구 설치 여부를 전송한다. 수동 점검은 연결된 저장소 루트에서 실행한다. 예전 방식으로 연결한 PC에 실행기가 없으면 **터미널에서 직접 실행하기**의 명령에서 실행기 다운로드까지만 진행한다.

```sh
node "$HOME/.dflow/agent.mjs" --diagnose
```

- 최초 실행 시 사용자 홈에 `~/.dflow/installation-id`를 만든다. 서로 다른 OS 사용자나 WSL 배포판은 별도 설치로 보일 수 있다. 같은 홈에서 키를 교체하면 같은 담당자·프로젝트의 점검을 한 줄에 모은다.
- 새 작업은 서버가 착수자와 착수에 쓴 키를 함께 확인한다. 키를 여러 PC에 복사하면 서버가 동일 주체로 인식한다. 별도 설치로 같은 키를 점검하면 충돌로 알려 준다. 하드웨어 인증 기능은 없다.
- PC를 바꾸기 전 진행 작업을 반납하고 변경 사항을 보관한다. 키를 잃은 경우 계정에서 폐기하고 위임을 중지한 뒤 다시 맡긴다. 이전 버전에서 착수한 작업은 반납할 때까지 계정 기준으로 호환한다. 팀장 잠금은 같은 사용자·프로젝트 단위이므로 여러 PC에서 독립 작업을 할 때는 개별 작업이나 `/dflow-poll`을 사용한다.
- 프로젝트 관리자용 **PC 점검·테스트**는 각 설치의 마지막 점검과 연결 키 상태를 표시한다. 점검 후 24시간이 지나면 재점검을 권한다. **가상 테스트**는 브라우저 안에서 착수 경쟁, 키 격리, 통신 중단과 복귀, 반려·승인, 후속 작업 규칙을 실행한다.

D'Flow 개발 저장소에서 담당자별 대수를 쉼표로 나열한다. 예시는 각각 2대, 1대, 4대를 사용하는 세 명이다.

```sh
npm run test:pcs -- 2,1,4
npm run test:pcs -- --docker 2,1,4
```

첫 명령은 PC마다 별도 프로세스와 임시 홈을 만든다. 두 번째는 외부 네트워크와 호스트 볼륨 연결 없이 PC마다 새 컨테이너를 사용한다. 기본 이미지는 `node:22-alpine`이다. 미리 받은 Node 이미지가 있으면 `DFLOW_PC_IMAGE`로 지정할 수 있다. 실행기의 실제 키 생성, 점검 요청 형식, 키 재발급과 프로젝트 분리를 검사한다. 서버와 도구는 테스트 대역을 사용하고 작업 규칙은 부모 프로세스에서 검사한다. 한 번의 테스트는 최대 1,000대까지 6대씩 나눠 실행한다. 실제 등록에 이 제한은 없다.

서버 업데이트 시 `0068_agent_pcs.sql`을 적용하고 새 앱과 킷을 배포한다. 감시 행의 유일 키가 바뀌므로 구 버전과 신 버전의 동시 쓰기를 피한다. DB 검증은 테스트용 로컬 Supabase에서 `npm run test:rls -- tests/rls/pc-workflow.test.ts`로 실행한다. 롤백은 점검 이력을 지우고 중복되는 감시 신호 중 가장 최근 행을 남긴다.
