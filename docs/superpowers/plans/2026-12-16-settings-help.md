# 설정 도움말 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans (이 계획은 한 세션이 직접 구현하고 끝에 새 검토자가 브랜치 전체를 본다). 단계는 체크박스로 추적한다.

**Goal:** 프로젝트·워크스페이스 설정 화면에서 설정마다 쉬운 설명과 그림을 옆 칸(넓은 화면) 또는 물음표 아래(좁은 화면)에 보인다.

**Architecture:** 주제 목록(순수) → 주제 범위·물음표·상자(클라이언트 부품) → `SettingsShell` 이 「지금 보는 주제」를 정하고 상자 내용을 셋째 칸에 포털로 비춘다. 칸과 물음표의 전환은 CSS 모듈의 컨테이너 쿼리다.

**Tech Stack:** Next.js 15 App Router, React 19, Tailwind v4, CSS Modules, Vitest(jsdom).

**Spec:** `docs/superpowers/specs/2026-12-16-settings-help-design.md`

## Global Constraints

- 설명 글과 매뉴얼 절은 스펙 §4 표의 글자 그대로. 130자 이하. 금지어(모듈·상속·매핑·전이·스냅샷·슬롯 + 매뉴얼 금지어).
- 껍데기 열: `13rem 800px minmax(0,17rem)`, 간격 24, 경계 `@container (min-width: 81rem)`. 그 아래는 지금 열 그대로.
- `globals.css`·레이아웃·`src/components/app/*` 는 고치지 않는다. 컨테이너 쿼리 display 와 Tailwind 반응형 display 를 한 요소에 섞지 않는다.
- 화면 파일(`src/components`·`src/app`)에 한국어 리터럴 금지 — 사전 `src/lib/i18n/dict/settingsHelp.ts`.
- 설정의 동작·저장·기본값·보이는 설명 줄은 바꾸지 않는다(예외: 스펙 §6-3 의 틀린 설명 정정).
- 편집기는 껍데기 없이 렌더돼도(기존 테스트) 그대로 동작한다.
- stage 는 파일명을 적어서. 커밋 메시지는 한국어. push·머지는 사용자 확인 뒤.

## Review Focus

1. 스크롤만 했는데 멈춘 마우스 아래 설정으로 칸이 바뀐다 → 좌표가 그대로면 무시한다(과제 2 시험).
2. 검색으로 지금 주제의 카드가 숨었다 → 칸이 보이는 첫 주제로 옮겨 간다(과제 2).
3. 값이 비었거나 틀린 채 그림을 본다(빈 시간대, 근무 요일 0개, 숫자 아닌 일수) → 깨지지 않고 고칠 점을 말한다(과제 3·5·6).
4. 저장 뒤 `router.refresh()` 로 편집기가 다시 붙는다 → 칸이 비지 않는다(과제 2).
5. 공용 팀을 쓰는 프로젝트에서 팀 그림이 보기 팀을 보인다 → 공용 팀을 그린다(과제 3).

---

### Task 1: 주제 목록과 사전

**Files:** Create `src/lib/settings/helpTopics.ts`, `src/lib/i18n/dict/settingsHelp.ts`; Modify `src/lib/i18n/dict/ko.ts`(또는 settings 사전 묶음); Test `tests/settings/help-topics.test.ts`

**Produces:**
- `type HelpTopicId` = `'project.<이름>' | 'workspace.<이름>'` (52개)
- `interface HelpTopic { titleKey: DictKey; bodyKey: DictKey; keys: readonly SettingKey[]; manual: { chapter: 'project-admin' | 'workspace-admin'; section: string } }`
- `HELP_TOPICS: Readonly<Record<HelpTopicId, HelpTopic>>`, `helpHref(id): string`(`/help/<장>#<encodeURIComponent(headingSlug(절))>`), `helpBodyId(id): string`

- [ ] 시험을 먼저 쓴다: 프로젝트·워크스페이스 설정 정의의 모든 키가 **그 범위의** 주제 하나 이상에 있다 · 글 길이 1~130 · 금지어 없음 · 장의 `sections` 에 `helpHref` 의 절 id 가 있다(`manualChapters()`) · 주제 수 52.
- [ ] 실패 확인 → 목록과 사전 작성(스펙 §4 표) → `npx vitest run tests/settings/help-topics.test.ts` 통과. 매뉴얼의 새 절 둘은 과제 7 이 만든다 — 그때까지 `보기 좋은 이웃 절`(설정 찾기 / 추가 필드 만들기)을 가리킨다.
- [ ] 커밋.

### Task 2: 부품과 껍데기

**Files:** Create `src/components/settings/help/{HelpTopic.tsx,useActiveHelpTopic.ts,help.module.css}`; Modify `src/components/settings/SettingsShell.tsx`, `src/components/ui/SectionCard.tsx`; Test `tests/components/settings-help.test.tsx`, `tests/css/settings-help-layout.test.ts`

**Produces:**
- `<HelpScope topic={id}>` — DOM 없는 문맥. `<HelpField topic={id} className? ...div 속성>` — `data-help-topic` 을 단 `div` + 문맥.
- `<HelpButton />` — 물음표. 문맥이 없으면 `null`. `<HelpBox>{그림?}</HelpBox>` — 늘 있는 숨은 설명(`id=helpBodyId`) + 펼침 상자 + 활성일 때 칸으로 포털.
- `SectionCard` 속성 `help?: HelpTopicId` — `section` 에 `data-help-topic`, 이름 옆 `HelpButton`, `h3` 에 `aria-describedby`. 상자는 화면이나 편집기가 `<HelpBox>` 로 직접 놓는다.
- `useActiveHelpTopic(content: RefObject<HTMLElement>, rescan: unknown)` → `{ active: string | null; showFirstIn(el: Element): void }`

