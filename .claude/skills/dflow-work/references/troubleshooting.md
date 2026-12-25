# D'Flow 클라이언트 troubleshooting

## exit code 별 진단 및 해결

### exit 0 — 성공

문제 없음.

### exit 2 — 사용법·설정·push 미완료

**원인들**:
- 명령 사용법 오류 (e.g. 순번 누락, 진행률 범위 초과)
- `DFLOW_API_BASE` 미설정
- `progress` 명령에서 진행률 100을 시도
- `done` 명령 호출 시 git push 미완료

**해결**:
1. 명령 사용법 확인: `dflow.sh <명령> --help` (있으면)
2. 설정 확인 — `dflow.sh` 는 저장소 루트의 `.env` 를 스스로 읽는다(셸에 `DFLOW_` 변수를 따로 내보내지 않아도 된다):
   ```bash
   sh .claude/skills/dflow-work/scripts/dflow.sh env DFLOW_API_BASE   # 서버 주소(빈 줄이면 미설정)
   sh .claude/skills/dflow-work/scripts/dflow.sh doctor               # 빠진 값·키 문제를 줄마다 알려 준다
   ```
   토큰 값은 어디에도 찍지 않는다 — `env` 는 토큰을 내지 않고, 키 목록은 `dflow.sh profiles`(prefix 만) 로 본다.
3. 진행률은 0~99 범위만 허용
4. `done` 전에 반드시 push 완료:
   ```bash
   git push origin agent/<주문id>-<slug>
   dflow.sh done <순번> "<요약>" --auto-links
   ```
   `--auto-links` 를 빼먹으면 `evidence` 가 `{}` 로 영구 고정된다 — 후속 작업의
   선행 도달 검사가 그 값을 쓰므로 무해하지 않다.

### exit 3 — 인증 실패

**원인**: 토큰 만료, 폐기, 또는 불일치

**해결**:
1. 웹 로그인 → `/account` → 「개인 액세스 토큰(PAT)」 에서 그 키의 상태 확인
   (또는 프로젝트 에이전트 화면 「내 PC 연결」 → 키 새로 만들기)
2. 토큰 만료 여부 확인 (만료 시 새로 발급)
3. 토큰 폐기 여부 확인 (폐기 시 새로 발급)
4. PAT 형식 재확인: `dflow_pat_` 로 시작해야 함
5. `.env` 에 올바른 토큰이 들어 있는지 확인: `DFLOW_PATS=`(여러 토큰은 쉼표 구분) 또는 `DFLOW_PAT=`(단일) 줄.
   값은 화면에 찍지 말고 `sh .claude/skills/dflow-work/scripts/dflow.sh doctor` 로 어느 키가 어떻게 막혔는지 본다
   (새 키는 「내 PC 연결」의 연결 명령을 다시 실행하면 `.env` 에 들어간다).

토큰 권한도 확인: 「개인 액세스 토큰(PAT)」의 두 칸 `work:read`(조회) + `work:claim`(claim/release/완료보고)이 모두 필요.

### exit 4 — 선행·상태로 인한 진행 불가(로컬 차단 포함)

**HTTP 409 / 403 `code=dependency_not_met` / 로컬 선행 차단** — 선행 계열 두 갈래
(서버 거부·로컬 차단)는 같은 처방(fetch/merge 후 재시도)이고, 409 는 상태 충돌이라
조율이 처방이다. 셋 다 "진행 불가이나 재시도 가능"이라 한 코드로 묶여 있다.

**409 conflict 원인들**:
- 다른 사람이 같은 작업을 동시에 claim/release
- 작업 상태가 예기치 않게 변경됨
- 이미 끝난 작업(바디 `code=item_finished`) 또는 지워진 작업(`code=wbs_item_missing`)의 주문 — 다시 시도해도 풀리지 않는다.
  다른 작업으로 넘어간다. 다시 시켜야 하는 작업이면 사람이 D'Flow 화면에서 재작업을 요청하거나 단계·실적을 되돌린다

**서버 선행 거부** (403 바디 `code=dependency_not_met`, `unmet[]` 동반):
- 선행 항목 미충족(v2.3 `reached:false` — 검수 대기 이상도, 승인도, 실적 100% 도 아님) — stderr 로 흘러나온 바디의 `unmet[]` 로 어느 선행인지 확인

**선행 미반영 원인** (로컬 게이트):
- claim 또는 show 호출 시 선행 작업이 로컬에 merge 되지 않음
- git 히스토리에 선행 커밋 도달 불가능

