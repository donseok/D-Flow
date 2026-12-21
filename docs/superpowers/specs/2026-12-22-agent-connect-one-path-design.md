# 에이전트 PC 연결 — 한 길로 줄이고 Windows 를 직접 지원한다

2026-12-22 · 상태: 승인(2026-12-22)

## 1. 왜 하는가

「내 PC 연결」의 목표는 "아주 쉽게"다. 2026-12-22 에 배포한 연결(실행기 `kit/agent.mjs`, 브라우저 승인, PC 점검)은
가운데 구간(키를 손으로 만들지 않는다)만 쉬워졌고, 아래 두 가지가 남았다.

- **Windows 개발자는 지금 연결할 수 없다.** 실행기가 `process.platform === 'win32'` 이면 무조건 멈추고 WSL 을 요구한다.
  그런데 실제 사용자는 Windows 에 Node·Git·Claude Code·Codex 를 직접 설치해 쓰고, WSL 을 쓰지 않는다.
  킷의 다른 부분(`kit/connect.sh` 의 도구 검사, `dflow-team` 문서)은 이미 Windows 의 Git Bash 를 지원 대상으로 적고 있어
  실행기만 어긋나 있다.
- **화면에 길이 셋이다**(AI 에게 붙여 넣기 · 설치 ZIP · 터미널 명령). 설명이 길고, 고르는 것부터 부담이다.

### 사용자 (사용자가 말한 것)

- 전원 개발자다. macOS 사용자와 Windows 사용자가 모두 있다.
- 두 OS 모두 개발 환경이 갖춰져 있다 — Node.js, Git, Claude Code CLI, Codex CLI 가 설치돼 있다.
- CLI 는 Orca · Visual Studio 계열 · Antigravity IDE 같은 도구 **안의 터미널**에서 쓴다.

### 여기서 내가 끌어낸 전제 (사용자가 확인하지 않았다 — 틀리면 설계가 바뀐다)

- Windows 사용자는 WSL 이 아니라 Windows 에 직접 설치한 Node·Claude Code 를 쓴다(IDE 기본 터미널은 PowerShell,
  Windows 용 Claude Code 는 Git for Windows 의 bash 로 명령을 실행한다).
- jq 는 사용자가 말한 목록에 없다. 없는 PC 가 있다고 본다(Git for Windows 에는 jq 가 없다. macOS 는 15 부터 기본 포함).
  즉 Windows PC 는 대부분 jq 가 없다고 보고 설계한다.
- Codex 는 Windows 에서 명령을 PowerShell 로 실행한다. 기본 설치의 Git for Windows 는 `sh` 를 PATH 에 두지 않으므로,
  PowerShell 에서는 `sh …/dflow.sh` 가 돌지 않는다.
- Windows 에서 돼야 하는 범위는 **연결 + 내 작업 처리(`dflow-work`) + 자동 가져오기(`dflow-poll`) + 개발 사이클(`dflow-dev`)** 이다
  (다중 PC 기능의 목적이 담당자 PC 에서 위임 작업을 처리하는 것이므로). 팀 개발(`dflow-team`)은 범위 밖이다.

## 2. 목표 · 하지 않는 것 · 실패로 치는 것

**목표**

1. macOS 와 Windows(직접 설치) 개발자가 **같은 한 길**로 연결한다: 요청 복사 → 쓰던 AI CLI 에 붙여 넣기 → 브라우저에서 허용.
   사람이 하는 동작은 이 셋뿐이고 터미널 질문에 답하지 않는다. 예외 하나: jq 가 없던 Windows PC 는 연결이 끝난 뒤
   IDE 를 한 번 다시 연다(§5.3) — 연결 자체는 다시 열지 않고 끝난다.
2. 연결 뒤 관리자의 「PC 점검」에 그 PC 가 OS "Windows" 로 보인다.
3. 연결 뒤 그 PC 에서 내 작업 조회·착수·보고(`dflow.sh`)가 된다 — Claude Code 와 Codex 모두(§5.6).

**하지 않는 것**

