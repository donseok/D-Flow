# AI 도우미 화면 힌트 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** AI 도우미가 화면 목록·현재 화면 카드를 질문과 함께 받고, 매뉴얼을 가중치 검색·절 읽기로 찾아 더 정확하고 적은 호출로 답한다.

**Architecture:** 매뉴얼 장 머리말의 `screens` 보강을 빌드 때 JSON 으로 뽑고(`manual:build`), 서버는 독자 등급으로 거른 화면 힌트를 `/api/chat/context` 로 내려준다. 브라우저는 실제 메뉴 라벨로 화면 목록·카드를 그려 `[화면 설명]` 표지 **뒤**에 붙인다(서버의 2,000자 질문 검사는 표지 앞만 본다 — 서버 수정 없음). `help find`·`help read` 는 서버가 등급을 걸러 처리하고, `help card` 는 브라우저가 이미 가진 힌트로 처리한다.

**Tech Stack:** Next.js 15 App Router, TypeScript, vitest(jsdom), js-yaml(빌드·테스트 전용 devDependency).

**Spec:** `docs/superpowers/specs/2026-12-18-ai-assistant-help-hints-design.md`

## Global Constraints

- 제품은 한국어 전용. 화면 문구는 사전(`src/lib/i18n/dict/*`), AI 에게 주는 고정 글은 `src/lib/ai/agent/prompt.ts` 처럼 코드 상수로 둔다(기존 관례).
- 런타임 의존성 추가 금지. `js-yaml` 은 devDependency 로만(`scripts/manual-build.mjs`·테스트에서만 import).
- 매뉴얼 본문은 서버 전용(`server-only`). 브라우저로 가는 힌트에는 매뉴얼 본문을 넣지 않는다(제목·설명·낱말만).
- 독자 등급 판정은 `manualViewer`(`src/lib/authz/manualAccess.ts`) + `canSee`(`src/lib/manual/chapters.ts`) 하나만 쓴다.
- 수치: 화면 설명 `desc` ≤ 60자, 카드 ≤ 1,000자, `help find` 결과 ≤ 1,200자·후보 5개, `help read` ≤ 2,000자(넘치면 `~2`, `~3` 조각).
- 검색 가중치 시작값: 화면 이름·id 5, keywords 4, terms 3, desc·장 summary 2, 절 제목 1.5, 절 본문 0.5. 시험 질문(`tests`)은 점수에 넣지 않는다.
- 시스템 지시문(`AGENT_SYSTEM_PROMPT`)은 사용자·질문과 무관한 고정 글로 유지한다(프리픽스 캐시).
- 마이그레이션 없음. UI 위험 파일(`src/components/app/*`, 레이아웃 파일, `globals.css`)은 건드리지 않는다.
- 커밋 메시지 한국어, `git add -A` 금지(파일 명시). 매뉴얼을 바꾸면 `npm run manual:build` 로 생성물을 같이 커밋.
- AI 실측 시험(Task 7)은 만들기만 하고 돌리지 않는다(사용자 위임, 2026-12-18).

## Review Focus

1. 일반 멤버가 관리자 장에만 있는 내용을 묻는다 → `help find` 에 본문 절은 안 나오고 설정 주제는 "위치만" 나온다(Task 3 시험 `멤버에게 관리자 장 본문이 나오지 않는다`).
2. 워크스페이스가 메뉴 이름을 바꿨다(예: 작업 계획 → "공정표") → 화면 목록·카드에 바뀐 이름이 나온다(Task 5 시험 `라벨 덮어쓰기를 카드 제목에 쓴다`).
3. 매뉴얼 본문에 `[화면 설명]` 같은 표지가 들어 있다 → `help read` 결과에서 치환된다(Task 3 시험 `표지 글자를 치환한다`).
4. 조사가 붙은 자연어 질문("간트에서 일정을 바꾸려면 어떻게 해?") → 맞는 절이 상위 3개 안에 든다(Task 2 시험 `조사·불용어가 섞인 질문`).
5. AI 가 읽지 않은 절을 근거로 링크한다 → 링크가 글자로 바뀐다(Task 6 시험 `읽지 않은 도움말 링크는 글자로 바꾼다`).

---

### Task 1: 화면 힌트 원천(장 머리말 `screens`)과 생성물·검사