**해결**:
1. 상태 확인:
   ```bash
   dflow.sh show <순번>
   ```
2. 409 conflict 이면 작업 선택을 바꾸거나 다른 사람과 조율
3. 선행 미반영·선행 거부면 (exit 4):
   ```bash
   git fetch origin
   git merge origin/main  # 또는 해당 브랜치
   dflow.sh claim <순번>  # 재시도
   ```
   **우회 시도 금지** — 실패 이유가 있다.

### exit 5 — 권한 부족

**HTTP 403 원인들**:

| 상황 | 해결 |
|---|---|
| `insufficient_scope` | 토큰 스코프 부족. `/account` 의 「개인 액세스 토큰(PAT)」 에서 `work:read`, `work:claim` 두 칸을 모두 켜 재발급(완료 보고·import 는 `work:claim` 에 포함) |
| `not_claim_owner` | 다른 사람이 claim 한 작업을 당신이 release/report 시도. 소유자에게 요청 |
| `not_assignee` | 배정된 담당자만 claim 가능한 작업. 담당자 변경은 웹 UI에서 |
| `forbidden_role` | 프로젝트 멤버 아님. 프로젝트 관리자에게 멤버십 요청 |
| `dependency_not_met` | **exit 5 가 아니라 exit 4 로 재매핑된다** — 위 exit 4 절 참조 |

**기본 확인**:
```bash
sh .claude/skills/dflow-work/scripts/dflow.sh me
```
출력 예(JSON):
```
{
  "ok": true,
  "user_email": "me@example.com",
  "token_name": "내 PC",
  "token_prefix": "OxMb1D1097Qz",
  "scopes": [
    "work:read",
    "work:claim"
  ],
  "kind": "pat",
  "token_expires_at": "2027-02-13T00:53:24Z",
  "contract_version": "2.5",
  "projects": [
    {
      "id": "1a2b3c4d-1111-4111-8111-111111111111",
      "name": "예시 프로젝트",
      "role": "member"
    }
  ]
}
```

- `scopes` 에 필요한 권한(`work:read`·`work:claim`)이 모두 있는지 확인
- `projects` 에 이 프로젝트가 있고 `role` 이 `member` 이상인지 확인(조회 전용 프로젝트와 에이전트 기능이 꺼진 프로젝트는 나오지 않는다)
- 필요하면 웹 `/account` → 「개인 액세스 토큰(PAT)」 에서 토큰 재발급 또는 프로젝트 관리자에게 멤버십 요청

### exit 6 — 네트워크·서버·로컬 환경 실패