- 킷 셸 스크립트를 Node 로 다시 쓰지 않는다(검토한 C 안).
- Node·Git·Claude Code·Codex 를 대신 설치하지 않는다 — 있다고 전제하고, 없으면 무엇이 없는지 말하고 멈춘다.
- 연결 보안 모델을 바꾸지 않는다(키는 PC 에서 만들고 서버에는 접두사·해시만, 확인 번호 비교, 10분, 명령을 복사한 브라우저에서만 허용).
- `dflow-team` 의 tmux 백엔드를 Windows 에서 돌게 만들지 않는다(지금도 "미검증"으로 적혀 있고 그대로 둔다).
- WSL·Linux 지원을 없애지 않는다. WSL 은 지금처럼 Linux 로 돈다.

**실패로 치는 것 (동작하더라도)**

- macOS 에서 지금 되는 연결이 깨진다.
- Windows 에서 "연결됨"이라고 나오지만 반쪽이다 — 예: 훅이 도구를 쓸 때마다 오류를 내거나, `dflow.sh` 가 jq 를 못 찾는다.
- 키나 `.env` 내용이 화면·로그에 찍힌다.
- 확인하지 않은 것을 "지원"이라고 적는다. 실제 Windows PC 에서 확인하기 전에는 화면·매뉴얼에 "Windows 지원"을 단정하지 않는다(§7).

## 3. 검토한 방법

| | 내용 | 치르는 값 |
|---|---|---|
| **A (선택)** | 화면을 한 길로 줄이고, 실행기가 Windows 에서 Git for Windows 의 셸로 킷을 돌린다. ZIP 은 뺀다. | 셸 스크립트 8개·훅을 Git Bash 에서 검증해야 한다. Windows PC 가 개발 환경에 없어 GitHub Windows 러너 + 담당자 실기 확인에 기댄다. 마이그레이션 하나. |
| B | 화면만 한 길로 줄이고 Windows 는 WSL 로 둔다. | 작다. 그러나 Windows 사용자는 WSL 을 깔고 그 안에 Node·Claude 를 다시 설치해야 한다 — 그 절반에게 쉬워지지 않는다. |
| C | 킷을 Node 로 다시 쓴다. | 셸·jq 의존이 사라져 가장 튼튼하다. 그러나 셸 약 2,200줄과 그 테스트를 옮기는 큰 작업이고 지금 도는 것을 다시 만드는 위험이 크다. |

사용자가 A 를 골랐다(2026-12-22). 이유: 대상의 절반(Windows)이 지금 아예 연결되지 않는데 이를 푸는 가장 작은 길이다.
C 는 A 뒤에 Git Bash 문제가 계속 나오면 다시 본다.

## 4. 사용자가 보는 것

### 「내 PC 연결」 화면

```
내 PC 연결
  [ AI에게 보낼 요청 복사 ]
  1. 개발 폴더를 연 Claude Code 나 Codex 에 붙여 넣으세요.
  2. 브라우저가 열리면 확인 번호를 비교하고 허용하세요.
  관리자는 이 PC 의 이름·OS·도구 설치 여부·점검 시각을 볼 수 있습니다.

  ▸ 터미널에서 직접 실행하기        (접힘)
  ▸ 이미 연결한 PC 점검하기          (접힘 — 점검 명령 복사)
```

- 설치 ZIP(macOS·Windows) 내려받기는 없앤다.
- 준비물 문구는 "Node.js 20 이상, Git, Claude Code 또는 Codex" 로 줄인다. WSL 요구 문구는 지운다.
- 접힌 "터미널에서 직접 실행하기"의 명령은 한 줄이고 OS 를 고르지 않는다(§5.1).

### AI 에게 보내는 요청문

지금 문장(`agentStart.setupPrompt`)에서 "Windows에서는 WSL을 사용해"를 지우고 줄인다. 남기는 지시:
어느 저장소·어느 서버에 연결하는지 먼저 말할 것 / 아래 명령을 실행하고 끝날 때까지 기다릴 것 / 확인 번호를 보여 줄 것 /
브라우저가 안 열리면 실행기가 출력한 주소를 보여 줄 것 / 키와 `.env` 내용은 출력하지 말 것 / 이미 연결돼 있으면 덮어쓰지 말고 점검만 /
끝나면 내 작업 목록을 보여 주고, 착수·병합은 하지 말 것.

### 실행기가 말하는 것