**Files:**
- Modify: `package.json`(devDependencies 에 `js-yaml`, `@types/js-yaml`)
- Modify: `scripts/manual-build.mjs` — `hints.generated.json` 도 쓴다
- Create: `src/content/manual/hints.generated.json`(생성물, 커밋)
- Create: `src/lib/manual/hints.ts`
- Modify: `src/content/manual/04-wbs.md`(머리말에 `p.wbs` 보강 1개 — 형식 예시이자 시험 재료. 나머지 화면은 Task 4)
- Test: `tests/manual/hints.test.ts`

**Interfaces:**
- Produces (`src/lib/manual/hints.ts`, 순수 — `server-only` 아님, 본문 없음):
  ```ts
  export interface ScreenHintSource {          // 생성 JSON 한 항목 = 머리말 screens 한 항목 + chapter
    id: NavItemId; chapter: string            // 장 slug(예: 'wbs')
    desc: string; keywords: string[]
    notFor: { task: string; screen: NavItemId }[]; next: NavItemId[]
    tasks: string[]                           // 그 장의 절 제목
    terms: Record<string, string>
    tests: { q: string; section: string }[]
  }
  export const SCREEN_HINT_SOURCES: readonly ScreenHintSource[]   // hints.generated.json import
  export function validateHints(chapters: readonly ManualChapter[], sources: readonly ScreenHintSource[]): { errors: string[]; warnings: string[] }
  ```
- `scripts/manual-build.mjs` 에 `export function renderHints(root = process.cwd()): string`(JSON 문자열, 장 순서·화면 순서 유지, 끝 줄바꿈) 추가. 실행하면 두 생성물을 모두 쓴다.

- [ ] **Step 1: 실패하는 시험을 쓴다** — `tests/manual/hints.test.ts`
  - `생성물이 원본과 같다`: `renderHints()` === `hints.generated.json` 파일 내용(기존 `content.test.ts` 의 생성물 대조와 같은 꼴).
  - `p.wbs 보강을 읽는다`: `SCREEN_HINT_SOURCES.find(s => s.id === 'p.wbs')` 의 `chapter === 'wbs'`, `keywords` 에 `'간트'` 포함.
  - `validateHints` 오류 — 각각 별도 `it`: id 가 `NAV_ITEM_IDS` 에 없음 / 같은 id 를 두 장에서 정의 / `tasks` 가 그 장 절 제목에 없음 / `tests[].section` 이 그 장에 없음 / `notFor[].screen`·`next[]` 가 `NAV_ITEM_IDS` 에 없음 / `desc` 61자. 기대값: `errors` 에 해당 id 와 이유가 든 문자열 1개.
  - `validateHints` 경고: keywords 빈 배열 → `warnings` 1개, tests 1개 → `warnings` 1개.
  - `실제 매뉴얼 보강에 오류가 없다`: `validateHints(manualChapters(), SCREEN_HINT_SOURCES).errors` 가 `[]`.
- [ ] **Step 2: 돌려서 실패를 본다** — `npx vitest run tests/manual/hints.test.ts` → 모듈 없음으로 FAIL.
- [ ] **Step 3: 구현** — `npm i -D js-yaml @types/js-yaml`. `renderHints` 는 각 장의 머리말(`---`…`---`)을 `js-yaml` 로 읽어 `screens` 가 있으면 `{ chapter: slug, ...screen }` 으로 펼치고 빠진 선택 칸은 빈 값(`[]`·`{}`)으로 채운다. `04-wbs.md` 머리말에 설계 §5.1 예시 꼴의 `p.wbs` 보강을 넣는다(`tasks`·`tests.section` 은 실제 04장 절 제목으로). `parseChapter` 는 그대로 둔다(들여쓴 줄은 기존 정규식에 안 걸린다 — 시험으로 확인).
- [ ] **Step 4: 생성 후 시험 통과** — `npm run manual:build && npx vitest run tests/manual` → PASS(기존 manual 시험 포함).
- [ ] **Step 5: 커밋** — `git add package.json package-lock.json scripts/manual-build.mjs src/content/manual/04-wbs.md src/content/manual/chapters.generated.json src/content/manual/hints.generated.json src/lib/manual/hints.ts tests/manual/hints.test.ts`

### Task 2: 가중치 검색(`findHelp`)

**Files:**
- Create: `src/lib/manual/helpSearch.ts`(순수)
- Test: `tests/manual/help-search.test.ts`