**HTTP 5xx / 네트워크 불가 / 로컬 환경 실패** — 서버 응답 파싱 실패, spec 캐시 파일
쓰기·이동 실패도 여기다(선행 문제가 아니므로 exit 4 로 내지 않는다 — "선행 기다렸다
재시도" 오분기 방지).

**해결**:
1. 네트워크 연결 확인:
   ```bash
   ping $(sh .claude/skills/dflow-work/scripts/dflow.sh env DFLOW_API_BASE | cut -d/ -f3)
   ```
2. `DFLOW_API_BASE` URL 확인 (올바른 호스트인지)
3. 서버 상태 확인 (조직 Slack 또는 상태 페이지)
4. 방화벽/VPN 확인
5. 잠시 기다렸다 재시도

### exit 7 — 기능 꺼짐

**HTTP 404 (의도적 비구분)**

다음 중 하나:
- API 기능이 꺼짐 (`AGENT_API_ENABLED ≠ 'true'`)
- D'Flow 프로젝트가 미등록
- 작업이 없음

**진단**:
```bash
sh .claude/skills/dflow-work/scripts/dflow.sh doctor
```

`doctor` 가 문제(`  ✗ `)와 경고(`  ⚠ `)를 줄마다 원인과 할 일로 말한다 — 그 줄대로 고친다.
`dflow.sh me` 가 exit 7 이거나 `projects` 가 비어 있을 때 doctor 가 가려 주는 흔한 원인은 다음과 같다.

| doctor 의 줄 | 의미 | 해결 |
|---|---|---|
| `이 주소(…)에 D'Flow 에이전트 API 가 없습니다(404)` | `DFLOW_API_BASE` 가 D'Flow 서버 주소가 아니거나 서버에서 기능이 꺼져 있다 | 주소 확인, 그래도 같으면 서버 운영자에게 문의 |
| `프로젝트 xxxxxxxx 에서 에이전트를 쓸 수 없습니다 — ① … ④ …` | 조회 전용 권한 · 프로젝트의 에이전트 기능 꺼짐(프로젝트 설정 › 모듈·메뉴) · 키의 허용 프로젝트에 없음 · `.env` 의 프로젝트 ID 오타 | 줄이 적은 네 원인 순서대로 확인 |
| 문제·경고 없음(`연결 준비 완료`)인데 목록이 비어 있다 | 연결은 정상이고 가져갈 작업이 없다 | 에이전트 화면 「위임·승인」 탭에서 그 작업의 **위임** 칸이 체크됐고 **담당자가 키 주인 본인**인지 확인 후 목록을 다시 조회 |

## cache 와 상태 복구

### cache 위치

- 프로필: `~/.cache/dflow/profiles.json`
- 명세 스냅샷: `docs/tasks/<TSK-ID>/spec.md` (작업 리포에서)

### 명세 스냅샷 갱신

claim 할 때마다 새로 생성되므로 별도 갱신 불필요. claim 후 spec.md 를 반드시 읽으면 된다.

### 상태 로컬 복구

```bash
# 현재 claimed 상태 작업 모두 조회
dflow.sh list --scope claimed

# 특정 작업 상태 확인
dflow.sh show <순번>
```

### 프로필 다중 관리

여러 계정의 토큰이 설정되면:

```bash
# 모든 프로필의 작업 조회
dflow.sh list --all

# 또는 각 프로필별 진단
dflow.sh doctor

# 특정 프로필로 작업 (--as는 반드시 서브커맨드 앞)
dflow.sh --as alice@example.com list
dflow.sh --as alice@example.com claim <순번>
```

**어느 키로 도는지 모르겠다**: `dflow.sh profiles` 가 토큰마다 `prefix`·`name`·`email`·`projects` 와 이 리포 바인딩에
속하는지(`bound`), 지금 설정이 고르는 키인지(`selected`)를 낸다. `.env` 의 `DFLOW_AS=<prefix>` 로 고정한다.
`DFLOW_AS=… 에 맞는 토큰이 없습니다`(exit 2)는 그 값이 어느 토큰의 prefix 와도 다르다는 뜻이다. 이메일·이름은 받지
않는다. 값에 키 전체(`dflow_pat_…`)를 넣었으면 값 대신 `(키 전체가 들어 있습니다 — prefix 12자만 적으세요)` 가 찍히고
`dflow.sh env DFLOW_AS` 도 값을 내지 않고 exit 2 다 — 키의 셋째 `_` 칸(prefix 12자)만 적는다. heartbeat 훅도 같은 값을 따르며, 맞는 토큰이 없으면 아무것도 보내지 않는다.
다른 KEY(`DFLOW_API_BASE` 등)의 값 자리에 키가 들어 있어도 `dflow.sh env` 는 값을 내지 않고 `<KEY> 자리에 연결 키가 들어 있습니다 — 키는 DFLOW_PATS 에만 적고 …` 로 exit 2 다.

## 기타 확인사항

### git branch 상태

`dflow.sh claim` 은 브랜치를 만들지 않는다 — `agent/<주문id 8자>-<slug>` 브랜치는 claim 직후 호출자가 직접 만든다
(`SKILL.md` 의 「착수」 절):
```bash
git fetch origin && git switch -c agent/<주문id8>-<slug> origin/<기본브랜치>
git branch --show-current   # agent/ 로 시작하는 브랜치 위에서 구현·push 한다
```

### 커밋 트레일러 확인

push 전 커밋에 다음이 있는지 확인:
```bash
git log -1 --format=%B | grep "^DFlow-Order:"
```

없으면 추가:
```bash
git commit --amend --trailer "DFlow-Order: <주문 UUID>"
```

## 지속적인 문제

같은 exit code 가 반복되면:

1. 로그 수집:
   ```bash
   dflow.sh doctor
   ```

2. 환경 전체 확인 (토큰 값은 나오지 않는다):
   ```bash
   echo "=== KEYS ===" && sh .claude/skills/dflow-work/scripts/dflow.sh profiles
   echo "=== Network ===" && curl -I "$(sh .claude/skills/dflow-work/scripts/dflow.sh env DFLOW_API_BASE)/api/v1/agent/me"
   echo "=== Git ===" && git status
   ```
   Network 줄은 서버에 닿는지만 본다 — 토큰 없이 부르므로 `401` 이 와도 정상이다(닿았다는 뜻).

3. 조직의 D'Flow 관리자에게 보고 (exit code, 타임스탬프, 위 로그 포함)