- 끝: "연결 완료 · PC 점검 전송 · 내 작업 N건" 수준의 짧은 결과.
- 실행기를 거친 연결에서는 `connect.sh` 의 "이 터미널에서 unset DFLOW_TOKEN 을 실행하세요" 안내를 내지 않는다
  (키는 실행기의 자식 프로세스 환경에만 있어 사용자 터미널에는 그 변수가 없다).

## 5. 어떻게 만드는가 (내가 정한 것 — 사용자는 방법을 맡겼다)

### 5.1 명령 한 줄 — 셸을 가리지 않는다

지금 명령(`pairingCommand`)은 `mkdir -p … && curl … && node …` 라 bash 계열에서만 돈다. Codex 는 Windows 에서 PowerShell 로
명령을 실행하고, 사람도 IDE 의 PowerShell 에 붙여 넣는다. **Node 만 쓰는 한 줄**로 바꾼다: `node -e "<스크립트>" <서버> <프로젝트> <일회용 값>`
— 스크립트가 실행기를 `~/.dflow/agent.mjs` 로 받아 저장하고 이어서 실행한다.

- 같은 문자열이 zsh · bash · Git Bash · Windows PowerShell 5.1 · PowerShell 7 에서 그대로 돌아야 한다(cmd 는 목표가 아니다).
  그래서 스크립트 안에 `$` · 백틱 · `!` · 큰따옴표 · `%` 를 쓰지 않는다. 이 제약은 테스트로 고정한다.
- 서버·프로젝트·일회용 값의 형식 검증(지금의 정규식)은 그대로다.
- 다시 열 때의 명령 `node "$HOME/.dflow/agent.mjs"` 는 PowerShell 에서도 돈다(`$HOME` 이 있다). 그대로 둔다.

### 5.2 실행기의 Windows 지원 (`kit/agent.mjs`)

- `win32` 차단을 없앤다. Node 20 미만 차단은 남긴다.
- **셸 찾기**: PATH 의 `sh` → 없으면 Git 설치 위치에서 `sh.exe` 를 찾는다(`git --exec-path` 에서 Git 루트를 얻어 `bin`·`usr/bin`).
  찾은 뒤에는 Git 의 `usr/bin` 을 PATH 앞에 더해 `curl`·`tar`·coreutils 가 잡히게 한다. 못 찾으면 "Git for Windows 를 설치하세요"로 멈춘다.
- 도구 검사(`has`)·킷 설치(`connect.sh`)·점검(`dflow.sh doctor`)은 모두 그 셸로 돌린다.
- 브라우저 열기: Windows 에서는 기본 브라우저로 여는 OS 명령을 쓴다. 주소에 `#` 이 있으므로 cmd 해석을 거치지 않는 방법을 쓴다.
  못 열어도 지금처럼 주소를 출력하고 계속한다.
- `claude`·`codex` 실행: Windows 에서는 `.cmd`/`.exe` 로 설치돼 있을 수 있다. 실행 파일 이름 해석을 넣는다(실행기는 npm 의존이 없어야 한다).
- PC 점검의 OS 값: `win32` 면 `windows`. WSL·Linux·macOS 판정은 그대로다.
- `.env`·식별 파일의 권한(600)은 Windows 에서 효과가 없다. 막지 않고 진행한다 — 사용자 프로필 폴더의 기본 권한에 기댄다(알려진 한계로 문서에 적는다).

### 5.3 jq 가 없는 PC — 실행기가 OS 의 패키지 관리자로 설치한다

- jq 가 없으면 실행기가 설치한다: Windows 는 `winget install jqlang.jq`, macOS 는 `brew install jq`(brew 가 있을 때).
  요청문에 이 사실을 적어 두므로 AI 경유(`--guided`)에서는 묻지 않고 알린 뒤 설치하고, 사람이 직접 실행할 때는 y/N 을 묻는다.
- **Windows 의 PATH 문제**: winget 이 깐 jq 는 새로 여는 터미널에서만 PATH 에 보인다. 그래서 실행기는 설치 직후 jq 의 실제 위치를
  찾아 **자기 자식 프로세스의 PATH** 에 더하고, 그 상태로 킷 설치·doctor·PC 점검까지 끝낸다 — 연결은 다시 열지 않고 완료된다.
