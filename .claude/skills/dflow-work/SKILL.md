---
name: dflow-work
description: D'Flow 작업(내 작업 조회·착수·진행 보고·완료 보고)을 처리할 때 사용. "내 D'Flow 작업", "디플로우 작업", "작업 착수", "진행 보고", "작업 완료" 같은 요청에서 트리거.
---

# D'Flow 작업 처리

모든 호출은 대상 리포의 `.claude/skills/dflow-work/scripts/dflow.sh` 로 한다(리포 루트가 cwd. `DFLOW_SH` env 가 있으면 그것). 산문 파싱 금지 —
**exit code 로 분기한다**: 0 성공 / 2 사용법·설정·push 미완료 / 3 인증 실패 /
4 선행·상태로 인한 진행 불가 — 409 충돌·로컬 선행 차단·선행 미충족(403 바디 `code=dependency_not_met` 재매핑) /
5 권한 부족(그 밖의 403) / 6 네트워크·서버·로컬 환경 실패(응답 파싱·파일 쓰기 포함) / 7 기능 꺼짐 /
10 중단됨 — 사람이 D'Flow 에서 작업을 중단했다(409 바디 `code=cancelled`). 재시도하지 말고 즉시 멈춘다.
`sh` 가 없는 셸(Windows PowerShell 등)에서는 `node "$HOME/.dflow/agent.mjs" dflow <인자>` 로 같은 명령을 부른다 — 출력과 exit code 는 같다.

## 시작 절차 (매 세션 1회)

0. `.env` — dflow.sh 는 `.env` 를 스스로 읽는다(셸로 실행하지 않는다). 현재 디렉터리의 `.env` 이며 `DFLOW_ENV_FILE`
   로 바꿀 수 있고, 이미 환경에 있는 값은 키마다 그대로 둔다. 앞에 아무것도 붙이지 않는다. `.env` 의 값이 필요하면
   `dflow.sh env <KEY>` 로 읽는다(`poll.sh` 도 `.env` 를 스스로 읽는다).
1. `dflow.sh doctor` 실행 — 모든 프로필 확인, 계약 버전 검증.
   ```bash
   dflow.sh doctor
   ```
   성공(exit 0) 출력 — 문제·경고가 없으면 끝 줄이 `연결 준비 완료` 다:
   ```
   base: https://d-flow.example
   프로필 1: OxMb1D1097Qz 내 PC me@example.com (계약 2.5, 프로젝트 1) [선택됨]
   연결 준비 완료
   ```
   문제(`  ✗ `)나 경고(`  ⚠ `)가 있으면 줄마다 원인과 할 일이 나오고 끝 줄은 `문제 N건 · 경고 M건` 이다
   (`doctor --strict` 는 문제가 있을 때만 exit 1).
   계약 버전은 **major 가 다를 때만** 문제다 — "계약 major 불일치" 경고가 뜨면 dflow-kit
   (스킬 배포 킷)을 최신으로 갱신하라고 사용자에게 안내한다. minor 차이(서버의 additive 확장)는
   정상이라 경고가 안 뜨고, 경고가 뜰 때만 그 메시지에 서버·스킬 양쪽 값이 함께 찍힌다
   (정상 출력에는 서버 값만 나온다). **"계약 버전 확인 불가" 경고는 처방이 다르다** —
   서버 응답에 contract_version 이 없는 것이므로 킷을 갱신해도 안 고쳐진다. 서버 배포·응답을
   확인해야 한다.

2. 프로필이 여럿이면(`DFLOW_PATS` 에 쉼표 구분 여러 토큰) `.env` 의 `DFLOW_AS=<prefix>` 가 이 리포의 키를 고정한다.
   prefix 는 `dflow.sh profiles` 로 본다(토큰마다 한 줄 JSON: `prefix`·`name`·`email`·`who`·`projects`·`bound`·`selected`. `who` 는 그 키의 신원 슬러그다).
   `DFLOW_AS` 가 없으면 첫 토큰이며 doctor 가 그 사실을 경고한다. 한 번만 다른 키로 부르려면 `--as <prefix|email>` 을
   쓴다. 한 계정에 키가 둘이면 email 로는 갈리지 않으므로 prefix 를 쓴다. `DFLOW_AS` 는 prefix 만 받는다.

## 워크플로우

### 내 신원 확인

```bash
dflow.sh me
```