**Interfaces:**
- Consumes: `ManualChapter`(parse.ts), `ScreenHintSource`(Task 1).
- Produces:
  ```ts
  export interface HelpDoc {                 // 검색 단위
    kind: 'screen' | 'section' | 'setting'
    key: string                              // screen: NavItemId, section: `${slug}#${sectionId}`, setting: HelpTopicId
    title: string                            // 화면 이름 / 절 제목 / 설정 주제 제목
    fields: Partial<Record<'name' | 'keywords' | 'terms' | 'desc' | 'heading' | 'body', string[]>>
    screenId?: NavItemId; ref?: string       // ref = `${slug}#${sectionId}` (읽을 수 있는 절)
    chapterTitle?: string; scopeLabel?: string
  }
  export interface HelpCandidate { doc: HelpDoc; score: number; bestRef?: string; bestHeading?: string }
  export const HELP_WEIGHTS = { name: 5, keywords: 4, terms: 3, desc: 2, heading: 1.5, body: 0.5 } as const
  export function tokenizeQuery(q: string): string[]           // 정규화 + 불용어 제거
  export function termMatch(term: string, text: string): number // 0..1, 설계 §5.6 규칙 4
  export function findHelp(docs: readonly HelpDoc[], query: string, limit?: number): HelpCandidate[]   // limit 기본 5
  ```
- 문서 만들기(장·힌트·설정 → `HelpDoc[]`)는 Task 3 의 `buildHelpDocs` 가 한다. 이 Task 는 주어진 docs 로 점수만.

- [ ] **Step 1: 실패하는 시험** — `tests/manual/help-search.test.ts`
  - `tokenizeQuery('간트에서 일정을 바꾸려면 어떻게 해?')` → `['간트에서','일정을','바꾸려면']` 를 정규화한 값에서 불용어 `어떻게`·`해` 가 빠진다(불용어 목록은 dmes `HelpTerms` 를 옮긴 약 60개 — 최소 `어떻게, 어디, 어디서, 방법, 해줘, 하려면, 알려줘, 뭐야, 무엇, 화면, 하는, 해` 포함).
  - `termMatch`: 포함 → 1 / `'일정을'` vs `'일정 바꾸기'` → 0 < 값 ≤ 0.5(조각 겹침) / 한 글자 `'팀'` 은 `'팀 관리'` 의 낱말 `팀` 과 정확히 같을 때만 1, `'팀장'` 안의 `팀` 은 0 / 앞 두 글자도 안 맞고 겹침 0.5 미만 → 0.
  - `조사·불용어가 섞인 질문`: docs 3개(절 `일정 바꾸기` heading, 절 `진척 입력하기`, 화면 `p.issues`)에서 `'간트에서 일정을 바꾸려면 어떻게 해?'` 의 1위가 `일정 바꾸기` 절.
  - `IDF 감쇠`: 모든 문서에 든 낱말만 맞는 문서는 그 낱말이 한 문서에만 든 경우보다 점수가 낮다.
  - `문턱·개수`: 아무것도 안 맞으면 `[]`, 맞는 문서 8개면 5개만, 점수 내림차순.
  - `bestRef`: 화면 문서가 맞을 때, 그 화면 장의 절 중 가장 잘 맞은 절 ref 를 붙인다(화면 doc 의 `fields.heading` 과 같은 순서의 `refs` 를 doc 에 두는 방식은 구현자 판단 — 시험은 `bestRef` 값만 본다).
- [ ] **Step 2: 실패 확인** — `npx vitest run tests/manual/help-search.test.ts` → FAIL.
- [ ] **Step 3: 구현** — 정규화 NFC → 소문자 → `[^\p{L}\p{N}_]` 제거. 점수 = Σ낱말 (Σ칸 max(termMatch)·가중치) × `1/(1+ln(그 낱말이 맞은 문서 수))`. 원점수 0.3 미만 버림. 한 글자 + 조사(을·를·은·는·이·가·에·의·도·로)인 두 글자 낱말은 0.5.
- [ ] **Step 4: 통과** — 같은 명령 → PASS.
- [ ] **Step 5: 커밋** — `git add src/lib/manual/helpSearch.ts tests/manual/help-search.test.ts`

### Task 3: 서버 — 문서 만들기·`help find`/`help read`·context 의 `hints`

**Files:**
- Create: `src/lib/manual/helpServer.ts`(`import 'server-only'`)
- Modify: `src/app/api/chat/context/route.ts`
- Test: `tests/manual/help-server.test.ts`, `tests/api/chat-context-help.test.ts`(기존 route 시험 꼴을 따른다 — 있으면 그 파일에 더한다)

**Interfaces:**
- Consumes: `findHelp`/`HelpDoc`(Task 2), `SCREEN_HINT_SOURCES`(Task 1), `manualChapters`·`canSee`, `HELP_TOPICS`(settings/helpTopics.ts), 서버 번역 `serverKoTranslate`, `NAV_DEFAULT_LABEL_KEY`, `MODULES`(nav→모듈).
- Produces:
  ```ts
  export interface ScreenHint {              // 브라우저로 가는 힌트(본문 없음)
    id: NavItemId; chapter: string; desc: string; keywords: string[]
    notFor: { task: string; screen: NavItemId }[]; next: NavItemId[]
    tasks: { title: string; ref: string }[]  // ref = `${slug}#${sectionId}`
    sections: { title: string; ref: string }[] // 그 장의 ## 제목만
    terms: Record<string, string>
    projectOnly?: true                       // 프로젝트 밖에서 내려줄 때 p.* 에 붙음
  }
  export function screenHintsFor(audience: ManualAudience, opts: { projectId: string | null; wsModules: ReadonlySet<string> }): ScreenHint[]
  export function buildHelpDocs(audience: ManualAudience): HelpDoc[]   // 등급별로 캐시
  export function helpFindText(audience: ManualAudience, query: string): string   // ≤ 1,200자
  export function helpReadText(audience: ManualAudience, target: string): string  // target = 'slug#sectionId' | 'slug#절 제목' | 끝에 '~N'
  ```
- context route: `?help=<q>` 만 있으면 **기존 그대로**(`searchManual` hits — 옛 경로가 쓴다). `?help=<q>&helpKind=find|read` 이면 `{ text }` 를 돌려준다. help 가 없는 일반 응답에 `hints: ScreenHint[]` 를 더한다(등급 = `manualViewer(...)`, `wsModules` 는 이미 구하는 값).

- [ ] **Step 1: 실패하는 시험** — `tests/manual/help-server.test.ts`(`vi.mock('server-only', () => ({}))`)
  - `멤버에게 관리자 장 본문이 나오지 않는다`: `helpFindText('member', '주 시작 요일')` 에 `project-admin#` ref 가 없고 `설정⇥` 줄이 있으며 그 줄에 `help read` 가 없다. 같은 질문을 `'projectAdmin'` 으로 하면 `help read project-admin#` 이 든 줄이 있다.
  - `helpFindText` 형식: 화면 후보 줄은 `화면id⇥이름⇥설명⇥절 「제목」 = help read <ref>` 꼴, 결과 길이 ≤ 1,200, 후보 ≤ 5. 0건이면 `볼 수 있는 매뉴얼에서 찾지 못했습니다. 다른 말로 한 번 더 찾아 보세요.`
  - `helpReadText`: 첫 줄이 `[도움말: <장 제목> > <절 제목>] (/help/<slug>#<id>)`, 길이 ≤ 2,000. 2,000자 넘는 절은 끝에 `(잘림) 다음: help read <slug>#<id>~2`, `~2` 로 다음 조각. 절 제목 글자로 줘도 같은 결과(`headingSlug`). 볼 수 없는 장·없는 절은 같은 답 `볼 수 있는 매뉴얼에 그 절이 없습니다.`
  - `표지 글자를 치환한다`: 본문에 `[화면 설명]`·`[화면 목록]`·`[지금 화면 안내]` 가 있으면 결과에는 `(화면 설명)` 꼴로 바뀌어 나온다(가짜 장으로 시험 — `buildHelpDocs` 등이 장 목록을 인자로도 받게 하거나 내부 함수를 export 해 시험).
  - `screenHintsFor`(힌트 원천을 인자로 주입할 수 있게 해 가짜 원천으로 시험 — 실제 27개 보강은 Task 4 에서 생긴다): `'member'` 에는 `p.settings` 처럼 관리자 장에서 정의된 화면이 없다. `projectId: null` 이고 `wsModules` 에 `'wiki'` 가 없으면 `p.wiki` 가 없고, 있는 `p.*` 에는 `projectOnly: true`. `projectId` 가 있으면 `projectOnly` 없음.
  - route 시험: `?help=간트&helpKind=find` → 200 `{ text }`; `?help=간트`(helpKind 없음) → 기존 `{ hits }`; 일반 응답에 `hints` 배열.
