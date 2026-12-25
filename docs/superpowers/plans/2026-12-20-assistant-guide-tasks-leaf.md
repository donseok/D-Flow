# AI 도우미 2차(따라하기·이 화면 할 일·최하위 작업 확인·대화 유지·이름) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 처음 쓰는 사람을 화면 위에서 짚어 주는 따라하기, AI 호출 없는 「이 화면 할 일」 목록, WBS 명령의 최하위 작업 확인, 새로 고침에도 남는 대화를 더하고 도우미 이름을 「길잡이」로 바꾼다.

**Architecture:** 따라하기 각본은 매뉴얼 머리말 `guides:` → `hints.generated.json` → `/api/chat/context` 의 hints 로 브라우저에 온다(1차 힌트와 같은 길). 짚어 주기는 순수 상태 기계 + `data-guide` 표지를 찾는 오버레이 부품이고, 「이 화면 할 일」은 지금 화면 힌트의 tasks 로 그린다. 최하위 확인은 결정형 명령(`src/lib/ai/commands/*`)의 펼침 제안 + 포털 조회 `leaves` + 지시문 규칙 세 길이다. 새 로직은 새 파일에 두고 `AssistantChat.tsx`(2,200줄)에는 연결만 더한다.

**Tech Stack:** Next.js 15 App Router, React, TypeScript, Tailwind v4, vitest(+jsdom, Testing Library), `scripts/manual-build.mjs`.

**Spec:** `docs/superpowers/specs/2026-12-20-assistant-guide-tasks-leaf-design.md`

## Global Constraints

