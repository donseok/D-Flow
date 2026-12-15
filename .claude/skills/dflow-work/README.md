# D-Flow 작업 처리 스킬 (dflow-work)

D-Flow 작업을 Claude Code 에서 직접 조회, 착수, 진행 보고, 완료 보고할 수 있는 스킬입니다.

- **SKILL.md** — 워크플로우·금지사항·명령 규약
- **references/troubleshooting.md** — exit code 별 문제 해결

## 설치 (10분)

가장 쉬운 길은 D-Flow 프로젝트의 **에이전트** 화면 → 「내 PC 연결」이다. 연결 키를 만들고, 나온 명령을 저장소 폴더에서
실행하면 스킬 설치·`.env`·훅 등록·점검까지 한 번에 끝난다(킷 안내서 `kit/README.md` 의 「설치」). 아래는 그 길을 쓸 수 없을 때의
손 설치다.

### 1단계: 개인 액세스 토큰(PAT) 발급

1. D-Flow 웹 인터페이스에 로그인
2. `/account` 접속(우상단 계정)
3. **「개인 액세스 토큰(PAT)」** 구역의 「새 토큰 발급」 폼에서 이름·워크스페이스·허용 프로젝트를 고른다
4. 권한 두 칸을 **모두** 켠다(폼은 기본으로 둘 다 켜 둔다) — 한 칸이라도 빠지면 목록을 못 보거나 착수하지 못한다:
   - **조회 (work:read)** — 작업 목록·상세 조회
   - **claim/release/완료보고 (work:claim)** — 착수·반납·진행·완료 보고·WBS import. 완료 보고(report)·import 는 별도 권한 칸이 없다(2026-08-25 폐지)

5. 토큰 생성 후 **평문 1회만 표시** — 반드시 복사해 저장

### 2단계: `.env` 설정

작업 리포 루트의 `.env` 에 적는다(`dflow.sh` 가 이 파일을 스스로 읽는다. 셸에 `export` 한 값이 있으면 그것이 우선한다):

```bash
DFLOW_API_BASE=https://d-flow.your-org.com
DFLOW_PROJECT_ID=<이 리포가 맡는 프로젝트 UUID — 주소 /p/<UUID>/ 의 값>
DFLOW_PATS=dflow_pat_...
```

**여러 계정 사용 시** (선택) — 쉼표로 잇고 `DFLOW_AS=<prefix>` 로 이 리포가 쓸 키를 고정한다:
```bash
DFLOW_PATS=dflow_pat_alice_...,dflow_pat_bob_...
```

각 명령에서 `--as alice@example.com` 으로 한 번만 다른 키를 쓸 수도 있다.

**보안 권장**:
```bash
chmod 600 .env  # 파일 권한 제한
```

### 3단계: 스킬 설치

스킬은 `~/.claude/skills/` 가 아니라 **대상 리포 안의 `.claude/skills/`** 에 설치한다
(dflow-dev 등이 리포 루트 기준 경로로 동작한다). 경로 둘 중 하나:

**A. 배포 킷 dflow-kit — 표준.** D-Flow 리포 클론이 없는 PC 는 이 방법으로 설치한다. 킷은 서버가 내려 준다:

```bash
mkdir dflow-kit && curl -fsSL <서버 주소>/api/kit/dflow-kit.tgz | tar xz -C dflow-kit
sh dflow-kit/install.sh <대상 리포 경로>
```

`install.sh` 가 `.claude/skills/dflow-*` 7종을 대상 리포에 복사하고, `.env` 초안 생성과
`.gitignore` 보강까지 한다. 갱신도 같은 명령이다(스킬 폴더 단위로 통째 덮는다).

**B. D-Flow 리포 클론이 있는 PC.** 정본 `.claude/skills/` 를 심볼릭 링크한다:

```bash
ln -s /path/to/D-Flow/.claude/skills/dflow-work <대상리포>/.claude/skills/dflow-work
```

⚠️ 정본은 `D-Flow/.claude/skills/` 뿐이다. `docs/agent/claude-skill/dflow-work/` 아래에
사본이 있었으나 정본과 갈라진 채 낡아 2026-08-28 에 지웠다(포인터 README 만 남겼다).
옛 안내를 보고 그 경로를 링크 대상으로 쓰지 않는다.