- [ ] **Step 2: 실패 확인** — `npx vitest run tests/manual/help-server.test.ts tests/api/chat-context-help.test.ts` → FAIL.
- [ ] **Step 3: 구현** — `buildHelpDocs`: 볼 수 있는 장의 절마다 section doc(heading=절 제목, body=절 평문, desc=장 summary), 볼 수 있는 장에서 정의된 화면마다 screen doc(name=기본 라벨(`serverKoTranslate(NAV_DEFAULT_LABEL_KEY[id])`)+id, keywords, terms(키+뜻), desc, heading=그 장 절 제목들), 설정 주제마다 setting doc(name=주제 제목, desc=주제 본문 사전 글; 장을 볼 수 없으면 ref 없이 `scopeLabel` = `프로젝트 설정(관리자가 바꿉니다)` / `워크스페이스 설정(관리자가 바꿉니다)`). 등급 4개별로 모듈 안에 캐시. nav id → 모듈 id 는 `MODULES` 의 `nav.project.id`/`nav.workspace.id` 로 만든다(셸 항목은 모듈 없음 = 항상).
- [ ] **Step 4: 통과** — 같은 명령 + `npx vitest run tests/gates tests/manual` → PASS(열거 게이트가 route 의 새 분기를 받아들이는지 확인. 실패하면 `tests/gates/manifest.ts` 의 해당 항목 설명을 보강).
- [ ] **Step 5: 커밋** — 위 파일들 명시해 add.