- 그 실행에서 jq 를 새로 깔았다면 실행기는 마지막에 **내 작업 목록을 직접 출력**하고(AI 의 셸에는 아직 jq 가 없다),
  "jq 를 설치했습니다. 이 IDE 를 한 번 다시 열면 이후 명령에서 쓸 수 있습니다"를 알린다. 요청문은 AI 에게 실행기의 출력을 전하라고 한다.
- 다시 연 뒤에는 jq 가 PATH 에 있으므로, 리포에 이미 커밋된 옛 킷 스크립트와 스킬 문서의 `jq` 호출(`dflow-merge`·`dflow-team`)도 그대로 돈다.
  킷 스크립트에 PATH 를 고치는 코드는 넣지 않는다.
- 검토하고 버린 것: 실행기가 jq 실행 파일을 직접 받아 `~/.dflow/bin` 에 두는 방법. 다시 열 필요는 없어지지만, 옛 스크립트와
  스킬 문서의 `jq` 호출에는 닿지 않아 "반쪽 연결"이 되고, 외부 실행 파일과 해시를 우리가 관리해야 한다.
- 설치하지 못하면(winget·brew 없음, 사내 차단) OS 별 설치 방법과 "설치 뒤 IDE 를 다시 열고 요청을 새로 복사하세요"를 안내하고 멈춘다.

### 5.4 서버 — OS 값 `windows`

- 마이그레이션 `0069`(접미 `_agent_pc_windows`): `agent_pc_checks.os` 의 check 제약에 `windows` 를 더한다. 롤백은 `windows` 행을 지우고
  제약을 되돌린다(점검 행은 PC 가 다시 보내면 생기는 자료다).
- `src/lib/domain/agentPc.ts` 의 본문 검증·타입, 관리자 화면(`AgentTestCenter`)의 OS 표기("Windows" / "Windows (WSL)" / "macOS" / "Linux").
- API 계약을 2.7 로 올린다(`AGENT_CONTRACT_VERSION`, 킷의 `api-contract.md`). 옛 실행기는 옛 값만 보내므로 그대로 통과한다.
- 적용 순서는 리포 규칙대로다: 마이그레이션은 별도 커밋, 운영 DB 에 먼저 적용한 뒤 `main` push. 제약을 넓히는 변경이라 옛 코드와 함께 있어도 안전하다.

### 5.5 지우는 것과 남기는 것

- `src/lib/domain/pcInstaller.ts`, `tests/skills/pc-installer.test.ts`, `PcLauncher` 의 내려받기 UI, 관련 문구(`pcLab.download`·`pcLab.installHelp`·
  `pcLab.failed` 등), 매뉴얼 11장과 `kit/README.md` 의 ZIP·WSL 설명. `jszip` 은 다른 기능이 써서 남는다.
- `.github/workflows/pc-installers.yml` 은 §6 의 워크플로로 바꾼다.
- **남기는 것**: `ConnectPcPanel` 의 "기존 방식으로 연결 키 직접 입력"(`agentStart.manual`). HTTPS 가 아닌 서버 등 자동 연결이 안 되는
  환경(`agentStart.restricted`)의 유일한 길이라 접힌 채로 둔다. 다만 그 안의 "Windows 는 Git Bash 또는 WSL 에서 실행합니다"는
  §7 의 실기 확인 전까지 단정하지 않는 표현으로 고친다.

### 5.6 셸을 가리지 않는 `dflow.sh` 진입점

PowerShell 에서는 `sh` 가 없어 `dflow.sh` 를 직접 부를 수 없다(Windows 의 Codex, IDE 터미널의 사람).

- 실행기에 통과 명령을 둔다: `node "$HOME/.dflow/agent.mjs" dflow <인자…>` — §5.2 의 셸 찾기로 그 저장소의 `dflow.sh` 를 실행하고
  표준출력·종료 코드를 그대로 돌려준다. 인자는 셸 문자열로 합치지 않고 배열로 넘긴다.
- `dflow-work` 스킬 문서와 실행기 메뉴의 Codex 지시문에 "`sh` 가 없는 셸에서는 이 명령으로 부른다"를 한 줄 더한다.
  Claude Code(명령을 bash 로 실행한다)의 경로는 바뀌지 않는다.

## 6. 검증

이 개발 환경에는 Windows PC 가 없다. 그래서 세 겹으로 본다.