### 4단계: 설치 확인

대상 리포 루트에서(`.env` 는 `dflow.sh` 가 직접 읽는다 — 앞에 아무것도 붙이지 않는다):

```bash
sh .claude/skills/dflow-work/scripts/dflow.sh doctor
```

문제가 없으면 서버 주소, 프로필별 키 정보, 맨 끝에 `연결 준비 완료` 가 나온다:

```
base: https://d-flow.example
프로필 1: OxMb1D1097Qz 내 PC me@example.com (계약 2.5, 프로젝트 1) [선택됨]
연결 준비 완료
```

문제(`  ✗ `)나 경고(`  ⚠ `)가 있으면 줄마다 원인과 할 일이 적혀 나오고, 끝 줄은 `문제 N건 · 경고 M건` 이다
(`doctor --strict` 는 문제가 있으면 exit 1). 그 줄대로 고치면 된다. 그래도 막히면 `references/troubleshooting.md` 의
해당 exit code 절차를 따른다.

## 사용법 (예시)

### 내 작업 목록

이후 예시의 `dflow.sh` 는 리포 루트에서 `sh .claude/skills/dflow-work/scripts/dflow.sh` 로 부른다(경로를 매번 적기 싫으면 셸 별칭을 둔다).

```bash
sh .claude/skills/dflow-work/scripts/dflow.sh list
```

출력(한 줄에 순번 · 상태 · 우선순위 · 주문 id 앞 8자 · 이름, 탭으로 나뉜다. 상태 RD=대기 CL=착수 RP=승인 대기 AP=승인됨 CX=취소):
```
1	RD	2	aaaaaaaa	로그인 화면 만들기
2	RD	1	bbbbbbbb	주문 목록 API 연결
```

목록이 비면(표준오류로 안내가 나온다) `sh .claude/skills/dflow-work/scripts/dflow.sh doctor` 를 돌려 ✗ 줄대로 고친다.

### 내 신원 확인

```bash
sh .claude/skills/dflow-work/scripts/dflow.sh me
```

출력(`scopes` 에 `work:read`·`work:claim` 이 모두 있어야 하고, `projects` 에 이 리포의 프로젝트가 있어야 한다):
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

### 작업 착수

```bash
sh .claude/skills/dflow-work/scripts/dflow.sh claim 1
```

성공 시:
- 명세 스냅샷 생성: `docs/tasks/TSK-01-01/spec.md`
- **반드시 spec.md 읽고 구현 시작**

⚠️ 브랜치는 만들어지지 않는다 — claim 직후 직접 만든다(SKILL.md 착수 절 참조):

```bash
git fetch origin && git switch -c agent/12345678-task-slug origin/<기본브랜치>
```

### 진행 보고

```bash
sh .claude/skills/dflow-work/scripts/dflow.sh progress 1 50 "개발 50% 완료, 테스트 예정"
```

진행률은 **0~99** 범위만 허용 (100 금지).

### 완료 보고

```bash
git push origin agent/12345678-task-slug
sh .claude/skills/dflow-work/scripts/dflow.sh done 1 "완료·테스트 통과·PR 병합됨" --auto-links
```

**중요**: push 후에 done 호출. push 없이는 exit 2 오류.

## 워크플로우 다이어그램

```
1. dflow.sh list
   ↓
2. dflow.sh claim <순번>
   ├─ exit 4(선행·상태 진행 불가) → git fetch/merge 후 재시도
   └─ exit 0 → spec.md 읽기, agent/ 브랜치 직접 생성
   ↓
3. 구현 & 커밋
   ↓
4. dflow.sh progress <순번> <%> "<요약>"  (선택, 중간 보고)
   ↓
5. git push origin agent/<주문-slug>
   ├─ exit 2 if push 미완료 → git push 후 재시도
   └─ exit 0 if push 완료
   ↓
6. dflow.sh done <순번> "<요약>" --auto-links
   └─ 상태 → reported (승인 대기)
```

`--auto-links` 를 빼먹으면 `evidence` 가 `{}` 로 영구 고정된다 — 후속 작업의 선행 도달
검사가 그 값을 쓴다.