### Task 4: 27개 화면 보강 글 쓰기 + 12장 문구 바로잡기

**Files:**
- Modify: `src/content/manual/01~40` 중 화면을 설명하는 장의 머리말(`screens`), `src/content/manual/12-ai-assistant.md`(이슈를 읽을 수 있음으로 고침 + "AI 도우미는 화면 안내와 매뉴얼을 참고해 답한다" 한두 줄)
- Regenerate: `chapters.generated.json`, `hints.generated.json`

**Interfaces:** Task 1 의 형식 그대로. 화면 → 장 배치(한 화면은 한 장):

| 장 | 화면 |
|---|---|
| 01-getting-started | ws.help |
| 02-home-my-work | ws.home, ws.my_work |
| 03-projects-dashboard | ws.projects, p.dashboard, ws.portfolio |
| 04-wbs | p.wbs |
| 05-issues | p.issues |
| 06-weekly | p.weekly |
| 07-meetings-minutes | p.meetings, ws.meetings, ws.minutes |
| 08-wiki | p.wiki |
| 09-announcements | p.announcements |
| 10-members-attendance | p.members, p.attendance |
| 11-agents | p.agents, ws.agents |
| 20-project-admin | p.settings |
| 30-workspace-admin | ws.members, ws.teams, ws.settings, ws.usage |
| 40-platform-admin | ws.workspaces, ws.platform_admins, ws.llm, ws.ui_states |

(구현자가 장 내용을 보고 더 맞는 장이 있으면 옮겨도 된다 — 단 한 화면은 한 장.)

- [ ] **Step 1: 각 화면 보강을 쓴다** — 매뉴얼 본문과 화면 코드(`src/app/(app)/**/page.tsx`)를 읽고 `desc`(≤60자), `keywords`(현장 말·동의어 4~8개), 헷갈리는 이웃 화면이 있으면 `notFor`, `next`, 그 장에 순서 있는 절이 있으면 `tasks`, `terms`, `tests` 2개 이상(질문은 매뉴얼 문장을 그대로 베끼지 말고 사용자가 칠 말로). 매뉴얼 본문은 바꾸지 않는다(12장 제외).
- [ ] **Step 2: 생성·검사** — `npm run manual:build && npx vitest run tests/manual` → PASS, `validateHints` 경고는 0 이 목표(남으면 목록을 커밋 메시지에).
- [ ] **Step 3: 커밋** — 바꾼 `.md` 들과 두 생성물을 명시해 add.

### Task 5: 브라우저 — 화면 목록·카드 그리기, `menu_cli` 명령