1. **단위 테스트** — 명령 한 줄의 금지 문자, 셸 찾기, OS 판정, jq 해시 검증, 화면(실제 `LocaleProvider`)을 지금 테스트 묶음에 더한다.
2. **GitHub Actions — `windows-latest` · `macos-latest` · `ubuntu-latest`**: 가짜 D-Flow 서버를 띄우고 **진짜** 킷 스크립트로 연결 전 과정을 돌린다
   (명령 한 줄 → 실행기 → 승인 흉내 → `connect.sh` → `dflow.sh doctor` → PC 점검 전송 → `dflow.sh list`).
   Windows 에서는 같은 명령을 Git Bash · Windows PowerShell 5.1 · PowerShell 7 세 셸에서 돌린다.
   러너에는 jq 가 깔려 있으므로, PATH 에서 jq 를 뺀 경우도 한 번 돌려 §5.3 을 확인한다.
   통과 명령(§5.6)은 PowerShell 에서 `list` 까지 돌린다.
   지금의 가상 PC 테스트(`scripts/pc-worker.mjs`)는 도구를 빈 스텁으로 대신하므로 이 검증을 대신하지 못한다.
   **기준선**: 같은 러너에서 `connect.sh`·`dflow.sh`·`poll.sh`·`deps.sh` 를 다루는 기존 `tests/skills` 묶음을 Git Bash 로 돌려 초록으로 만든다
   (착수·heartbeat·보고·완료·반납 포함). Git Bash 에서 깨지는 곳이 얼마나 나올지는 지금 모른다 — 이 설계에서 가장 큰 미지수다.
   고치지 못한 것이 남으면 숨기지 않고 실행기 메뉴·매뉴얼에 "Windows 미확인"으로 적는다. `dflow-team` 의 스크립트는 이 기준선 밖이다.
   이 워크플로는 `kit/**`·실행기·관련 테스트가 바뀐 push·PR 에서 돈다.
3. **실제 Windows PC 한 대** — 러너로 볼 수 없는 것: Claude Code 가 Windows 에서 실시간 신호 훅(`~/.claude/settings.json` 의 PostToolUse,
   `/bin/sh` 로 시작하는 명령)을 오류 없이 돌리는지, IDE 안의 Claude·Codex 에 붙여 넣었을 때의 실제 흐름, 브라우저가 열리는지.
   담당자 한 명이 §7 의 점검표로 확인한다.

macOS 는 이 PC 에서 연결 전 과정을 다시 돌린다(격리 로컬 스택 + dev 서버 — 2026-12-22 에 쓴 방법).

## 7. 실기 확인과 공개 순서

- 2번(러너)까지 초록이면 배포한다. 이때 화면·매뉴얼은 Windows 를 "확인 중"으로 적는다.
- Windows 담당자 한 명의 점검표:
  ① 요청 복사 → Claude Code 에 붙여 넣기 → 허용까지 다시 묻는 것 없이 끝나는가
  ② 관리자 「PC 점검」에 Windows 로 보이는가
  ③ 내 작업 조회가 되는가
  ④ Claude 로 아무 도구나 쓴 뒤 훅 오류가 뜨지 않는가
  ⑤ 같은 과정을 Codex 로.
- 통과하면 "확인 중" 표기를 뗀다. 훅이 Windows 에서 돌지 않는 것으로 드러나면, Windows 에서는 훅 등록을 건너뛰고(`--no-hooks`)
  그 사실을 연결 결과에 한 줄로 알리는 것으로 닫는다 — 연결 자체를 막지 않는다.

## 8. 만드는 사람에게 맡기는 것

- 명령 한 줄 스크립트의 실제 문장, 셸·실행 파일을 찾는 세부 순서, Windows 에서 브라우저를 여는 구체 명령.
- winget·brew 를 부르는 구체 인자와, 설치 직후 jq 의 실제 위치를 찾는 방법.
- 화면 문구의 최종 표현(한국어 사전 `src/lib/i18n/dict/*`, 리포의 문체 지침).
- 테스트 파일 배치와 워크플로의 잡 구성.
- 작업 순서와 커밋 나누기(리포 규칙: 마이그레이션 별도 커밋·롤백 파일·격리 스택 리허설·운영 선적용, 킷 문서의 금지 경로, 계약 문서와 매뉴얼 동기화).