현재 사용자 신원, 스코프, 접근 가능 프로젝트 출력. 토큰 설정 후 첫 확인용.

### 목록 조회

```bash
dflow.sh [--as <prefix|email>] list [--scope available|claimed|assigned|all] [--all]
```

기본값: `--scope available` (새 작업).

작업 목록 출력. 순번(1~N)을 사용자에게 그대로 보여준다.
구획(착수 대기·진행 중)마다 서버 상한인 100건까지 받는다. 한 구획이 100건을 넘으면 넘는 만큼은 보이지 않는다
(정렬은 우선순위 높은 것, 먼저 만든 것 순). 그 주문도 UUID 를 알면 `show`·`claim` 은 된다.

**옵션**:
- `--all`: 모든 프로필의 작업을 동시 조회 (다중 계정 설정 시)
- `--scope`: available(기본), claimed, assigned, all
- `--any-project`: 프로젝트 필터를 끈다(진단용)

`available` 에는 다른 사람에게 배정된 ready 작업도 나온다. 그런 작업의 claim 은 서버가 403 `not_assignee` 로
거부한다. 착수를 권할 때는 `--scope assigned` 목록을 쓰고, `available` 에만 있는 작업은 "배정 여부 확인 필요" 로 알린다.

**프로젝트 필터**: 서버의 목록은 PAT 주인이 속한 모든 프로젝트의 주문을 돌려준다. `list` 는 그중 이 리포에
바인딩된 프로젝트(`.env` 의 `DFLOW_PROJECT_ID` 와 `DFLOW_PROJECT_MAP` 값)의 주문만 보여 준다. 바인딩이 없으면
경고와 함께 전부 보여 주지만, `claim` 은 바인딩 밖 주문이나 바인딩 없는 리포에서 `PROJECT_MISMATCH`(exit 2)로
거부한다. 이유: 한 사람이 여러 프로젝트에 속하면 다른 프로젝트의 작업을 이 리포에서 개발하게 된다.

**예시**:
```bash
dflow.sh list --scope all           # 모든 상태 조회
dflow.sh --as bob@example.com list  # 다른 계정 (--as는 반드시 서브커맨드 앞)
dflow.sh list --all                 # 모든 프로필 순회
```

### 상태 확인

```bash
dflow.sh show <순번>
```

특정 작업의 상세 정보 조회. JSON 형식. ref는 순번 또는 UUID 8자 접두.

### 착수

```bash
dflow.sh claim <순번>
```

선행·상태로 인한 진행 불가는 **exit 4 로 차단**된다 — 로컬 선행 차단이든 서버 거부(403
`code=dependency_not_met`)든 같은 코드다. 이 경우 fetch/merge 후 재시도한다. 우회 금지.
서버 거부가 409 `item_finished`(이미 끝난 작업)·`wbs_item_missing`(지워진 작업)이면 재시도하지 않고 다른 작업으로 넘어간다.