**Files:**
- Create: `src/lib/ai/hints/render.ts`(순수)
- Modify: `src/lib/ai/agent/menu-cli.ts`, `src/lib/ai/agent/types.ts`(ToolOutcome 에 `helpRefs?: string[]`)
- Test: `tests/ai/hints-render.test.ts`, `tests/ai/agent-engine.test.ts`(menu_cli 부분 보강)

**Interfaces:**
- Consumes: `ScreenHint`(Task 3, 타입만 — `import type`), `MenuEntry`/`flattenMenuEntries`(menu-cli.ts).
- Produces (`render.ts`):
  ```ts
  export type LabelOf = (id: NavItemId) => string   // 셸 그룹의 실제 라벨, 없으면 기본 라벨
  export const HINT_INDEX_MARK = '[화면 목록]'
  export const HINT_CARD_MARK = '[지금 화면 안내]'
  export function renderScreenIndex(hints: readonly ScreenHint[], visible: ReadonlySet<string>, labelOf: LabelOf): string
  export function renderScreenCard(hint: ScreenHint, labelOf: LabelOf): string       // ≤ 1,000자
  export function composeScreenPayload(parts: { index?: string | null; card?: string | null; screenJson: string }): string
  ```
  - `renderScreenIndex`: 한 줄 `${id} ${이름} — ${desc} (찾는 말: k1, k2, …)`. `visible`(현재 셸 그룹의 id) 에 있는 화면 + `projectOnly` 화면(뒤에 `프로젝트 화면 — 프로젝트를 연 뒤, 프로젝트에 따라 꺼져 있을 수 있음:` 묶음 머리 아래). 첫 줄 `HINT_INDEX_MARK`.
  - `renderScreenCard`: 설계 §5.2 줄 순서(`# 이름 (id)` / `하는 일:` / `아닌 때:` / `작업 순서:` 각 `제목 → help read <ref>` / `절:` / `다음 화면:` / `낱말:`). 1,000자 넘으면 절 → 낱말 → 다음 화면 → 아닌 때 → 작업 순서 순으로 줄을 뺀다. 첫 줄 앞에 `HINT_CARD_MARK`.
  - `composeScreenPayload`: `[index, card, screenJson]` 중 있는 것을 `\n\n` 으로 이어 붙임(힌트를 앞에 — 24,000자 자르기가 JSON 끝을 자르도록).
- `MenuCliDeps` 에 더한다: `hints: readonly ScreenHint[]`, `labelOf: LabelOf`, `helpText: (kind: 'find' | 'read', arg: string) => Promise<string>`. 기존 `searchHelp` 는 지운다(옛 경로는 menu-cli 를 쓰지 않는다 — 확인).
- 명령: `help find <말>` → `helpText('find')`; `help read <ref>` → `helpText('read')`, 결과 첫 줄이 `[도움말:` 이면 `helpRefs: [ref]`(끝의 `~N` 뗀 값); `help card <화면id 또는 이름>` → 힌트에서 찾아 `renderScreenCard`, 없으면 `그 화면의 안내가 없습니다. help find 로 찾아 보세요.`. `menu find`/`menu open` 의 후보 찾기는 이름·id 다음에 `hints[].keywords` 정확 일치(정규화)도 본다. 모르는 명령 안내 글을 `menu list, menu find <말>, menu open <id>, help find <말>, help card <화면>, help read <장#절>` 로.

- [ ] **Step 1: 실패하는 시험**
  - `tests/ai/hints-render.test.ts`: `라벨 덮어쓰기를 카드 제목에 쓴다`(labelOf 가 `'공정표'` 를 주면 카드 첫 줄 `# 공정표 (p.wbs)`, `아닌 때` 의 이웃 화면 이름도 labelOf 결과); 길이 ≤ 1,000 이고 넘칠 때 `절:` 줄이 먼저 빠지고 `작업 순서:` 는 남는다; `renderScreenIndex` 가 visible 밖의 비-`projectOnly` 화면을 넣지 않는다; `composeScreenPayload` 순서.
  - `tests/ai/agent-engine.test.ts`: `help read wbs#진척-입력하기` 가 `helpText('read', 'wbs#진척-입력하기')` 를 부르고 `helpRefs` 를 돌려준다; `help card p.wbs` 는 서버를 부르지 않는다; `menu open 간트` 가 keywords 로 `p.wbs` 를 연다.