- [ ] 시험: 물음표 누르면 `aria-expanded` 와 상자가 열리고 다시 누르면 닫힌다 · 접힌 채로 설정 검색에 걸린다 · 첫 주제가 칸에 나온다 · 초점이 가면 바로, 마우스는 120ms 뒤(가짜 타이머) 바뀐다 · 좌표가 같은 `pointermove` 는 무시 · 검색으로 숨으면 보이는 첫 주제 · 활성 편집기가 새 key 로 다시 붙어도 칸에 글이 있다 · 문맥 없이 `HelpButton`·`HelpBox` 를 그려도 오류가 없다 · `help` 없는 `SectionCard` 의 HTML 이 전과 같다.
- [ ] CSS 시험: 모듈 글자에 `@container` 와 `min-width: 81rem`, `13rem 800px minmax(0, 17rem)` 이 있다.
- [ ] 구현 → 두 시험과 `tests/components/settings-shell.test.tsx` 통과 → 커밋.

### Task 3: 달력과 팀 (첫 눈확인)

**Files:** Create `src/components/settings/help/CalendarPictures.tsx`, `src/components/settings/help/TeamPicture.tsx`; Modify `CalendarSettingsPanel.tsx`, `ProjectTeamsManager.tsx`, 프로젝트 설정 `page.tsx`; Test `tests/components/settings-help-pictures.test.tsx`

**Produces:** `WeekStartPicture({ day })`, `WorkingDaysPicture({ days })`, `TimezonePicture({ timezone })`, `TeamPicture({ teams })`, 공용 틀 `PictureFrame({ caption, children })`

- [ ] 시험: 월요일 → 「한 주는 월요일에 시작해 일요일에 끝납니다.」 · 월~금 → 「화요일」, 0개 → 「근무 요일을 하나 이상 골라야 합니다.」 · 틀린 시간대 → 안내 줄, 이 컴퓨터와 같은 시간대 → 자정에 바뀜 · 전용 팀이 없으면 공용 팀 이름이 나온다.
- [ ] 구현. 달력 세 칸은 `HelpField` 가 되고 `data-field` 는 그대로다. 묶음·입력에 `aria-describedby`.
- [ ] 로컬 서버에서 1920·1608·1440(펼침·접음)·1280·390 을 눈으로 본다 → 커밋.

### Task 4: 프로젝트 설정의 나머지 주제

**Files:** Modify 프로젝트 설정 `page.tsx` 와 카드 하나에 주제가 여럿인 편집기(`MilestoneKeywordsEditor`, `ApprovalStepsEditor`, `ScheduleManager`, `ModuleToggleEditor` 자리, `WeeklyColumnsEditor` 자리); Test `tests/ui/settings-page-help.test.tsx`

- [ ] 시험: 관리자 화면을 그리면 `project.*` 주제가 모두 한 번씩 있고, `[data-help-topic]` 마다 `[data-help-box]` 가 하나다.
- [ ] 배선 → 통과 → 커밋.

### Task 5: 프로젝트 그림

**Files:** Create `src/components/settings/help/ProjectPictures.tsx`(커지면 나눈다); Modify 해당 편집기; Test 과제 3 의 시험 파일

- [ ] 그림 열둘(스펙 §4 그림 표 가운데 업무영역~선행 작업 기준). 그림마다 시험 둘: 값이 바뀌면 설명이 바뀐다, 비거나 틀린 값에서 안내가 나온다. 이슈 코드의 글자는 `codeExample` 과 같다. 선행 기준 그림은 「에이전트」를 말한다.
- [ ] 구현 → 통과 → 커밋.

### Task 6: 워크스페이스 설정

**Files:** Modify 워크스페이스 설정 `page.tsx`, `WorkspaceFieldsEditor.tsx`; Create `src/components/settings/help/WorkspacePictures.tsx`; Test `tests/ui/settings-page-help.test.tsx`

- [ ] 시험: `workspace.*` 주제가 모두 있다(플랫폼 관리자일 때 `modules-allowed` 포함) · 도메인을 비우면 모두 불가, `*` 이면 모두 가능(`isAllowedInviteDomain`) · 발신 이름을 비우면 제품 이름.
- [ ] 구현 → 통과 → 커밋.

### Task 7: 매뉴얼과 틀린 설명 정정

**Files:** Modify `src/content/manual/20-project-admin.md`, `30-workspace-admin.md`, `src/lib/i18n/dict/platform.ts`(이름 칸 설명), `helpTopics.ts`(새 절로), 생성물 `chapters.generated.*`

- [ ] 새 절 「공개 범위 바꾸기」「주간보고 작성 항목 정하기」, 도움말 보는 법 한 단락씩, 강조색·워크스페이스 이름·선행 작업 기준 정정 → `npm run manual:build` → `npx vitest run tests/manual tests/settings/help-topics.test.ts` → 커밋.

### Task 8: 전체 확인

- [ ] `npx tsc --noEmit`, `npm run lint`, `npm run test`, `npm run build`.
- [ ] 브랜치 전체를 새 검토자(가장 좋은 모델)가 본다 — 특히 글과 그림이 실제 동작과 맞는지. 지적을 고친다.
- [ ] 로컬 서버를 띄워 사용자에게 화면을 보인다. 머지·push 는 묻는다.
