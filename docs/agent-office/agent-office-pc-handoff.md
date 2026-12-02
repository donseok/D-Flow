# 다른 PC에서 이어서 개발하기 — 에이전트 오피스 실습

작성: 2026-10-23. 이 문서는 실제로 생성한 D-Flow 실습 프로젝트에 개발 PC를 연결하기 위한 메모입니다.

## 실습 프로젝트

| 항목 | 값 |
|---|---|
| 워크스페이스 | 기본 워크스페이스 |
| 프로젝트 | 에이전트 오피스 실습 |
| 프로젝트 ID | `fd5594a0-2c49-4cac-99f1-f7d06cfee33c` |
| 서버 | `https://d-flow-eight.vercel.app` |
| 작업 계획 | [웹 WBS 열기](https://d-flow-eight.vercel.app/p/fd5594a0-2c49-4cac-99f1-f7d06cfee33c/wbs) |
| 에이전트 오피스 | [오피스 열기](https://d-flow-eight.vercel.app/p/fd5594a0-2c49-4cac-99f1-f7d06cfee33c/agents/office) |
| WBS 가져오기 | [마크다운 가져오기](https://d-flow-eight.vercel.app/p/fd5594a0-2c49-4cac-99f1-f7d06cfee33c/import) |

## 2026-12-02 진행 상태 — 여기서 이어 하기

완료:
- 실습 저장소 `donseok/office-demo`(비공개) 생성 — Node ESM 기준선(`npm test`), README·CLAUDE.md, dflow-kit 스킬을 main 에 올렸다. 다른 PC 는 `gh repo clone office-demo ~/work/office-demo` 만 하면 스킬이 따라온다.
- 프로젝트 전용 팀 `에이전트개발팀`(코드 `AGT`) 생성 — 담당팀으로 쓴다.
- (맥북 에어에서만) `~/.dflow/hooks/heartbeat.sh` 와 `~/.claude/settings.json` 훅 등록, `.env` 에 서버 주소·프로젝트 ID. 새 PC 에서는 아래 8절처럼 다시 한다.

남은 일(순서대로, 웹은 관리자 계정):
1. **개발 계정 1개** — 워크스페이스 → 운영 → 멤버·초대(프로젝트 선택 `에이전트 오피스 실습` 확인) → 계정 추가: 이름 `개발-PC1`, 이메일은 본인 Gmail 의 `+dflow-pc1` 별칭, 워크스페이스 역할 멤버, **이 프로젝트 권한 멤버**(기본값 조회로 두면 명단에 안 오른다), 비밀번호는 직접 정해 보관.
2. **명단** — 프로젝트 → 팀 구성: 개발-PC1 의 팀에 `에이전트개발팀` 체크 → 저장. 본인 계정도 「사람 추가」(본인 이메일) → 권한 **관리자**, 팀 체크 → 저장(관리자로 올라가야 완료 보고 알림이 온다).
3. **WBS** — 손으로 만든 4행은 `external_ref` 가 없어 가져오기와 맞물리지 않는다. 작업 계획에서 `PH-01` 을 열어 구조 편집 → 삭제(하위 3행도 같이 지워진다. 주문 0건이라 안전) → 설정 → 일반 → WBS 가져오기 → 「WBS 마크다운 (wbs.md)」 탭에 [agent-office-demo-wbs.md](./agent-office-demo-wbs.md) 업로드(신규 8). 업로드하면 작업 5건에 대기 주문이 바로 생긴다.
4. **담당자·담당팀** — 작업 계획에서 행 체크 → 「대량 수정」. 담당자: TSK 5행 = 개발-PC1, PH·WP 3행 = 본인. 주관 팀: 8행 전부 `에이전트개발팀`. 담당자와 주관 팀은 **두 번에 나눠** 적용한다(같이 하면 거부). 부모 행 상세 패널로 담당자를 넣지 않는다(빈 하위 행까지 전파된다).
5. **위임** — 팀 → 에이전트 → 위임·승인 → `TSK-01-01` 줄만 위임 체크.
6. **토큰** — 시크릿 창에서 개발-PC1 로 로그인 → 내 계정 → 개인 액세스 토큰 → 허용 프로젝트 `에이전트 오피스 실습`만, 스코프 **조회 (work:read) 와 claim (work:claim) 둘 다 체크**(화면의 "조회 포함" 설명과 달리 조회가 빠지면 403). 토큰은 그 PC 의 `~/work/office-demo/.env` 의 `DFLOW_PATS=` 뒤에 직접 붙인다.
7. **확인 → 실행** — `dflow.sh doctor`(종료 코드 말고 출력의 인증 실패 여부를 본다) · `me` · `list --scope assigned` → Claude Code 를 office-demo 에서 열고 `/dflow-dev <주문 id 앞 8자리>`(TSK-ID 는 안 된다). 승인은 관리자 계정(관리자는 자기 담당 작업도 승인할 수 있다), 합치기는 `/dflow-merge`.

이전 기록(2026-10-23) — 프로젝트 생성, WBS 단계 `단계 / 묶음 / 작업` 설정, 에이전트 모듈 켜짐 확인.

현재 미완료(2026-10-23 19:45 기준): **샘플 WBS 등록이 중간에 멈춤**. 웹에서 손으로 `PH-01`, `WP-01`, `WP-02`, `TSK-01-01`(명세 비어 있음)까지만 만들어져 있습니다. 남은 일은 TSK-01-01 명세 입력과 TSK-02-01~04 작업·명세 등록입니다.

이어서 할 방법(택1):
- 손으로 만든 4개 항목을 지운 뒤 아래 **올릴 파일** 절차로 샘플 파일을 한 번에 업로드(권장, 중복 방지).
- 또는 웹에서 남은 항목을 직접 추가하고, 명세는 샘플 파일의 requirements/acceptance 문구를 복사.

## 올릴 파일

[agent-office-demo-wbs.md](./agent-office-demo-wbs.md)를 사용합니다. 안내서 자체를 가져오기에 올리면 안 됩니다.

1. 위의 **마크다운 가져오기** 링크를 엽니다.
2. `WBS 마크다운 (wbs.md)` 탭의 **파일 선택**에서 샘플 파일을 고릅니다.
3. 오류가 없고 신규 8건(상위 항목 3개 + 개발 작업 5개)인지 미리보기를 확인합니다.
4. **적용**을 누릅니다.

샘플 파일에는 자동 착수용 `agent` 태그와 담당자 이메일을 넣지 않았습니다. 업로드 뒤 PC별 개발 계정을 담당자로 지정하고, 실행할 작업의 위임을 켜세요.

## PC별로 나눌 작업

| 작업 ID | 작업 | 권장 PC | 변경할 함수 파일 |
|---|---|---|---|
| TSK-01-01 | 이름 정리 함수 | Mac mini 1에서 처음 한 건 시험 | `src/normalize-name.mjs` |
| TSK-02-01 | 합계 함수 | Mac mini 1 | `src/sum-values.mjs` |
| TSK-02-02 | 퍼센트 표시 함수 | Mac mini 2 | `src/format-percent.mjs` |
| TSK-02-03 | 안전한 나눗셈 함수 | Windows PC 1 | `src/safe-divide.mjs` |
| TSK-02-04 | 긴 문장 줄이기 함수 | Windows PC 2 | `src/shorten-text.mjs` |

각 작업의 명세에는 함수 동작, 자동 테스트, 완료 기준과 변경 범위가 들어 있습니다. 서로 다른 함수·테스트 파일을 사용하며 선행 의존성은 없습니다.

## 개발 PC의 연결 값

개발 대상은 별도 `office-demo` 저장소입니다. **아직 GitHub의 실습 코드 저장소나 PC별 개발 계정·PAT를 새로 만들지는 않았습니다.** 최초 준비는 [상세 안내서](./agent-office-four-pc-guide.md)의 3~8절을 따릅니다.

개발 대상 저장소의 `.env`에 다음을 넣습니다.

```dotenv
DFLOW_API_BASE=https://d-flow-eight.vercel.app
DFLOW_PROJECT_ID=fd5594a0-2c49-4cac-99f1-f7d06cfee33c
DFLOW_PATS=해당_PC_개발계정의_PAT_전체
DFLOW_AS=
DFLOW_AUTOMERGE=0
```

토큰은 각 PC 개발 계정의 **내 계정 → 개인 액세스 토큰(PAT)**에서 발급합니다. 스코프는 `work:claim`, 허용 프로젝트는 위 실습 프로젝트를 선택합니다. 토큰은 이 문서나 GitHub에 기록하지 않습니다.

스킬 설치와 프로젝트 초기 준비가 끝나면 터미널에서 연결을 확인합니다.

```bash
sh .claude/skills/dflow-work/scripts/dflow.sh me
sh .claude/skills/dflow-work/scripts/dflow.sh list --scope assigned
```

담당 작업의 주문 ID 앞 8자리를 확인하고 Claude Code 입력칸에서 실행합니다.

```text
/dflow-dev 실제주문ID앞8자리
```

완료 보고는 별도 관리자 계정으로 웹에서 승인합니다. 승인 후 코드 합치기는 Mac mini 1에서 `/dflow-merge`로 차례대로 수행합니다. 네 PC에서 자동 머지 루프를 동시에 시작하지 않습니다.