- [ ] **Step 2: 실패 확인** — `npx vitest run tests/ai/hints-render.test.ts tests/ai/agent-engine.test.ts` → FAIL.
- [ ] **Step 3: 구현.**
- [ ] **Step 4: 통과** — 같은 명령 → PASS.
- [ ] **Step 5: 커밋.**

### Task 6: 연결 — 채팅 화면·루프·지시문·지름길·근거 링크

**Files:**
- Modify: `src/components/chat/AssistantChat.tsx`(context 의 `hints` 보관, `describe` 와 `navigateAndWait` 가 `composeScreenPayload` 사용, `runMenuCli` deps), `src/lib/ai/agent/loop.ts`(`helpRefs` 모아 답에 적용), `src/lib/ai/agent/prompt.ts`(규칙), `src/lib/ai/chat/screen.ts`(keywords 지름길)
- Create: `src/lib/ai/hints/citations.ts`
- Test: `tests/ai/help-citations.test.ts`, `tests/chat/screen-request.test.ts`, `tests/ui/assistant-agent-ui.test.tsx`, `tests/ai/agent-engine.test.ts`

**Interfaces:**
- Consumes: Task 3 의 context `hints`·`helpKind`, Task 5 의 render 함수·deps.
- Produces:
  ```ts
  export function guardHelpCitations(text: string, readRefs: ReadonlySet<string>): string   // citations.ts
  ```
  - 마크다운 링크 `[글](/help/<slug>#<id>)` 중 `<slug>#<id>` 가 readRefs 에 없으면 `글` 만 남긴다. `/help/<slug>`(절 없음)·다른 링크는 그대로.
- `runAgentTurn` 은 턴 안의 `helpRefs` 를 모아 최종 답(`answer`)에 `guardHelpCitations` 를 적용한다.
- `screenRequest(text, pathname, groups, t, keywords?: ReadonlyMap<NavItemId, readonly string[]>)` — move 의 term 이 어떤 화면의 keyword 와 (정규화 후) 같으면 그 화면을 후보에 넣는다.
- 질문 메시지: `describe()` = `composeScreenPayload({ index: renderScreenIndex(...), card: 현재 화면(activeNavItem) 힌트가 있으면 renderScreenCard, screenJson })`. 화면 이동 결과(`navigateAndWait`): `index` 없이 새 화면의 `card` + JSON.
- 지시문(`AGENT_SYSTEM_PROMPT`)에서 `[화면 설명]` 절을 "표지 뒤에 [화면 목록](질문에만)·[지금 화면 안내]·화면 JSON 순으로 온다"로, `[menu_cli]` 의 help 줄을 세 명령으로 바꾸고, 설계 §5.5 의 규칙 네 줄을 `[규칙]` 에 더한다. 고정 글 유지.

- [ ] **Step 1: 실패하는 시험**
  - `tests/ai/help-citations.test.ts`: `읽지 않은 도움말 링크는 글자로 바꾼다`(readRefs `{wbs#진척-입력하기}` 일 때 `[진척](/help/wbs#진척-입력하기)` 는 그대로, `[일정](/help/wbs#일정-바꾸기)` → `일정`, `[매뉴얼](/help/wbs)` 그대로).
  - `tests/chat/screen-request.test.ts`: `간트 열어줘` 가 keywords 맵(`p.wbs → ['간트']`)으로 작업 계획 링크 1개.
  - `tests/ai/agent-engine.test.ts`: 질문 메시지의 `[화면 설명]` 뒤에 `[화면 목록]` 이 있고 표지 앞(질문)은 그대로; `menu open` 결과에는 `[지금 화면 안내]` 가 있고 `[화면 목록]` 은 없다; 마지막 답에 읽지 않은 `/help/…#…` 링크가 있으면 글자로 바뀐다.
  - `tests/ui/assistant-agent-ui.test.tsx`: context 응답에 `hints` 를 넣은 렌더에서 첫 step 요청 본문의 사용자 메시지에 `[화면 목록]` 이 든다.
  - 지시문 고정: `AGENT_SYSTEM_PROMPT` 에 `help read`·`help card` 가 있고, 날짜·사용자 이름 같은 바뀌는 값이 없다(기존 시험이 있으면 그 꼴을 따른다).
- [ ] **Step 2: 실패 확인** — `npx vitest run tests/ai tests/chat tests/ui/assistant-agent-ui.test.tsx` → 새 시험 FAIL.
- [ ] **Step 3: 구현.**
- [ ] **Step 4: 통과 + 전체** — `npm run test`, `npm run lint`, `NODE_OPTIONS=--max-old-space-size=8192 npx tsc --noEmit -p .` → 모두 통과.
- [ ] **Step 5: 커밋.**

