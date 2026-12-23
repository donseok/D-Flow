# D-Flow — 작업 규칙

범용 프로젝트 관리 플랫폼(가칭). wbs-web(원본 리포)의 포크 — 컷오프 `wbs-web@77cf6785`.
Next.js 15 (App Router) + Tailwind v4 + Supabase. 설계 정본: docs/superpowers/specs/2026-09-23-generic-platform-design.md,
SP 별 스펙은 같은 폴더. 포크 규칙은 docs/fork-policy.md.

제품은 한국어 전용이다(2026-10-10 결정). 문구는 사전(`src/lib/i18n/dict/*`)에 한국어로만 둔다 — 영어 사전·언어 전환을 다시 만들지 않는다.
제품은 라이트 테마 전용이다(2026-10-10 결정). 색 토큰은 `:root` 의 라이트 값 하나뿐이다 — 다크 블록·테마 전환·깜박임 방지 스크립트를 다시 만들지 않는다.

## 원본 DB 금지 (최우선)

wbs-web 의 Supabase `rglfgrwwwwdqejohdnty`(원본 운영, 고객 데이터)·`abtyahghvvkcriawffty`(원본 스테이징)에 접속하지 않는다.
`scripts/lib/targets.mjs` 의 금지 목록이 기계적으로 막는다 — 우회 플래그를 만들지 말 것.
예외: `scripts/baseline-dump.mjs`(SP0 기준선, 읽기 전용 1회). docs/superpowers/** 의 옛 문서에 박힌 ref·절차는 원본 리포 기록이다.

## 개발 환경 — 로컬 우선

운영 원격은 2026-10-14 첫 배포로 생겼다 — Vercel 프로젝트 `d-flow`(https://d-flow-eight.vercel.app, GitHub 연결 — `main` push 가 곧 운영 배포)와
Supabase `dflow-prod`(ref `aivjcfoeshnhqdrfteyq`, 무료 플랜). 좌표·환경변수·적용 때 겪은 함정은 `docs/runbook-staging.md` §5.
원격 스테이징은 없다 — 개발·검증은 여전히 로컬 Supabase(Docker)로 완결하고, 운영 DB 를 개발 대상으로 쓰지 않는다.

- 전제: Docker 런타임(Docker Desktop 또는 colima)이 실행 중이어야 한다. `supabase` CLI 설치를 확인한다 — 검증한 버전은 2.75 다.
- `supabase/config.toml` 에서 analytics 를 껐다(colima 호환 — 로그 수집기가 colima 에서 docker 소켓을 마운트하지 못한다).
  Studio 의 로그 화면만 빠진다.
- 최초 셋업: `npm run db:start`(로컬 Supabase 기동) → `npm run env:local`(`supabase status` 결과로 `.env.local` 생성) →
  `npm run dev:bootstrap`(워크스페이스 1개 + 그 관리자인 플랫폼 슈퍼유저 계정 등 최소 시드 생성 — 이메일·비밀번호는
  프롬프트로 묻고, `BOOTSTRAP_EMAIL`/`BOOTSTRAP_PASSWORD`/`BOOTSTRAP_WORKSPACE_SLUG`(기본 `default`)/
  `BOOTSTRAP_WORKSPACE_NAME`(기본 `기본 워크스페이스`)/`BOOTSTRAP_MODULES`(쉼표 목록 — 워크스페이스의 허용 모듈. 없으면 비core 전부,
  빈 문자열은 core 만. 다시 돌릴 때 기존 워크스페이스에 값이 있으면 명시했을 때만 덮는다) env 로도 받는다. 비밀번호는 파일에 남기지 않는다)
  → `npm run dev`.
- 스키마를 바꿨으면 `npm run db:reset`(기준선 + 마이그레이션 + seed 를 빈 Postgres 에 재적용)으로 검증한다 —
  이것이 이 리포의 "스테이징 리허설"이며 아래 G4 트레일러의 근거다. 리셋은 계정까지 지우므로 이어서
  `npm run dev:bootstrap` 을 다시 돌린다.
- 작업이 끝나면 `npm run db:stop` 으로 컨테이너를 내린다.

## git 운영

### 커밋

- **`git add -A` 금지.** 항상 파일명을 명시해 stage 한다. 병렬 세션의 dirty 파일과 `.env` 가 섞여 들어간다.
- **마이그레이션과 코드를 같은 커밋에 담지 않는다.** `supabase/migrations/*` 는 별도 커밋으로.
  섞으면 `git revert` 가 코드만 되돌리고 DB 는 남아 롤백이 반쪽이 된다. pre-push 훅(G1)이 막는다.
- 커밋 메시지는 한국어. "무엇"보다 "왜".

### 브랜치

- 일반 작업은 `main` 직행으로 해도 된다.
- **UI 위험 파일을 건드리면 브랜치를 쓴다** — `src/app/globals.css`, `src/app/layout.tsx`,
  `src/app/(app)/layout.tsx`, 범위 레이아웃 셋(`src/app/(app)/w/[slug]/layout.tsx`·`src/app/(app)/p/[projectId]/layout.tsx`·
  `src/app/(app)/(global)/layout.tsx` — SP3b UI-2b, pre-push `UI_RE` 와 같은 목록), `src/components/app/*`.
  이 파일들은 전 화면에 영향을 주는데 **빌드·린트·타입체크·테스트로 깨짐이 잡히지 않는다**
  (2026-07-27 사고 때 vitest 2438건이 전부 통과했다). Vercel Preview 에서 눈으로 봐야 한다.
  ```bash
  git switch -c ui/<주제>
  git push -u origin HEAD      # 사람 확인 후 push. Preview URL 에서 화면 확인(Preview 환경변수가 생긴 뒤 기준)
  git switch main && git merge ui/<주제> && git push   # ff 머지도 괜찮다. 여기도 push 는 사람 확인 후
  ```
  pre-push 훅(G2)은 **"원격 어디에도 올라간 적 없는 UI 커밋"** 이 main 으로 가는 것만 막는다.
  브랜치로 한 번이라도 push 했다면 Preview 를 받은 것이므로 ff 머지든 `--no-ff` 든 통과한다
  (이 문단은 쓸 수 있는 Preview 가 있는 이후 기준 — 지금은 바로 아래 ⚠️ 참고).

  ⚠️ **지금은 쓸 수 있는 Preview 가 없다** — Vercel 프로젝트는 생겼지만(2026-10-14) 환경변수를 Production 에만 넣어서, 브랜치 push 로 생기는
  Preview 배포에는 Supabase 좌표가 없다(Preview 가 운영 DB 를 보게 할지 미결정). 눈확인은 로컬 `npm run dev` 로 하고,
  트레일러는 `Preview-checked: local <YYYY-MM-DD HH:MM> — <확인 화면>` 을 남긴다. (Preview 환경이 정해지면 원래 규칙으로 복귀한다.)

- 마이그레이션 리허설: 로컬 `npm run db:reset` 초록 → 트레일러 `Staging-verified: local db reset <일시>`(G4).
- `git push --force origin main` 금지. push 는 사람 확인 후. **`main` push 는 운영 배포다** — 마이그레이션이 든 push 는
  운영 DB 에 먼저 적용하고(`npm run db:apply … --target prod`) 올린다. 코드가 먼저 나가면 운영이 없는 스키마를 찾는다.

### pre-push 훅

`.githooks/pre-push` — `npm install` 이 `core.hooksPath` 를 걸어 자동 설치된다(리포에 커밋되므로 모든 PC 에 따라감). 검사는 다섯:

| | 내용 | 예외 |
|---|---|---|
| G1 | 마이그레이션+코드 혼합 커밋 차단 | 머지·revert 커밋은 제외 |
| G2 | Preview 를 거치지 않은 UI 변경의 main 직행 차단 | `Preview-checked:` 트레일러 |
| G3 | 반응형 안전망 desync·충돌 검사 | vitest 없으면 건너뛰고 그 사실을 알림 |
| G4 | 0001+ 마이그레이션의 main 직행 차단(스테이징 리허설 트레일러) | 범위 내 빈 커밋 트레일러로도 인정 |
| G5 | 원본 리포 사본(`c40de1a`, 로컬 `main-fork-history`)이 조상인 ref 의 push 차단 | 없음 — `SKIP_GUARD` 로도 우회 불가 |

검사 대상은 **이번 push 로 원격에 처음 올라가는 커밋**(`--not --remotes`)뿐이다. 브랜치에 `origin/main` 을 머지해도 남의 커밋이 검사에 끌려들어오지 않는다.

빌드/테스트는 이 훅이 돌리지 않는다. GitHub Actions(`.github/workflows/ci.yml`)가 push/PR 뒤에 lint·test·build 와
db 기준선 대조를 돌리지만 사후 검사라 push 를 막지는 못한다(Vercel 은 Actions 결과를 기다리지 않고 `main` 을 바로 배포한다). push 전에 `npm run lint`·
`npm run test`·`npm run build` 를 직접 돌리고, push 뒤 Actions 결과를 확인한다.
긴급 우회는 `SKIP_GUARD=1 git push`(G5 는 예외). (SP0 의 첫 push 는 squash 루트가 G1 에 걸려 SKIP_GUARD=1 과 1회성 강제 교체로
올렸다 — docs/fork-policy.md. 그 뒤로는 `main` force push 금지가 그대로다.) (배포 뒤에는 `SMOKE_URL=https://d-flow-eight.vercel.app npm run smoke:prod`
로 재확인한다.)

킷에 실리는 스킬 문서(`.claude/skills/` 의 `dflow-work`·`dflow-dev`·`dflow-poll`·`dflow-merge`·`dflow-team`·`dflow-export`·`dflow-wbs-nlevel`·`_shared/node`·`_shared/style`, `kit/hooks/` — `.md`·`.sh`)에 `docs/superpowers`·`docs/agent/claude-skill`·`~/project/`·`/Users/`·`/home/` 가 들어가면(예외 표식 줄 제외) `scripts/kit-build.sh` 가 실패해 `prebuild`(`scripts/kit-pack.mjs` — `npm run build`·Vercel 배포)가 멈춘다.

---

## CSS — 반응형 안전망 주의

`src/app/globals.css` 끝에 `@layer` 밖(unlayered) 반응형 display 유틸이 있다(원본 리포에서 물려받음 — 부록: docs/runbook-rollback.md).
2026-07-27 사고의 응급 대응이며 **근본원인은 미확정, 효과도 미검증**이다. 상세는 `docs/runbook-rollback.md` 부록.

unlayered 규칙은 특이성과 무관하게 모든 named layer 를 이긴다. 따라서:

- `group-hover:flex`, `data-[state=open]:hidden`, `print:hidden` 같은 **상태 변형 display 유틸을 쓰지 않는다.** 안전망에 져서 조용히 동작하지 않는다.
- 한 요소에 **컨테이너 쿼리 display 와 반응형 display 를 같이 쓰지 않는다** (`hidden @[15rem]:flex lg:flex`).
- `@theme` 에 `--breakpoint-*` 를 추가하면 **안전망의 하드코딩 값도 같이 고친다.**

셋 다 `tests/css/breakpoint-safety-net.test.ts` 가 검사한다.

---

## 데이터

- 새 마이그레이션에는 `supabase/rollbacks/NNNN_<이름>_rollback.sql` 을 함께 만든다(`supabase/migrations/` 에 두면 CLI 가 같이 적용한다).
- `supabase db push` 는 쓰지 않는다. 원격 적용은 `PROD_REF=aivjcfoeshnhqdrfteyq npm run db:apply -- <파일> --target prod`(파일 하나씩 — 스테이징은 아직 없다).
  적용 뒤 `supabase_migrations.schema_migrations` 에 그 번호의 행을 넣는다(db:apply 는 이력을 남기지 않는다 — `docs/runbook-staging.md` §5).
- 번호는 파일 단위로 유일(`tests/invariants/migration-files.test.ts`).
- 테스트·리허설은 마이그레이션을 번호가 아니라 **접미로** 찾는다(`*_weekly_areas.sql` 꼴 — 머지 직전에 번호가 바뀌어도 rename 이 내용 변경 0 이
  되게). 리허설 파일도 접미 이름(`supabase/rehearsal/<번호>_<이름>_*.sql`)이고 본문에 번호를 쓰지 않는다.
- `atomic` 으로 끝나는 식별자는 따옴표로 감싸거나 그 접미사를 피한다 — CLI 2.75 의 문장 분할기가 BEGIN ATOMIC 으로 읽어 여러 문장을 한 번에 보낸다(42601).

## 권한

등급은 **플랫폼 관리자**(`platform_admins`, 코드의 `isSuperuser`·SQL `is_superuser()`) · **워크스페이스 관리자**
(`workspace_members.role='admin'` — 그 워크스페이스 모든 프로젝트의 관리자를 승계) · 프로젝트 **관리자/멤버**다.
**명단 = 권한**: 프로젝트 역할은 명단 행의 `project_members.access_role`('admin'|'member') 한 칸뿐이고,
null 이면 조회 전용이다. 계정 없는 외부 인력(people)은 권한을 받을 수 없다.

**명단 = 읽기 범위**(2026-12-23, `*_project_read_scope` 마이그레이션): 프로젝트를 읽는 사람은 ① 플랫폼 관리자 ② 그 워크스페이스의 관리자
③ 그 프로젝트 명단에 활성 행이 있는 계정(권한 칸이 비어도 — 조회 전용) ④ 프로젝트가 **워크스페이스 공개**(`projects.is_private = false`)일 때의
그 워크스페이스 멤버(조회 전용)다. **기본값은 비공개**이고, 워크스페이스 소속만으로는 그 워크스페이스의 다른 프로젝트를 읽지 못한다
(그 전에는 워크스페이스 멤버가 모든 프로젝트를 읽었고 `is_private` 는 화면 숨김일 뿐이었다).

- 판정식은 하나다 — TS `canReadProjectBy`(`src/lib/domain/authz.ts`) ↔ SQL `can_read_project`·`accessible_project_ids`. 규칙을 바꾸면 둘을 같이
  바꾼다(`tests/rls/project-read-scope.test.ts` 가 계정×프로젝트로 대조하고, `tests/rls/h2-actor.ts` 가 `buildActor` 의 SQL 거울이다).
- `buildActor` 는 `Actor.projectWorkspace` 에 **읽을 수 있는 프로젝트만** 싣는다 — 명단 밖 프로젝트는 `roleIn` 이 null 이라 가드 넷이
  `ERR_MISSING`(없는 프로젝트와 같은 답)을 낸다. service_role 로 프로젝트 행을 읽는 새 경로는 `actor.projectWorkspace`·`canSeeProject` 로 거른다 —
  `is_private` 값만 보고 열지 않는다. 가드 앞의 service_role 선행 조회는 "없음"과 "읽지 못함"을 같은 답(`ERR_MISSING`)으로 돌린다.
- 숨김 집합(`getHiddenProjectIds`)은 소속 워크스페이스의 프로젝트 가운데 읽지 못하는 것이다. 세션 RLS 가 그 id 를 돌려주지 않으므로 service_role 로
  id 만 읽는다 — 서버 안의 판정·거르기에만 쓰고 화면·응답에 싣지 않는다.
- 워크스페이스 공용으로 남는 것: 인물 명부(`people`), 공용 팀, 프로젝트에도 회의에도 묶이지 않은 회의록·폴더. 회의록의 귀속 프로젝트는
  `project_id`, 없으면 연결된 회의의 프로젝트다(정책·화면·외부 API 가 같은 식으로 판정한다). `minutes` 버킷의 객체는 경로가 아니라
  그것을 가리키는 행(`minute_object_visible`)으로 읽기를 판정한다 — 회의록을 옮겨도 옛 경로가 열리지 않는다.
- 계정 화면에서 "조회"로 만든 계정은 고른 프로젝트 명단에 권한 칸이 빈 행으로 오른다(`access_role` 키를 보내지 않는다 — 기존 권한을 지우지 않는다).
  명단에 없는 워크스페이스 멤버는 공개 프로젝트 말고는 아무 프로젝트도 보지 못한다.
- 멤버의 실적·산출물·첨부 쓰기는 **담당 팀이 내 팀이거나 담당자가 나**일 때다(실적·산출물은 맨 아래 작업만). 판정식은 `src/lib/domain/permissions.ts` ↔ SQL
  정책 `member_update_actual`·함수 `can_attach` 이고, 규칙을 바꾸면 둘을 같이 바꾼다(`tests/rls/assignee-actual.test.ts`).

- 판정은 `src/lib/domain/authz.ts`(순수) + `src/lib/authz/**`(가드·`*Access.ts`) 두 곳에서만 한다.
  액션에 `role === '...'` 을 직접 적지 않는다.
- 가드는 넷뿐이다: `requireSuperuser()` · `requireWorkspaceAdmin(wid)` · `requireProjectAdmin(pid)` · `requireProjectMember(pid)`
  (시그니처는 `tests/authz/guard-signatures.test.ts` 가 고정한다).
  `projectId` 를 인자로 받지 않는 액션은 `resolveProjectId(table, id)`(워크스페이스까지 필요하면 `resolveScope`)로 먼저 읽는다.
- **모듈 관문은 가드가 아니다**: `requireModule(scope, moduleId, opts?)`·`requireSessionModule(projectId|null, moduleId)`(`src/lib/modules/gate.ts`)는
  권한 가드 **다음, 입력 검증 앞**에서 꺼진 모듈을 닫는다 — 그 모듈의 행·본문·도구를 돌려주지 않는다. 오류 코드 매핑은
  `ERR_MODULE_DISABLED`(404)지만 **반환 형태는 항목마다 다르다**(결과 유니온이 아닌 액션·셸 항목은 그 항목만 비운 빈 값, `/api/track` 은
  200 `skipped`, 회의록 업로드는 409 `module_disabled`). 페이지는 `requireModulePage`, 세션 없는 경로(워커·외부 API·
  공유 링크)는 `{ client: admin }` 을 넘긴다. 새 액션·라우트 핸들러는 `tests/gates/manifest.ts` 에 모듈 또는 `null` 을 적어야 열거 게이트를
  통과한다 — `null` 항목의 사유(note)는 가드가 `session`·`public`·`cronSecret`·`minutesSecret` 일 때만 강제된다.
- `module: null` 항목(core 액션·라우트)이 새 RPC 를 부르면 같은 커밋에서 `tests/gates/_rpc-tables.ts` 에 그 RPC 가 쓰는 표를 더한다 —
  열거 게이트(`tablesInNode`)가 `.rpc('x')` 를 그 표로 읽고, 대응이 없으면 `rpc?:x` 로 실패한다.
- 옛 `memberships`·`project_roles` 는 0003 에서 폐기됐다(`effectiveLegacyRole` shim 도 없다).
- 옛 `agent_projects`·`agent_runners` 는 0041 에서 폐기됐다 — 에이전트 사용 여부는 프로젝트 설정 `modules.enabled` 의 `agents` 하나, 토큰은 `integration_credentials` 다.
  워크스페이스는 화면·자격증명 행이 명시한다: `requireSessionModule(null, …)` 은 core 만 통과하고 소속에서 워크스페이스를 짐작하지 않는다.
- **회의록·위키·AI 브리핑은 RLS 쓰기 정책이 없다.** service_role 로 쓰기 때문에
  RLS 2차 방어선이 없고 서버 액션 가드가 유일한 관문이다. 이 계열을 손댈 때 특히 주의할 것.
- **주간 영역·주간 문서 생성·상속 공용 팀 전환은 RLS 쓰기 정책이 없다**(SP4). 쓰기는 service_role 만 실행하는 DEFINER RPC
  (`upsert_project_area`·`create_weekly_report`·`convert_inherited_teams`)이고, RLS 대신 **RPC 안에서 행위자 등급을 다시
  판정한다**(`actor_is_project_admin(p_actor, …)` — 액션 가드와 두 관문). 세션의 영역·주간 구조 쓰기 길은 닫혀 있다(열 권한은 주간 행 네 칸·문서 제목뿐).
  **WBS 가져오기**의 앱 경로도 같은 꼴의 `import_wbs_cmd`(DEFINER·service_role, 등급 재판정·영수증·멱등)다. 옛 `import_wbs`·`replace_wbs`·`import_wbs_upsert(uuid, jsonb, uuid)`(에이전트 가져오기 — 0000 기준선의 INVOKER 함수)의
  **authenticated 실행권은 0039(`authz_legacy_cleanup`)가 회수했다** — service_role 만 실행한다(0006 이 public·anon 을, 0039 가 authenticated 를 회수. 0040 의 사후 검사가 다시 확인한다).
  세션이 PostgREST 로 직접 가져오던 길은 닫혔다. 함수 자체는 남아 있고(`import_wbs_cmd` 가 안에서 부르고, 에이전트 경로가 `import_wbs_upsert` 를 쓴다) 영수증·사전 백업·전환은 `import_wbs_cmd` 쪽에만 있다.
- **`teams` 표는 세션 쓰기 권한이 없다**(0039 — INSERT·UPDATE·DELETE 회수, 쓰기 정책 삭제. 읽기만 남는다). 팀 쓰기는 서버 액션의 service_role 뿐이고, 공용 팀 생성(`create_team`, 0024)·
  코드 변경(`change_team_code`, 0050)·병합(`merge_teams`, 0051)은 service_role 만 실행하는 DEFINER RPC 가 **행위자 등급을 다시 판정한다**(공용 팀은 `actor_is_workspace_admin`,
  프로젝트 전용 팀은 `actor_is_project_admin`). 프로젝트 전용 팀 생성과 이름·정렬·활성 갱신은 RPC 없이 액션이 직접 쓴다 — 그 길은 액션 가드가 유일한 관문이다.
- **WBS 흐름 다섯 열(`stage`·`review_round`·`review_steps`·`dev_workflow`·`tags`)은 RPC 전용이다**(SP5b, 0026 `guard_workflow_columns`).
  JWT 세션의 쓰기는 관리자도 42501 `WORKFLOW_COLUMNS_RPC_ONLY`(INSERT 는 흐름이 꺼진 빈 행만) — 앱 쓰기는 service_role 의 `apply_workflow_event`
  (9인자 `p_expected_step`·DEFINER) 한 길이고, 승인 판정은 액션 가드(`guardStepApproval` — 대기 단계의 승인자가 admin 이면 `requireProjectAdmin`,
  아니면 자기 승인 금지가 붙은 승인 가드)와 RPC 안의 `actor_is_project_admin` 재판정 두 관문이다. 사람의 xx 지정(`setWbsStage(…,'xx')`)도 같은 판정을 거친다.
  유효 단계가 둘 이상·위임·점유 항목의 `actual_pct=100` 은 `guard_workflow_actual` 이 JWT 경로에서 막는다. 위 옛 가져오기 RPC(`import_wbs` 등 INVOKER)는
  0039 뒤로 JWT 가 실행할 수 없다(실행권 회수) — 이 가드는 그와 별개로 흐름 열을 지킨다.
- `p_actor` 를 받는 RPC 에는 **가드 결과의 `actor.userId` 만** 넘긴다(`const g = await require*(…)` → `g.actor.userId`, 같은 파일 도우미로
  넘기면 한 단계까지 추적). 그 밖의 출처(에이전트 토큰 행위자 등)는 `tests/invariants/rpc-actor-source.test.ts` 의 닫힌 목록에 사유와 함께 적는다.
- 사용 현황(`/usage`)은 슈퍼유저 전용 — `canViewUsage()` 와 `0000_baseline.sql` 의 `read_usage_events` 정책이 쌍이다.
- **설정 쓰기는 RPC 한 길이다**(`apply_project_settings`·`apply_workspace_settings`·`create_project_with_settings`, 0012 — 워크스페이스 생성의 `create_workspace_with_admin`(0054)은 설정 표를 직접 쓰지 않고 안에서 `apply_workspace_settings` 를 부른다). 설정 4표(`project_settings`·`workspace_settings`·두 이력)와 `authz_events` 의 이름은 허용 파일에만 두고 그 접근은 읽기(select)뿐이다 — 읽기는 `src/lib/settings/{projectConfig,workspaceConfig}.ts`(해석기)·`src/lib/settings/history.ts`(이력), 쓰기는 `src/app/actions/settings.ts`·`src/app/actions/project.ts`(`createProject` 의 `create_project_with_settings`)·`src/app/actions/platformWorkspaces.ts`(`createPlatformWorkspace` 의 `create_workspace_with_admin` — RPC 가 플랫폼 관리자를 다시 판정한다)·`src/lib/settings/write.ts`(가드 없는 내부 쓰기 — 프로젝트 쪽만, 호출자 닫힘). `tests/invariants/settings-writes.test.ts` 가 src·scripts 원문에서 허용 파일 밖의 표 이름(리터럴·조립 조각·scripts 의 SQL·REST), 허용 파일 안의 쓰기, 리터럴이 아닌 RPC 이름, 내부 쓰기 호출자를 잡는다(의도적 난독화는 못 잡는다). 액션 가드가 유일한 관문이다(RPC 는 등급을 보지 않는다).
- 위 규칙의 전체 설계는 `docs/superpowers/specs/2026-09-23-generic-platform-design.md` §2(조직·권한 모델),
  SP1 구현 결정은 `docs/superpowers/specs/2026-09-24-sp1-org-core-design.md` 에 있다.
- **프로젝트 삭제는 `delete_project` 한 길이다**(0058 — 세션(authenticated)의 `projects` DELETE 권한·정책은 그 마이그레이션에서 회수됐다). 가드는 `requireWorkspaceAdmin(wid)`(프로젝트의 워크스페이스는 `resolveScope('projects', id)`) — 프로젝트 관리자는 지우지 못하고, RPC 가 `actor_is_workspace_admin` 으로 등급을 다시 판정한다. **회의록이 하나라도 있으면(보관된 것 포함) 거부한다** — 회의록은 지우지도, 연결을 풀지도 않는다. 지우는 순서는 RPC 가 정한다: projects 를 따라가는 표에 비-CASCADE 참조·삭제 트리거를 새로 두면 `project_delete_unknown_references()` 의 목록과 삭제 순서를 같은 마이그레이션에서 고친다(아니면 삭제가 `PROJECT_DELETE_UNKNOWN_REFERENCE` 로 멈춘다 — `tests/rls/project-delete.test.ts`). 저장소 파일은 액션이 지우되, 삭제 뒤에도 그 접두를 가리키는 행이 남은 버킷은 건드리지 않는다(옮긴 회의록의 첨부).
- **워크스페이스 소속의 삭제는 `remove_workspace_member` 한 길이다**(0053·0054). 세션(authenticated)의 `workspace_members` DELETE 권한·정책은 0054 에서 회수됐다 — 직접 지우면 초대·토큰이 회수되지 않는다. INSERT·UPDATE(role 열) 세션 권한은 남아 있다(앱은 service_role 경로로 쓴다).
- 워크스페이스 관리 가드는 `requireWorkspaceAdmin(wid)` — `requireSuperuser` 는 플랫폼 17곳(`tests/invariants/platform-guards.test.ts` — SP2 의 11곳에서 비밀번호 재설정을 뺀 10곳 + 워크스페이스 목록·생성·삭제·보관·복원 `src/app/actions/platformWorkspaces.ts` 다섯 + 플랫폼 관리자 목록·계정 찾기 `src/app/actions/platformAdmins.ts` 둘)뿐이다. 비밀번호 재설정(`resetPassword`)은 `requireWorkspaceAdmin(wid)` + 대상 범위 판정(`passwordResetVerdict` — 관리자·다른 워크스페이스에도 속한 계정은 플랫폼 관리자만)이고, 워크스페이스에서 멤버를 빼는 길은 RPC `remove_workspace_member`(0053) 하나다. service_role 클라이언트를 새로 만들면 `docs/sp2-admin-client-audit.md` 에 분류를 적는다.
- **보관된 워크스페이스는 없는 것으로 판정한다**(0056 — `workspaces.archived_at`). 세션 경로는 RLS 의 뿌리 함수(`my_workspace_ids`·`is_ws_member`·`is_ws_admin`·`is_project_admin`·`can_read_project`)와 `buildActor` 가 닫고, RPC 안의 `actor_is_*` 재판정도 false 다. **service_role 로 워크스페이스 자료를 읽거나 쓰는 새 경로(크론·워커·세션 없는 API·공유·초대)는 스스로 보관을 걸러야 한다** — `src/lib/workspace/archived.ts` 의 판정을 쓰고, 못 읽으면 닫는다. 큐 잡은 선점 RPC 가 집지 않을 뿐 지우지 않는다(복원하면 이어서 돈다).

## 에러 처리 3원칙

- 조회 실패를 "데이터 없음"으로 위장하지 않는다 — 표시 = 로깅
- 쓰기 전 선행 조회가 실패하면 중단한다
- 보안 가드는 fail-closed. 모르면 `unknown`

---

## 자주 쓰는 명령

```bash
npm run db:start          # 로컬 Supabase 기동(Docker)
npm run db:reset          # 기준선+마이그레이션+seed 재적용 — 스키마 변경 검증
npm run env:local         # supabase status 결과로 .env.local 생성
npm run dev:bootstrap     # 첫 슈퍼유저 생성(db:reset 뒤에도 다시)
npm run remote:bootstrap -- --target staging|prod   # PROD_REF 필요. 빈 원격 DB 의 첫 플랫폼 관리자·첫 워크스페이스(이미 있으면 아무것도 안 함 — docs/runbook-selfhost.md)
npm run settings:verify   # 로컬 DB 의 설정 값이 레지스트리를 통과하는지(리허설·체크포인트)
npm run dev
npm run build
npm run lint
npm run test
npm run db:stop           # 로컬 Supabase 정지
npm run smoke:prod        # SMOKE_URL=https://d-flow-eight.vercel.app 필요. 프로덕션 스모크
npm run mark:good         # SMOKE_URL 필요. known-good 태그(아직 돌려 보지 않았다)
```