- 작업 위치: 워크트리 `/Users/jerry/D-Flow-wt/assistant-guide`, 브랜치 `feat/assistant-guide`(main `fc284ff0` 에서). main 체크아웃의 dirty 파일(`LlmProfilesModal.tsx`·`adminUi.ts`·`llm-profile-model-select.test.tsx`)은 건드리지 않는다. push 금지.
- `git add -A` 금지 — 파일명을 적어 stage. 커밋 메시지 한국어("왜"), 끝 줄 `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- 마이그레이션 없음. 런타임 의존성 추가 없음. UI 위험 파일(`src/app/globals.css`, 레이아웃 파일들, `src/components/app/*`) 수정 금지.
- 상태 변형 display 유틸(`group-hover:flex`, `data-[state=open]:hidden` 등) 금지 — 반응형 안전망이 이긴다.
- 문구는 사전(`src/lib/i18n/dict/*`)에 한국어로만. 라이트 테마 토큰만(다크 블록 금지).
- 매뉴얼 본문은 브라우저로 보내지 않는다. 머리말 보강(hints·guides)만 브라우저로 간다.
- 지시문 `AGENT_SYSTEM_PROMPT` 는 고정 글(값 끼워 넣기 금지 — 프리픽스 캐시).
- 매뉴얼 머리말·본문을 바꾸면 `npm run manual:build` 를 돌리고 생성물(`chapters.generated.*`·`hints.generated.json`)도 같은 커밋에 넣는다.
- 각본 한도: `say` ≤ 120자, 단계 ≤ 8, 한 화면 guides ≤ 4. 짚을 곳 못 찾음 대기 3,000ms. 최하위 상한 200건. 대화 유지: 최근 30개 메시지·200,000바이트.
- 새 이름은 「길잡이」(처음 소개는 "D'Flow 길잡이"). 옛 이름(「AI 도우미」·「AI 어시스턴트」·「챗봇」)은 찾는 말로만 남긴다. 코드 식별자·경로·DB 값(`chatbot` 모듈 id 등)은 그대로.
- 테스트는 `npx vitest run <파일>`. 각 작업 끝에 `npx tsc --noEmit` 통과.

## Review Focus

- 짚을 요소가 DOM 에는 있지만 안 보일 때(`display:none`, 접힌 줄, 크기 0) — 못 찾은 것으로 보고 3초 뒤 「찾지 못함」 말풍선을 띄운다(보이지 않는 곳을 짚지 않는다). → Task 3 테스트.
- 따라하기 중 브라우저 뒤로 가기·다른 메뉴로 이동 — 안내를 끝내고 "화면이 바뀌어 따라하기를 멈췄습니다" 한 줄을 남긴다. → Task 3 테스트.
- 상위 작업의 최하위가 모두 이미 목표 값이거나 모두 바꿀 수 없음 — 적용 단추 없이 "바꿀 작업이 없습니다"와 까닭별 건수를 보인다. → Task 6·7 테스트.
- 같은 탭에서 다른 사용자로 다시 로그인 — 앞 사용자의 대화가 보이지 않는다(열쇠에 사용자 id). → Task 9 테스트.
- `sessionStorage` 가 깨진 값이거나 저장 용량 초과(QuotaExceededError) — 앱이 멈추지 않고 그 열쇠를 버린 뒤 경고 로그만 남긴다. → Task 9 테스트.

---

### Task 1: 각본(guides) 머리말 꼴 — 빌드·검사·힌트 전달

**Files:**
- Modify: `src/lib/manual/hints.ts` (타입·`validateHints`·`ScreenHint` 만들기)
- Modify: `scripts/manual-build.mjs` (`SCREEN_KEYS` 에 `guides`, `normalizeScreen` 이 guides 를 정리)
- Modify: 힌트를 `ScreenHint` 로 바꾸는 곳(`screenHintsFor` — `src/lib/ai/help*`/`src/lib/manual/*` 에서 grep) — guides 를 그대로 싣는다
- Test: `tests/manual/hints.test.ts`

**Interfaces:**
- Produces (in `src/lib/manual/hints.ts`):
  ```ts
  export type GuideWait = 'click' | 'input' | 'next'
  export interface GuideStep { say: string; target?: string; label?: string; wait: GuideWait; missing?: string }
  export interface ScreenGuide { task: string; steps: GuideStep[] }
  // ScreenHintSource.guides: ScreenGuide[]   (없으면 [])
  // ScreenHint.guides: ScreenGuide[]
  export const GUIDE_LIMITS = { say: 120, steps: 8, perScreen: 4 } as const
  ```
- 결정: 스펙 §4.3 의 `open`(첫 단계에서 다른 화면 열기)은 만들지 않는다 — 따라하기는 「이 화면 할 일」에서 지금 화면의 일로만 시작하므로 쓸 곳이 없다(YAGNI).

- [ ] **Step 1: 실패하는 테스트** — `tests/manual/hints.test.ts` 에 `describe('guides')`:
  - `validateHints` 가 다음을 각각 오류로 낸다: `task` 가 같은 화면 `tasks` 에 없음, `say` 121자, 단계 9개, guides 5개, `target` 과 `label` 을 함께 씀, 둘 다 없는데 `wait` 가 `click`/`input`, `wait` 가 세 값 밖, `target` 이 `/^[a-z0-9]+(\.[a-z0-9-]+)+$/` 꼴이 아님.
  - 올바른 guides(task 일치·`wait:'next'` 단계에 target 없음)는 오류 0.
  - 생성 JSON 의 모든 화면에 `guides` 배열이 있다(없던 화면은 `[]`).
  - `screenHintsFor` 결과의 `p.wbs` 항목에 `guides` 가 실린다(Task 2 전에는 `[]` 여도 키가 있다).
- [ ] **Step 2:** `npx vitest run tests/manual/hints.test.ts` → 새 테스트 FAIL.
- [ ] **Step 3:** 타입·검사·빌드 정리·전달 구현. 빌드는 꼴이 틀리면 지금 screens 검사처럼 `[manual:hints]` 접두 오류로 멈춘다.
- [ ] **Step 4:** `npm run manual:build` → 생성물에 `"guides": []` 가 화면마다 생긴다. `npx vitest run tests/manual` PASS.
- [ ] **Step 5: 커밋** — `src/lib/manual/hints.ts scripts/manual-build.mjs src/content/manual/hints.generated.json <전달 파일> tests/manual/hints.test.ts`.

### Task 2: 각본 세 화면 + `data-guide` 표지 + 할 일 목록 정리

**Files:**
- Modify: `src/content/manual/04-wbs.md`, `05-issues.md`, `06-weekly.md` (머리말 guides), 아래 표의 장들(머리말 tasks·절 제목)
- Modify: 짚을 곳이 있는 부품 — `src/components/wbs/WbsGanttSheet.tsx`(+작업 계획 도구 줄 부품), `src/components/weekly/WeeklySheetView.tsx`/`SheetCell.tsx`, `src/components/issues/*`(등록 단추·창)
- Create: `tests/manual/guide-targets.test.ts`
- 생성물: `npm run manual:build`

**Interfaces:**
- Consumes: Task 1 의 `ScreenGuide`·`validateHints`.
- Produces: `data-guide` 값 이름 규칙 `<화면>.<무엇>`(예: `wbs.cell.actual`, `wbs.toggle.hide-done`, `weekly.cell.body`, `issues.create`). 다른 작업은 이 값을 직접 쓰지 않는다.

각본(단계 글은 해당 매뉴얼 절을 읽고 실제 단추·칸 이름으로 쓴다. 관리자 전용 단계 금지):

| 화면 | task(머리말 tasks 제목 그대로) | 짚을 곳 |
|---|---|---|
| p.wbs | 내 작업의 실적 입력하기 | 실적 칸 `wbs.cell.actual` — **`editableA` 가 참인 칸에만** 붙인다(`WbsGanttSheet.tsx` 2396행 근처 `data-wbs-editable` 와 같은 조건). 1단계 `missing`: "내 팀이 맡은 최하위 작업이 없어 실적을 넣을 칸이 없습니다." 클릭 → 입력(`wait: input` — 칸이 입력칸으로 바뀌어도 같은 표지 안이어야 하므로 입력칸 바깥 칸 요소에 표지를 단다) → `next` |
| p.wbs | 보고 싶은 작업만 보기 | 실제 조작(완료 숨김·열 숨김·접기)의 단추 |
| p.weekly | 칸 고르고 입력하기 | 내가 쓸 수 있는 칸(읽기 전용 칸에는 표지 없음) |
| p.issues | 이슈 등록하기 | 등록 단추 → 창의 제목 칸 → 저장 단추(`wait: next` 로 사용자가 직접 저장) |

할 일 목록 정리(스펙 §5 — tasks 는 해낼 수 있는 절차만). 절 제목을 바꾸면 그 절을 가리키는 `#앵커` 링크·tests 항목·help-eval `questions.json` 의 section 도 같이 고친다:

| 장 | 지금 | 바꿈 |
|---|---|---|
| 05-issues | 만드는 순서 | 절 제목 → 이슈 분석서 만들기 |
| 06-weekly | 사용 방법 | 절 제목 → AI로 칸 다시 쓰기 |
| 30-workspace-admin | 따라 하기 | 절 제목 → 여러 계정 한 번에 만들기 |
| 40-platform-admin | 만드는 순서 / 보관하는 순서 / 삭제하는 순서 | 절 제목 → 워크스페이스 만들기 / 워크스페이스 보관하기 / 워크스페이스 삭제하기 |
| 03-projects-dashboard | 개요를 읽는 순서 | tasks 에서 뺌(읽는 법이지 할 일이 아님) |
| 10-members-attendance | 명단 고치기는 관리자 화면에서 | tasks 에서 뺌 |

- [ ] **Step 1: 실패하는 테스트** `tests/manual/guide-targets.test.ts`:
  - `hints.generated.json` 의 모든 guides 단계 `target` 에 대해 `src/` 아래 `.tsx` 원문에 `data-guide="<값>"` 또는 `data-guide={'<값>'}` 가 하나 이상 있다.
  - `p.wbs`·`p.weekly`·`p.issues` 가 각각 guides 를 1개 이상 가진다.
  - 모든 화면 tasks 에 「만드는 순서」「사용 방법」「따라 하기」「개요를 읽는 순서」「명단 고치기는 관리자 화면에서」가 없다.
- [ ] **Step 2:** `npx vitest run tests/manual/guide-targets.test.ts` → FAIL.
- [ ] **Step 3:** 머리말·절 제목·표지 작성 → `npm run manual:build`.
- [ ] **Step 4:** `npx vitest run tests/manual tests/ai/help-eval/retrieval.test.ts tests/ai/hints-render.test.ts` PASS(검색 점수는 1차 기준 top-3 23/25·howto 13/15 아래로 떨어지지 않는다).
- [ ] **Step 5: 커밋** — 바꾼 md·생성물·부품·테스트 파일을 이름으로.

### Task 3: 짚어 주기 엔진과 오버레이

**Files:**
- Create: `src/lib/ai/guide/tour.ts` (순수)
- Create: `src/components/chat/GuideTour.tsx`
- Modify: `src/lib/i18n/dict/chat.ts` (`chat.guide.*`)
- Test: `tests/ai/guide-tour.test.ts`, `tests/chat/guide-tour.test.tsx`

**Interfaces:**
- Consumes: `ScreenGuide`, `GuideStep`, `GUIDE_LIMITS` (Task 1).
- Produces:
  ```ts
  // src/lib/ai/guide/tour.ts
  export const GUIDE_FIND_TIMEOUT_MS = 3000
  export type TourStatus = 'locating' | 'showing' | 'missing' | 'done' | 'stopped' | 'screenChanged'
  export interface TourState { guide: ScreenGuide; index: number; status: TourStatus }
  export type TourEvent = { type: 'found' } | { type: 'notFound' } | { type: 'advance' } | { type: 'stop' } | { type: 'screenChanged' }
  export function startTour(guide: ScreenGuide): TourState
  export function tourReducer(s: TourState, e: TourEvent): TourState
  export function findGuideTarget(root: ParentNode, step: GuideStep): HTMLElement | null
  // src/components/chat/GuideTour.tsx
  export function GuideTour(props: {
    guide: ScreenGuide
    onHandOff: (task: string, stepNo: number) => void   // stepNo 는 1부터
    onEnd: (task: string, reason: 'done' | 'stopped' | 'screenChanged') => void
  }): JSX.Element | null
  ```
- 동작 결정: `target` 없는 단계(`wait:'next'`)는 화면 가운데 말풍선만. `findGuideTarget` 은 `[data-guide="…"]`(또는 `label` 이면 `button,a,[role=button]` 중 앞뒤 공백 뺀 글자가 같은 것) 가운데 `getClientRects().length > 0` 이고 `aria-hidden="true"` 조상이 없는 첫 요소. 찾을 때까지 200ms 간격으로 다시 보고 3,000ms 넘으면 `notFound`. 다음 단계로: `click` 은 문서 캡처 단계 `click` 의 `event.target` 이 짚은 요소 안(또는 `closest('[data-guide="<target>"]')`), `input` 은 캡처 단계 `input`/`change` 가 같은 조건. 마지막 단계에서 `advance` → `done`. `usePathname()` 이 시작 때와 달라지면 `screenChanged`. Esc → `stopped`. 덮개는 `pointer-events-none`(사용자가 실제 화면을 누른다), 말풍선만 누를 수 있다. 짚은 요소는 `scrollIntoView({block:'center'})`, 스크롤·크기 변경에 위치를 다시 잡는다. 시작 때 `window.innerWidth < 768` 이면 `onEnd` 가 아니라 호출부가 채팅 패널을 접는다(Task 4).
- 문구(사전 키 → 값): `chat.guide.step` "{n}/{total}", `chat.guide.next` "다음", `chat.guide.handOff` "대신 해 줘", `chat.guide.stop` "그만", `chat.guide.missing` "이 단계의 단추를 찾지 못했습니다.", `chat.guide.done` "「{task}」 따라하기를 마쳤습니다.", `chat.guide.screenChanged` "화면이 바뀌어 따라하기를 멈췄습니다.", `chat.guide.stopped` "「{task}」 따라하기를 멈췄습니다.".

- [ ] **Step 1: 실패하는 테스트**
  - `tests/ai/guide-tour.test.ts`: 상태 기계 — `startTour` → `locating`; `found` → `showing`; `notFound` → `missing`; `missing` 에서 `found` → `showing`; `advance` 마지막 단계 → `done`(index 유지); `stop`/`screenChanged` 는 어떤 상태에서든 그 상태로; `done` 뒤 이벤트는 무시.
  - 같은 파일 jsdom: `findGuideTarget` 이 `display:none` 요소(jsdom 에서는 `getClientRects` 를 0개로 흉내)와 `aria-hidden` 조상 아래 요소를 건너뛰고 다음 보이는 요소를 고른다; `label` 로 찾는다; 없으면 `null`.
  - `tests/chat/guide-tour.test.tsx`(fake timers, `next/navigation` mock): 표지 요소를 누르면 2단계 말풍선; 입력칸에 글자를 넣으면 다음; 3,000ms 동안 표지가 없으면 `missing` 단계 문구(또는 `missing` 값) + [대신 해 줘]·[그만]; [대신 해 줘] → `onHandOff('…', 2)`; Esc → `onEnd(task,'stopped')`; pathname 바뀜 → `onEnd(task,'screenChanged')`; 마지막 단계 [다음] → `onEnd(task,'done')`.
- [ ] **Step 2:** 두 파일 FAIL 확인.
- [ ] **Step 3:** 구현.
- [ ] **Step 4:** 두 파일 PASS, `npx tsc --noEmit`.
- [ ] **Step 5: 커밋.**

### Task 4: 「이 화면 할 일」 단추·목록 + 따라하기 연결

**Files:**
- Create: `src/lib/ai/hints/screen-tasks.ts` (순수)
- Create: `src/components/chat/ScreenTasksCard.tsx`
- Modify: `src/components/chat/AssistantChat.tsx` (MsgKind 에 `'tasks'`, 도구 줄 단추, 환영 글 아래 큰 단추, GuideTour 연결)
- Modify: `src/lib/i18n/dict/chat.ts` (`chat.tasks.*`)
- Test: `tests/ai/screen-tasks.test.ts`, `tests/chat/screen-tasks.test.tsx`

**Interfaces:**
- Consumes: `ScreenHint.guides`(Task 1), `GuideTour`(Task 3), 기존 `screenIdForHref(href, groups)`(`src/lib/ai/hints/render.ts`).
- Produces:
  ```ts
  export interface ScreenTaskItem { title: string; ref: string; guide: ScreenGuide | null }
  export function screenTasksFor(hints: readonly ScreenHint[], screenId: NavItemId | null): ScreenTaskItem[]   // 없으면 []
  ```
- 동작 결정: 단추 「이 화면 할 일」은 [자동] 단추 오른쪽, `screenTasksFor(...)` 가 빈 배열이면 `disabled` + `title` "이 화면에는 안내할 일이 아직 없습니다". 누르면 **AI 를 부르지 않고** `{ kind:'tasks', role:'assistant', content:'', tasks: { screenName, items } }` 메시지 하나를 넣는다. 카드 머리 "「{screen}」에서 할 수 있는 일", 줄마다 제목 + [따라하기](guide 있을 때만) + [대신 해 줘], 마지막 줄 「이 화면 설명해 줘」. [대신 해 줘] = 입력 보내기와 같은 길로 `「{title}」 해 줘`, 설명 = `이 화면 설명해 줘`. [따라하기] = GuideTour 시작(한 번에 하나, 이미 진행 중이면 앞 것을 `stopped` 로 끝냄), 좁은 화면(<768px)이면 채팅 패널을 접는다. GuideTour 의 `onHandOff` → `「{task}」 {n}단계부터 대신 해 줘` 보내기, `onEnd` → 사전 문구 한 줄을 `assistant` 메시지로. `kind:'tasks'` 메시지는 AI 로 가는 이력(옛 스트림의 history 조립, `agentHistoryRef`)에 들어가지 않는다. 응답 중(`loading`)에는 카드 단추가 모두 눌리지 않는다. 대화가 비었을 때 환영 글 아래 같은 단추를 크게 둔다.

- [ ] **Step 1: 실패하는 테스트**
  - `tests/ai/screen-tasks.test.ts`: 힌트의 tasks 순서 그대로; guide 의 task 와 제목이 같으면 그 guide 가 붙고 아니면 `null`; screenId 가 `null`·힌트에 없음 → `[]`; `projectOnly` 힌트 → `[]`(지금 열 수 없는 화면).
  - `tests/chat/screen-tasks.test.tsx`(`ScreenTasksCard` 단독): [대신 해 줘] → `onSend('「내 작업의 실적 입력하기」 해 줘')`; [따라하기] 는 guide 있는 줄에만; `disabled` 일 때 어떤 단추도 콜백을 부르지 않는다.
  - 옛 스트림 history 조립 함수(AssistantChat 안에서 `messages` → 요청 history 를 만드는 곳)가 `kind:'tasks'` 를 빼는지 — 함수가 안에 묻혀 있으면 작은 순수 함수로 빼서 시험한다.
- [ ] **Step 2:** FAIL 확인.
- [ ] **Step 3:** 구현.
- [ ] **Step 4:** PASS + `npx vitest run tests/chat` + `npx tsc --noEmit`.
- [ ] **Step 5: 커밋.**

### Task 5: 포털 조회 `leaves` — 고른 작업의 모든 최하위 작업

**Files:**
- Modify: `src/lib/ai/tools/wbs.ts` (새 도구 `list_wbs_leaves`), `src/lib/ai/tools/types.ts` (이름 합), 도구 등록부(`src/lib/ai/tools/index.ts` 등 `createFindWbsItemsTool` 를 등록하는 곳)
- Modify: `src/lib/ai/agent/portal-query.ts` (`case 'wbs'` 에 `mode === 'leaves'`)
- Test: `tests/ai/tools-wbs-leaves.test.ts`(기존 wbs 도구 테스트 꼴을 따른다), portal-query 테스트 파일에 `leaves` 사례

**Interfaces:**
- Produces: `screen.portal('wbs', { mode: 'leaves', itemId?, query?, projectId? })` 결과
  ```ts
  // facts
  { projectFound: boolean; ambiguous?: true; candidates?: { id: string; code: string | null; name: string; leafCount: number }[];
    targetId?: string; targetName?: string; leafCount?: number; returned?: number }
  // records: 최하위 작업 — { id, code, name, path, status, actualPct(rolled, 반올림), plannedStart, plannedEnd, owners(팀 코드[]) }
  // truncated: leafCount > 200
  export const WBS_LEAF_LIMIT = 200
  ```
- 결정: `itemId` 가 있으면 그것, 없으면 `query` 를 `find_wbs_items` 와 같은 비교(코드·이름·경로 포함)로 찾되 **상위 작업도 후보**다. 후보가 2개 이상이면 records 없이 `ambiguous` + candidates(최대 10). 최하위 작업을 고르면 records 는 자기 하나. 접힌 줄과 무관하게 서버 스냅샷 전체를 본다. 접근·역량 검사는 `find_wbs_items` 와 같은 순서(`checkProjectAccess` 먼저, 팀 목록은 그 뒤).

- [ ] **Step 1: 실패하는 테스트** — 3단 트리(단계 A > 작업 A1(하위 A1-1·A1-2) · 작업 A2): `itemId=A` → records 3건(A1-1·A1-2·A2), `leafCount 3`, `truncated false`; `itemId=A2` → 자기 1건; `query` 가 A1 과 A1-1 둘에 걸림 → `ambiguous` + candidates 2(leafCount 2·1); 최하위 201건 → `returned 200`·`truncated true`; 볼 수 없는 프로젝트 → 기존 거절과 같은 결과; portal-query 에서 `mode:'leaves'` 가 이 도구로 간다.
- [ ] **Step 2:** FAIL. **Step 3:** 구현. **Step 4:** PASS(+ 기존 `tests/ai` 의 도구 목록·게이트 시험). **Step 5: 커밋.**

### Task 6: 결정형 명령 — 상위 작업을 최하위로 펼친 제안·적용

**Files:**
- Modify: `src/lib/ai/commands/types.ts`, `match.ts`, `propose.ts`, `apply.ts`, `pipeline.ts`
- Modify: `src/app/api/chat/command/route.ts` (행위자로 판정 함수 만들기)
- Test: `tests/ai/commands-match.test.ts`, `commands-pipeline.test.ts`, `commands-apply.test.ts`, 새 `tests/ai/commands-bulk.test.ts`

**Interfaces:**
- Produces (`types.ts`):
  ```ts
  // CommandCandidate 에 추가: leafCount?: number   (있으면 상위 작업)
  export type BlockReason = 'not_owner' | 'locked'
  export interface BulkParent { id: string; name: string; leafCount: number }
  export interface BulkRow extends CommandCandidate { after: number }
  export type BulkProposal = {
    kind: 'bulk'; action: 'set_actual' | 'complete'; parent: BulkParent; actualPct: number
    rows: BulkRow[]; unchanged: number; blocked: { id: string; name: string; reason: BlockReason }[]
  }
  // CommandProposal 합에 추가:
  //   | BulkProposal
  //   | { kind: 'too_many'; parent: BulkParent }
  //   | { kind: 'pick_leaf'; parent: BulkParent; leaves: CommandCandidate[] }   // 최대 20건 + leafCount 로 "외 N개"
  export const BULK_LEAF_LIMIT = 200
  export type LeafJudge = (leaf: ComputedItem, pct: number) => BlockReason | null
  ```
- Produces (함수):
  ```ts
  // match.ts
  export function collectTargets(items: ComputedItem[]): { candidates: CommandCandidate[]; leavesOf: Map<string, ComputedItem[]> }
  // propose.ts
  export function buildProposal(cmd: ParsedCommand, matches: CommandCandidate[], ctx: { leavesOf: Map<string, ComputedItem[]>; judge: LeafJudge }): CommandProposal
  // pipeline.ts
  export async function runCommandPipeline(message: string, items: ComputedItem[], today: string, judge: LeafJudge, targetId?: string): Promise<CommandProposal>
  // apply.ts
  export interface BulkApplyResult { applied: { id: string; name: string }[]; failed: { id: string; name: string; error: string }[] }
  export async function applyBulkProposal(p: BulkProposal, selectedIds: readonly string[], act: Pick<ProposalActions, 'updateActual'>): Promise<BulkApplyResult>
  ```
- 결정:
  - `collectTargets` 는 최하위(지금 꼴)와 상위(자식 있는 모든 항목, `leafCount` 붙임)를 함께 낸다. `collectCandidates` 는 지우지 않고 `collectTargets(...).candidates.filter(c => c.leafCount === undefined)` 로 둔다(다른 호출부 보호).
  - 매칭 결과가 상위 하나 → `set_actual`·`complete` 는 펼침, `set_dates` 는 `pick_leaf`(상위 행 날짜를 이 길로 바꾸지 않는다). 상위와 최하위가 함께 걸리면 지금처럼 `disambiguate`(상위는 후보에 `leafCount` 가 있어 화면이 "(하위 N개)"를 붙인다). 최하위 하나 → 지금의 `proposal` 그대로.
  - 펼침: `leafCount > 200` → `too_many`. 각 최하위에 대해 `judge(leaf, pct)` 가 사유를 주면 `blocked`, `Math.round(rolledActualPct) === pct` 면 `unchanged` 건수, 나머지 `rows`(after = pct).
  - route 의 judge: `getActor()` 로 행위자를 읽고 `canEditActual(leaf, actor, projectId)` 가 거짓이면 `'not_owner'`, `pct > 99` 이고 WBS 화면이 100 을 막는 판정(`actualHundredBlocked` 등 `WbsGanttSheet` 가 쓰는 것과 같은 술어)이 참이면 `'locked'`. 행위자 읽기 실패 → 500 이 아니라 `{ kind:'error', message }`(fail-closed, 로그).
  - `applyBulkProposal`: `selectedIds` 중 `rows` 에 있는 것만, 순서대로 하나씩 `updateActual(id, after, currentActual)`; 실패·충돌이 나도 멈추지 않고 이어 간다. 충돌은 `error` 에 "그새 바뀜" 사전 문구.

- [ ] **Step 1: 실패하는 테스트** `tests/ai/commands-bulk.test.ts`: 단계 「설계」(최하위 4: 내 팀 2 중 1개 이미 100, 남의 팀 1, 위임 잠금 1) 에 "설계 완료 처리해줘" → `kind:'bulk'`, rows 1, unchanged 1, blocked [{not_owner},{locked}]; 모두 막힘·같음이면 rows 0; 최하위 201 → `too_many`; `set_dates` + 상위 → `pick_leaf`(leaves ≤ 20); 상위 「설계」와 최하위 「설계 검토」가 함께 걸리면 `disambiguate` 이고 상위 후보에 `leafCount`; 최하위 하나는 예전 `proposal` 과 같음. `applyBulkProposal`: 2번째가 실패해도 3번째를 부르고 `{applied:2, failed:1}`; `rows` 밖 id 는 부르지 않는다. 기존 `commands-*.test.ts` 는 새 시그니처로 고친다(기대값은 그대로).
- [ ] **Step 2:** FAIL. **Step 3:** 구현. **Step 4:** `npx vitest run tests/ai/commands-*` PASS + `npx tsc --noEmit`(AssistantChat 의 기존 호출은 Task 7 에서 새 종류를 다룬다 — 여기서는 타입이 깨지지 않을 만큼만, 새 종류는 기존 `not_found` 와 같은 안내로 떨어지게 둔다). **Step 5: 커밋.**

### Task 7: 펼침 확인 카드 — 늘 보이고 줄을 뺄 수 있다

**Files:**
- Create: `src/components/chat/BulkProposalCard.tsx`
- Modify: `src/components/chat/AssistantChat.tsx` (옛 길 `requestProposal`/`ProposalCard` 자리, 에이전트 길 `wbsCommand` 콜백), `src/lib/i18n/dict/chat.ts` (`chat.bulk.*`)
- Test: `tests/chat/bulk-proposal-card.test.tsx`

**Interfaces:**
- Consumes: `BulkProposal`, `applyBulkProposal`, `BulkApplyResult` (Task 6).
- Produces: `BulkProposalCard(props: { proposal: BulkProposal; state: 'pending' | 'applied' | 'cancelled' | 'expired'; onApply: (ids: string[]) => void; onCancel: () => void })`.
- 결정:
  - 카드: 머리 "「{parent}」 아래 최하위 작업 {leafCount}개", 줄마다 체크칸(기본 전부 체크) + 이름 + 팀 + `before → after`, 아래 "이미 같은 값 {n}건", "바꿀 수 없음 {n}건 — 내 팀 담당 아님 {a} · 승인 단계로만 완료 {b}"(0건 줄은 숨김). 체크가 0이거나 rows 가 0이면 [적용]이 눌리지 않고, rows 0 이면 "바꿀 작업이 없습니다". `state !== 'pending'` 이면 모두 잠김, `expired` 는 "새로 고침으로 닫힌 제안입니다 — 다시 요청해 주세요".
  - 옛 길: `bulk` 응답은 메시지 `proposal` 에 싣고 `ProposalCard` 대신 이 카드를 그린다. `too_many`·`pick_leaf` 는 안내 글(`pick_leaf` 는 최하위 후보를 지금 `disambiguate` 단추 꼴로 보여 고르면 `targetId` 로 다시 요청).
  - 에이전트 길: `wbsCommand` 가 `bulk` 를 받으면 **`autoRunRef`·`approvedRef` 와 상관없이** 이 카드를 메시지로 넣고 사용자의 [적용]/[취소]를 기다린다(abort 되면 `cancelled`). 결과는 AI 에게 `"{parent}: 적용 {a}건, 실패 {f}건({이름: 까닭}…), 이미 같은 값 {u}건, 바꿀 수 없음 {b}건"` 으로 돌려주고 `changes` 에 적용된 줄을 싣는다. 이 승인은 `approvedRef` 에 기억하지 않는다. `too_many`·`pick_leaf` 는 `{ ok:false, message }` 로 AI 에게 알린다.
  - 적용 뒤 `router.refresh()`.
  - `Msg.proposalState` 합에 `'expired'` 를 더한다(Task 9 가 되살릴 때 쓴다).

- [ ] **Step 1: 실패하는 테스트**: 기본 전부 체크; 한 줄 끄고 [적용] → `onApply` 에 나머지 id 만; rows 0 → 적용 단추 없음 + "바꿀 작업이 없습니다"; blocked 사유별 건수 문구; `expired` 문구와 잠김.
- [ ] **Step 2:** FAIL. **Step 3:** 구현. **Step 4:** PASS + `npx vitest run tests/chat` + `npx tsc --noEmit`. **Step 5: 커밋.**

### Task 8: 지시문 규칙과 AI 실측 문항

**Files:**
- Modify: `src/lib/ai/agent/prompt.ts` (규칙·도구 설명), `tests/ai/agent-engine.test.ts`
- Modify: `tests/ai/help-eval/questions.json`(또는 `llm.eval.test.ts` 의 문항 목록 — 실측 문항이 있는 곳)

**Interfaces:**
- Consumes: 포털 `mode:'leaves'`(Task 5), `wbsCommand` 의 펼침 동작(Task 6·7).
- 규칙 문구(그대로 넣는다, 78행 wbsCommand 줄 근처):
  - `- WBS 작업을 바꾸라는 말(실적·완료·일정·담당·단계·위임)은 먼저 screen.portal('wbs', { mode: 'leaves', itemId 또는 query })로 대상의 최하위 작업을 모두 읽는다. 바꾸는 것은 최하위 작업뿐이다. 상위 작업의 실적·진척은 하위에서 계산되니 직접 바꾸지 않는다.`
  - `- 바꿀 최하위 작업 목록(이름·지금 값→바꿀 값)을 사용자에게 보이고 확인을 받은 뒤 진행한다. 실적·완료는 screen.wbsCommand 가 그 확인 카드를 띄우므로 따로 묻지 않는다.`
  - `- 화면 표에 접힌 줄이나 "외 N개"가 있으면 화면에 보이는 줄만 믿지 말고 leaves 로 다 읽는다. leaves 결과가 truncated 면 범위를 좁혀 달라고 한다.`
  - 도구 설명의 portal wbs 줄 mode 목록에 `leaves` 추가, wbsCommand 줄에 "상위 작업 이름을 주면 최하위 작업 목록 확인 카드가 뜬다".
- 실측 문항 8개 추가(돌리지는 않는다 — `HELP_EVAL_LLM` 이 있을 때만): 최하위 확인 5(상위 이름으로 완료·실적·일정·담당 바꾸기, 접힌 줄이 있는 화면) — 기대: 첫 도구 호출에 `mode:'leaves'` 또는 `wbsCommand`; 할 일 질문 3("여기서 뭐 할 수 있어?" 등) — 기대: `help card` 또는 `[지금 화면 안내]` 근거 답.

- [ ] **Step 1: 실패하는 테스트** — `agent-engine.test.ts` 에 세 규칙과 `leaves` 도구 설명이 지시문에 있는지(정규식), 지시문에 `${` 가 없는지(고정 글).
- [ ] **Step 2:** FAIL. **Step 3:** 구현. **Step 4:** `npx vitest run tests/ai/agent-engine.test.ts tests/ai/help-eval` PASS(LLM 실측은 건너뜀으로 표시). **Step 5: 커밋.**

### Task 9: 대화 유지(sessionStorage)

**Files:**
- Create: `src/components/chat/chatTypes.ts` (`Msg`·`MsgKind`·`SavedThread` 를 `AssistantChat.tsx` 에서 옮김)
- Create: `src/components/chat/chatPersist.ts`
- Modify: `src/components/chat/AssistantChat.tsx`, `src/app/api/chat/context/route.ts`(`viewerId`)
- Test: `tests/chat/chat-persist.test.ts`, context 라우트 테스트(있는 파일에 `viewerId` 사례)

**Interfaces:**
- Produces:
  ```ts
  export const PERSIST_PREFIX = 'dflow.chat.v1'
  export const PERSIST_MAX_MESSAGES = 30
  export const PERSIST_MAX_BYTES = 200_000
  export function persistKey(viewerId: string, threadKey: string): string          // `${PERSIST_PREFIX}:${viewerId}:${threadKey}`
  export function savePersisted(storage: Storage, key: string, t: SavedThread): void // 던지지 않는다
  export function loadPersisted(storage: Storage, key: string): SavedThread | null
  export function clearPersisted(storage: Storage, viewerId: string): void            // 그 사용자의 열쇠 전부
  // /api/chat/context 응답에 viewerId: string | null (actor.userId)
  ```
- 결정:
  - 저장: 지금 열린 묶음만(`messages` + `conversationStateRef` + `agentHistoryRef`), `loading` 이 아닐 때 `messages` 가 바뀌면. 메시지의 `images` 는 빼고, `at` 은 ISO 문자열. 마지막 30개 메시지, `agentHistory` 는 마지막 10턴. JSON 이 200,000바이트를 넘으면 앞 메시지부터 버려 맞춘다. `setItem` 이 던지면(용량) 그 열쇠를 지우고 `console.warn`.
  - 읽기: `ctx.viewerId` 가 온 뒤, 지금 열쇠로 아직 되살리지 않았고 `messages` 가 비었을 때 한 번. 깨진 JSON·꼴 안 맞음 → 열쇠 지우고 `console.warn`, `null`. 되살릴 때 `proposalState:'pending'` → `'expired'`, `ui` 있는 메시지 `uiLocked: true`, `kind:'tasks'` 메시지는 버린다(화면이 달라졌을 수 있다).
  - 지우기: [새 대화] → 지금 열쇠 삭제. 워크스페이스 바뀜(기존 초기화 effect) → `clearPersisted(storage, viewerId)`. `viewerId` 가 없으면 아무것도 저장·복원하지 않는다.
  - `ProposalCard` 도 `'expired'` 를 잠김 + Task 7 의 같은 문구로 그린다.

- [ ] **Step 1: 실패하는 테스트** `tests/chat/chat-persist.test.ts`(메모리 `Storage` 흉내): 저장→읽기 왕복에서 `at` 이 `Date`, `images` 없음, pending→expired, ui 잠김, tasks 메시지 빠짐; 31개 → 30개; 큰 메시지로 200,000바이트 넘김 → 앞이 잘려 크기 안; 다른 `viewerId` 열쇠로는 `null`; 깨진 JSON → `null` + 열쇠 삭제 + warn; `setItem` 이 `QuotaExceededError` 를 던져도 예외 없음 + 열쇠 삭제; `clearPersisted` 가 그 사용자 열쇠만 지운다. context 라우트: 응답에 `viewerId` 가 actor 의 userId.
- [ ] **Step 2:** FAIL. **Step 3:** 구현(타입 이동은 동작 변경 없이 먼저). **Step 4:** PASS + `npx vitest run tests/chat tests/ai` + `npx tsc --noEmit`. **Step 5: 커밋.**

### Task 10: 매뉴얼 12장 갱신과 이름 바꾸기(「길잡이」)

**Files:**
- Modify: `src/content/manual/12-ai-assistant.md` (새 기능 절 + 이름), 옛 이름이 나오는 다른 장
- Modify: `src/lib/i18n/dict/*.ts` (사용자에게 보이는 옛 이름 전부), `src/lib/ai/agent/prompt.ts` 첫 줄 자기 이름, JSX 안 하드코딩 문구(있으면), 대화 내보내기 제목(`src/lib/ai/agent/chat-export.ts`)
- Create: `tests/i18n/assistant-name.test.ts`
- 생성물: `npm run manual:build`

**Interfaces:**
- 12장에 절 넷을 더한다(제목 그대로): 「이 화면 할 일 보기」, 「따라하기」, 「상위 작업을 한꺼번에 바꿀 때」, 「새로 고침해도 대화가 남습니다」. 절 내용은 Task 3·4·7·9 의 실제 문구·단추 이름으로 쓴다. 12장 머리말 tasks 에 앞의 둘을 더하고, `ws.help`·12장 화면 keywords 에 「AI 도우미」「AI 어시스턴트」「챗봇」을 찾는 말로 남긴다.
- 이름 규칙: 「AI 도우미」「AI 어시스턴트」→「길잡이」, 이 도우미를 가리키는 「챗봇」→「길잡이」(`module.chatbot` 표시 이름, 「회의록 챗봇」→「회의록 길잡이」, 서버 오류 문구 포함). 환영 인사 "안녕하세요, D'Flow 길잡이입니다." 지시문 첫 줄 "너는 D'Flow 포털 전체를 담당하는 길잡이(AI 도우미)다." 주석·식별자·경로는 그대로.

- [ ] **Step 1: 실패하는 테스트** `tests/i18n/assistant-name.test.ts`: 모든 사전 값에 「AI 도우미」「AI 어시스턴트」「챗봇」이 없다; `chat.panel.title` 이 「길잡이」; 매뉴얼 본문(머리말 keywords 제외)에 옛 이름이 없다; `findHelp('AI 도우미')` 첫 결과가 12장.
- [ ] **Step 2:** FAIL. **Step 3:** 바꾸기 + 12장 절 작성 + `npm run manual:build`. **Step 4:** `npx vitest run` 전체 PASS, `npm run lint` 오류 0, `npm run build` 성공. **Step 5: 커밋.**

---

## 끝난 뒤(컨트롤러)

- 로컬 화면 확인: `D-Flow-backup/ui-check-kit` 로 임시 자료 → 세 화면 따라하기를 끝까지(1440·390px), 「이 화면 할 일」, 상위 작업 완료 명령 → 펼침 카드, 새로 고침 뒤 대화 남음. 그 뒤 임시 자료 삭제·`db:stop`.
- 전체 브랜치 리뷰 → 사용자에게 머지·배포 확인.