### Task 7: 측정 — 검색 시험(상시)과 AI 실측 시험(만들기만)

**Files:**
- Create: `tests/ai/help-eval/questions.json`, `tests/ai/help-eval/retrieval.test.ts`, `tests/ai/help-eval/llm.eval.test.ts`, `tests/ai/help-eval/README.md`

**Interfaces:**
- `questions.json`: `{ id, kind: 'find'|'howto'|'none', q, audience: ManualAudience, expect: { screen?: NavItemId; refs?: string[] } }[]` — find 25 · howto 15 · none 10.
- **문항은 별도 서브에이전트가 만든다**: 그 에이전트에게는 메뉴 이름(`NAV_DEFAULT_LABEL_KEY` 의 사전 글)과 화면 코드(`src/app/(app)/**/page.tsx`·`src/components/**`)만 읽게 하고 `src/content/manual/` 과 `hints.generated.json` 은 읽지 말라고 지시한다. 그 뒤 구현자가 `expect.refs` 만 매뉴얼을 보고 채운다(답이 있는 절). 머리말 `tests` 와 같은 질문이면 바꾼다.

- [ ] **Step 1: 문항 만들기**(위 방식) → `questions.json`.
- [ ] **Step 2: `retrieval.test.ts`** — 같은 문항으로 옛 검색(`searchManual`, 상위 3)과 새 검색(`findHelp(buildHelpDocs(audience), q)`) 을 돌려 지표를 계산하고 `console.table` 로 남긴다. 단언: 새 검색 find 화면 top-3 ≥ 22/25, howto 절 top-3 ≥ 12/15, none 문항에서 1위 점수가 문턱 미만인 비율 ≥ 옛 검색 비율, 새 검색이 옛 검색보다 각 지표에서 낮지 않다. 실패하면 가중치·문턱(Task 2 상수)과 keywords(Task 4)를 고쳐 맞춘다 — 문항을 고쳐 맞추지 않는다.
- [ ] **Step 3: `llm.eval.test.ts`** — `describe.skipIf(!process.env.HELP_EVAL_LLM)`. `executeAgentStep` 를 직접 불러 루프를 돌리되 `menu_cli` 는 실제 `runMenuCli`(가짜 셸 그룹 + 실제 힌트 + 서버 `helpFindText`/`helpReadText`), `run_code` 는 `"이 시험에서는 실행하지 않습니다"` 로 답한다. 문항마다 고른 화면(마지막 `menu open` 또는 답 속 화면 id)·`helpRefs`·호출 수·걸린 ms 를 모아 `tests/ai/help-eval/out/<시각>.json` 에 쓴다(`out/` 은 `.gitignore`). `HELP_EVAL_PROMPT=old` 이면 바꾸기 전 지시문(이 Task 에서 `prompt.ts` 의 git 이전 본을 `tests/ai/help-eval/old-prompt.ts` 로 복사해 둔다)과 힌트 없는 화면 설명으로 돈다. README 에 실행법·호출 수 추정(문항 60 × 평균 2~3)을 적는다.
- [ ] **Step 4: 확인** — `npx vitest run tests/ai/help-eval` → retrieval PASS, llm.eval SKIP.
- [ ] **Step 5: 커밋.**

### Task 8: 마무리 — 매뉴얼·설계 상태·전체 검증

- [ ] 설계 문서 머리의 상태 줄을 "구현 완료(커밋 범위)"로, 실제와 달라진 점(예: `[화면 설명]` 표지 뒤에 붙이는 방식으로 서버 수정 없음, 카드는 브라우저가 그림)을 §5.3 에 반영.
- [ ] `npm run test`·`npm run lint`·`npm run build` 통과 확인, 검색 시험의 옛/새 지표를 커밋 메시지와 보고에 적는다.
- [ ] 로컬 `npm run dev` 로 AI 도우미 패널을 열어 첫 요청 본문(브라우저 네트워크)에 `[화면 목록]`·`[지금 화면 안내]` 가 붙는지 확인(키가 없으면 AI 답은 오지 않아도 요청 본문은 확인 가능). 못 했으면 못 했다고 보고.
- [ ] 커밋. push 는 사용자 확인 뒤.