## D-Flow 리포 자체 작업 시 유의

D-Flow 리포에서 작업할 때는 다음 규칙을 따릅니다:

### git 커밋

```bash
# ✓ 파일명 명시
git add src/lib/feature.ts src/lib/feature.test.ts
git commit -m "feat(feature): 기능 추가"

# ✗ git add -A 금지
# → DFLOW_PATS 같은 env 파일과 함께 섞여 올라갈 수 있음
```

### 마이그레이션

마이그레이션과 코드를 **같은 커밋에 담지 않음**:

```bash
# ✓ 마이그레이션 먼저 커밋
git add supabase/migrations/0070_*.sql
git commit -m "db: 스키마 변경"

# ✓ 그 다음 코드 커밋
git add src/lib/...
git commit -m "feat: 기능 구현"
```

### UI 파일 변경 시

다음 파일 변경 시 Vercel Preview 에서 **눈으로 확인**:
- `src/app/globals.css`
- `src/app/layout.tsx`
- `src/app/(app)/layout.tsx`
- `src/components/app/*`

이들 파일은 전 화면에 영향을 주는데 테스트로 깨짐이 안 잡히므로:

```bash
git switch -c ui/feature-name
git push -u origin HEAD
# ← Vercel Preview URL 에서 확인

git switch main && git merge ui/feature-name && git push
```

## 혼자 vs 여럿 작업하기

### 프로필 여럿

```bash
# 모든 프로필의 작업 조회
sh .claude/skills/dflow-work/scripts/dflow.sh list --all

# alice 계정으로 작업 (--as는 반드시 서브커맨드 앞)
sh .claude/skills/dflow-work/scripts/dflow.sh --as alice@example.com list
sh .claude/skills/dflow-work/scripts/dflow.sh --as alice@example.com claim 1
```

리포마다 쓸 키를 고정하려면 그 리포의 `.env` 에 `DFLOW_AS=<prefix>` 를 적는다. prefix 는 `dflow.sh profiles` 로 본다.
`--as` 는 한 번만 다른 키로 부를 때 쓰며 prefix 와 email 을 모두 받는다. 한 계정에 키가 둘이면 email 로는 갈리지 않는다.

### 다중 PC·세션

로컬 상태 파일에 의존하지 않으므로 안전:

```bash
# 다른 PC 에서 claimed 상태 복구
sh .claude/skills/dflow-work/scripts/dflow.sh list --scope claimed
sh .claude/skills/dflow-work/scripts/dflow.sh show <순번>
```

## 문제 해결

**설치 후 스킬이 트리거되지 않으면** (대상 리포 루트에서):
1. 경로 재확인: `ls -la .claude/skills/dflow-work/scripts/dflow.sh`
2. 파일 권한: `chmod 755 .claude/skills/dflow-work/scripts/dflow.sh`
3. Claude Code 재시작

**명령 실패 시**:
- `references/troubleshooting.md` 의 exit code 별 절차 참고
- `sh .claude/skills/dflow-work/scripts/dflow.sh doctor` 로 환경 진단
- `~/.cache/dflow/` 캐시 제거 후 재시도 (드문 경우)

## 스킬 파일 구조

```
<대상 리포>/.claude/skills/dflow-work/
├── SKILL.md                      ← 워크플로우·금지사항
├── README.md                      ← 이 파일
├── scripts/
│   └── dflow.sh                  ← 실행 스크립트 (755 권한)
└── references/
    ├── api-contract.md           ← API 명세
    └── troubleshooting.md         ← 문제 해결 가이드
```

## 지원

문제가 지속되면:

1. `sh .claude/skills/dflow-work/scripts/dflow.sh doctor` 출력 수집
2. 키 확인 (토큰 값은 나오지 않는다): `sh .claude/skills/dflow-work/scripts/dflow.sh profiles`
3. D-Flow 관리자에게 보고 (exit code, 타임스탐프, 위 정보 포함)

---

**마지막 업데이트**: 2026-12-15
**API 계약 버전**: 서버 2.5 · 이 스킬이 기대하는 값 2.4(`scripts/dflow.sh` 의 `CONTRACT_VERSION` — doctor 는 major 만 비교한다)