성공 시:
- `docs/tasks/<TSK>/spec.md` 캐시가 생성된다 — **구현 전 반드시 읽는다**
  (명세 정본은 D'Flow DB, 이 파일은 claim 시점 스냅샷. 스크립트가 끝에 `spec 캐시: <경로>` 를 출력한다).
  `<TSK>` 는 WBS 항목 `external_ref` 의 마지막 `/` 뒤다. 웹에서 만든 항목처럼 `external_ref` 가 없으면 주문 id8 이다.
  폴더 이름을 지어내지 않는다 — 스크립트가 출력한 경로의 폴더 이름이 그 작업의 `<TSK>` 다.

⚠️ **브랜치는 만들어지지 않는다** — dflow.sh 는 git 브랜치를 생성하지 않는다(스크립트에 해당 코드 없음).
`agent/<주문id 8자>-<slug>` 브랜치는 **호출자가 claim 직후 직접 만든다**:
```bash
git fetch origin && git switch -c agent/<주문id8>-<slug> origin/<기본브랜치>
```
main·staging 위에서 구현을 진행하지 말 것 — done 의 push 검증은 현재 브랜치를 그대로 쓰므로
브랜치를 안 만들면 main push 사고로 이어진다.

### 진행 보고

```bash
dflow.sh progress <순번> <0-99> "<요약>"
```

진행률은 **0~99 범위만 허용**한다(100은 서버가 400으로 거부).

출력: 현재 상태 (e.g. `claimed`).

### heartbeat

`dflow.sh heartbeat <ref> [--phase p] [--note "<질문>"] [--agent id] [--model m]` — 진행 중 신호. 보고 행을 만들지 않고
주문의 `last_heartbeat_at`·`heartbeat_phase`·`heartbeat_agent`·`heartbeat_note`(+ `--model` 이 있으면 `heartbeat_model`, 0100) 만 갱신한다. 평소에는 PostToolUse 훅
(`~/.dflow/hooks/heartbeat.sh`)이 60초에 1회 자동으로 보내므로 직접 부를 일은 두 가지뿐이다.
- 담당자 결정 대기 직전: `dflow.sh heartbeat <id8> --phase blocked --note "<질문>"`. 좌석표에 손 든 사람과 질문이 뜨고,
  담당자·점유자·프로젝트 관리자에게 알림이 간다. 이 호출은 훅을 60초 쉬게 한다 — 커밋·push 를 먼저 끝내고 부른 뒤 멈춘다(더 일하면 훅이 상태를 푼다).
  답을 받은 뒤의 첫 heartbeat(훅이든 명시든, `--phase` 가 blocked 가 아닌 것)가 이 상태를 푼다.
- Phase 경계를 명시하고 싶을 때: `--phase design|build|verify|refactor|rejected|reported`.
`--model` 은 지금 도는 Phase 서브에이전트의 모델(좌석표 명찰·등급). 훅은 state.json 의 `model` 을 싣는다 — 생략하면 서버 값을 그대로 둔다.
`--agent` 기본값은 워크트리 루트 `.dflow-agent` 첫 줄, 없으면 `claude-<host>`. 값이 `*/parked` 면 보내지 않는다.
claimed 가 아니면 exit 4, 사람이 중단한 주문(`cancelled`)이면 exit 10, 소유자가 아니면 exit 5. progress·done 도 같다.

### watch

`dflow.sh watch [--agent id] [--slots n] [--busy n] [--until HH:MM] [--project id] [--stop]` — 감시자 존재 신호.
좌석표 층 헤더의 STANDBY 배지가 이 신호로 켜지고, 마지막 신호 70분 뒤 꺼진다. `--stop` 은 즉시 끈다.
- `poll.sh` 가 매 주기 자동으로 보내고 `--until` 도달 시 `--stop` 을 보낸다. 팀장(`/dflow-team`) 아래에서 poll.sh 를 띄울 때는
  `DFLOW_WATCH=0` 을 붙여 끈다 — 팀장이 `<신원>/<host>/lead` 로 직접 보내기 때문이다.
- 기본 agent 는 `<신원>/<host>/poll`, `--project` 기본값은 `.env` 의 `DFLOW_PROJECT_ID`(없으면 전 프로젝트 = 모든 층에 표시).

### 완료 보고

**push 완료가 선행 필수** — push 없이 done 을 호출하면 exit 2 로 거부된다.

```bash
git push origin agent/<주문id 8자>-<slug>
dflow.sh done <순번> "<요약>" --auto-links
```

`--auto-links` 옵션: git 정보(브랜치, SHA, PR URL)를 자동 수집해 서버 보고.

보고 전에 돌린 검사가 있으면 아래 `check`·`rehearse` 로 남긴다. `done` 이 그 기록을 검증 결과로 함께 보내고,
검토자 화면의 "에이전트가 제출한 검증 결과" 에 실린다. 기록이 없으면 "제출된 검사 기록이 없습니다" 로 보인다.
마지막 결과가 실패인 검사가 있으면 `done` 은 보고를 거부한다(exit 2). 고칠 수 없는 실패만 `--allow-failed` 로 보낸다.

### check

```bash
dflow.sh check <순번> [--name "<이름>"] [-- <명령…>]
```

검사 한 건을 돌려 결과(통과·실패와 종료 코드, 실행 환경, 기준 커밋)를 이 PC 에 기록한다. 서버와 토큰을 쓰지 않는다.

- 명령을 생략하면 저장소의 `.dflow/project.json` 의 `test` 를 돌린다. 이 프로젝트의 검사 명령은 그 하나다.
- 명세의 수용 기준에 적힌 명령은 글자 그대로 `-- <명령…>` 으로 넘긴다. 이름을 생략하면 돌린 명령이 이름이 된다.
- 같은 이름으로 다시 돌리면 마지막 결과가 보고에 실린다. 검사 뒤에 코드가 바뀌었으면 결과에 그 사실이 붙는다.
- exit: 0 통과 / 1 실패 / 2 돌릴 명령 없음.

### rehearse

```bash
dflow.sh rehearse <순번> [--pending] [<브랜치>…]
```

지금 커밋을 기본 브랜치의 최신과 임시로 합쳐 `.dflow/project.json` 의 `test` 를 돌리고 `통합 예행(origin/<기본브랜치>)`
로 기록한다. `--pending` 은 승인을 기다리는 다른 작업 브랜치를 찾아 그것까지 합친 결과를 따로 기록한다. 작업 브랜치는
그대로다(합친 커밋을 남기지 않는다). 커밋하지 않은 변경이 있으면 돌지 않는다(exit 2). 충돌이나 검사 실패는 exit 1.

요약의 첫머리에 검토자가 판단할 것을 먼저 적는다. 순서는 ① 수용 기준을 그대로 확인하지 못한 것(명세의 명령이
실패해 다른 명령으로 확인했다, 확인하지 못한 환경이 있다) ② `확인 필요 결정 N건: …`(명세에 없어 스스로 정한 것)
③ 한 일이다. 다른 작업의 산출물에서 본 결함도 "참고" 로 묻지 않고 ①에 적는다. 검토자는 요약의 앞부분을 보고 승인한다.

보고 후 상태는 **reported(승인 대기)** 다. 사용자에게 "완료했습니다"가 아니라 "승인 대기로 보고했습니다"로 전달한다.

**이 경로로 끝낸 작업은 승인돼도 자동으로 머지되지 않는다.** claim·구현·done 을 이 스킬의 명령으로 직접 하면
`docs/tasks/<TSK>/state.json` 이 없어, 승인 스윕(인자 없는 `/dflow-merge`, `/dflow-dev` 의 Phase 01-가, `/dflow-poll` 의
승인 감지)이 그 작업을 머지 후보로 보지 않는다. 승인된 뒤 `/dflow-merge <id8>` 로 지정해 머지한다. 완료 보고 때 이
사실을 사용자에게 한 줄로 알린다. 설계·검증 기록과 자동 머지가 필요한 작업은 처음부터 `/dflow-dev <ref>` 로 개발한다 —
사용자가 "착수하고 구현까지" 를 맡기면 이 스킬로 직접 구현하지 말고 `/dflow-dev <ref>` 를 쓴다.

### 포기

```bash
dflow.sh release <순번>
```

claim 했던 작업을 포기. 상태 -> ready 로 돌아감.

## 금지사항 (명령형)

다음을 엄격히 금지한다:

- **옵션은 반드시 서브커맨드 앞에** — `dflow.sh --as bob@example.com list` (O), `dflow.sh list --as bob@example.com` (X). 뒤에 붙이면 에러 없이 다른 신원으로 조용히 실행되는 오동작 발생.
- **토큰을 echo·파일 기록·명령 문자열에 보간하지 않는다** — env 확장으로만 사용.
- `DFLOW_API_BASE` 기본값을 지어내지 않는다 — 미설정 시 즉시 실패.
- `--pct 100` 또는 `progress 100` 금지. approve 시도 금지(승인은 사람 몫).
- 409 충돌을 재시도로 뚫지 않는다 — 상태를 `dflow.sh show <순번>` 으로 확인하고 사용자에게 보고.
- 실패를 성공으로 요약하지 않는다 — 정직한 상태 전달.
- git author 를 D'Flow 신원으로 바꾸지 않는다 — 커밋 author 는 PC 주인 그대로.

### 작업 대상이 D'Flow 자신이면

- `git add -A` 금지 — 항상 파일명을 명시해 stage 한다.
- 마이그레이션과 코드를 같은 커밋에 담지 않는다(G1 pre-push 훅이 검사).
- `src/app/globals.css`, `src/app/layout.tsx`, `src/app/(app)/layout.tsx`, `src/components/app/*` 변경 시 'Preview 확인 필요(G2)' 를 사용자에게 경고.

## 세션 복구

로컬 상태 파일에 의존하지 않는다. 언제든:

```bash
dflow.sh list --scope claimed
```

로 서버에서 claimed 상태 작업을 복원한다.
