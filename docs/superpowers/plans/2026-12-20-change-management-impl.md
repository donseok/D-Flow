# 변화관리 메뉴 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 워크스페이스 공통 메뉴 「변화관리」(`/w/[slug]/changes`)를 만든다 — 워크스페이스 관리자가 제목·내용(+선택 첨부)으로 글을 바로 게시·수정하고, 모든 구성원이 목록에서 제목·본문·첨부·작성/수정 정보를 읽고 검색한다.

**Architecture:** 새 표 2개(`change_posts`·`change_post_files`)는 세션에 SELECT 만 열고(RLS `is_ws_member`), 쓰기는 service_role 전용 DEFINER RPC 2개(`create_change_post`·`update_change_post`)가 `actor_is_workspace_admin` 재판정·요청 키 멱등·expectedVersion·글+첨부 한 트랜잭션으로 한다(0055·0061 꼴). 파일은 비공개 버킷 `change-files` 에 서버가 발급한 서명 업로드 URL 로 먼저 올리고, RPC 가 `storage.objects` 에서 실제 존재·크기를 다시 본다. 고아 객체는 기존 잡 레지스트리에 core 잡 하나(`change-files-gc`, form-templates-gc 꼴)로 치운다.

**Tech Stack:** Next.js 15 App Router · TypeScript · Tailwind v4(기존 globals.css/portal.css 토큰) · Supabase(Postgres RLS·Storage, supabase-js 2.108 `createSignedUploadUrl`/`uploadToSignedUrl`) · vitest(jsdom·RLS 하네스) · lucide-react.

**Spec:** `docs/superpowers/specs/2026-12-20-change-management-design.md`(정본). 인수 목록은 `docs/superpowers/plans/2026-12-20-change-management.md`(Codex 체크리스트 — 마지막 과제에서 체크박스를 채운다). 화면 참고: `docs/superpowers/specs/2026-12-20-change-management-mockup.html`(빌드 CSS 복사 금지).

## Global Constraints

- 작업 위치는 워크트리 `/Users/jerry/D-Flow-wt/change-management`(브랜치 `feat/change-management`)뿐. `/Users/jerry/D-Flow` 는 건드리지 않는다. push·운영 DB 적용·머지 금지(사용자 별도 지시).
- 커밋: `git add -A` 금지, 파일명을 적어 stage. 메시지는 한국어(“왜”). `supabase/migrations/*` 는 src 와 다른 커밋(G1). 마이그레이션 커밋에는 `Staging-verified: local db reset <YYYY-MM-DD HH:MM>`, `src/components/app/*`(navIcons.ts)를 담은 커밋에는 `Preview-checked: local <YYYY-MM-DD HH:MM> — 변화관리 메뉴` 트레일러(로컬 눈확인 뒤). 코드 커밋 직전 `verify` 스킬을 돈다(문서·테스트만인 커밋은 제외). 끝에 `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- 입력 규칙(설계 §3 표): 제목 1–120자·한 줄(`\r`·`\n` 금지)·공백만 금지 / 내용 1–3,000자 여러 줄·공백만 금지 / 첨부 선택, 기존 포함 최대 **10개**, 파일당 최대 **52,428,800바이트**. 저장 전 NFC 정규화 + JS `trim()`.
- 목록: `created_at desc, id desc`, 한 번에 **20건**, 더 있을 때만 「더 보기」. 수정은 순서를 바꾸지 않는다. 검색은 그 워크스페이스 전체 글의 제목 또는 본문, NFC·trim·대소문자 무시(`ilike`).
- 권한: 읽기 = 보관되지 않은 워크스페이스의 구성원(플랫폼 관리자 포함) + 모듈 `changes` 유효. 등록·수정·업로드 = 워크스페이스 관리자 또는 플랫폼 관리자. 다른 역할·편집자 관리 없음. **삭제 기능 없음**(설계·체크리스트에 없다).
- 빼는 것(사용자 명시): KPI 카드·통계·결재·읽음/확인·직무별 화면·상태값·분류/추가 입력칸·과도한 안내 문구·메뉴 숫자 배지·알림·AI 색인.
- 디자인: `PageFrame width="portal"` + `PageHeader`(셸을 다시 그리지 않는다). 버튼 `btn btn-primary`(등록·수정 저장)·`btn btn-ghost`(첨부·취소·수정·더 보기, 작은 것은 `btn-sm`), 입력 `app-input`·`app-textarea`, 글자 `text-fg`·`text-fg-secondary`·`text-meta text-fg-muted tabular-nums`, 구분선 `border-b border-border`. 아이콘 Lucide `Plus`·`Search`·`Paperclip`·`Download`(크기 16, stroke 1.75). 카드·그림자·그라데이션·배지·큰 아이콘 금지. 확대 창은 기존 `src/components/ui/Modal.tsx`.
- CSS 안전망(CLAUDE.md): 상태 변형 display 유틸(`empty:hidden`·`group-hover:flex`·`data-[…]:hidden` 등) 금지 — 시안의 `empty:hidden` 은 조건부 렌더로 바꾼다. 컨테이너 쿼리 display 와 반응형 display 를 한 요소에 섞지 않는다.
- 문구는 사전에만(`src/lib/i18n/dict/*`, 한국어 단일). 시각은 워크스페이스 달력 시간대(`viewCalendar(ws.id)`)로 `formatStampIn`(`YYYY-MM-DD HH:mm`, BUG-20 표기 규칙).
- 권한·관문 규칙: 가드는 `src/lib/authz` 의 넷만(`requireWorkspaceAdmin(wid)`), 순서는 **가드 → `requireModule({ workspaceId }, 'changes')` → 입력 검증**. RPC 의 `p_actor` 는 `g.actor.userId` 만(`tests/invariants/rpc-actor-source.test.ts`). service_role 은 `adminFor({ workspaceId })` 로만 만들고, `createAdminClient` 직접 호출(크론 라우트)은 `docs/sp2-admin-client-audit.md` 표에 행을 더한다. 새 액션·라우트는 `tests/gates/manifest.ts` 에 항목.
- 에러 3원칙: 조회 실패를 빈 목록·첨부 없음으로 위장하지 않는다(표시 = 로깅), 쓰기 전 선행 조회 실패는 중단, 보안 판정은 fail-closed.
- 마이그레이션: 번호 **0065**(현재 마지막 0064), 파일 `supabase/migrations/0065_change_posts.sql` + `supabase/rollbacks/0065_change_posts_rollback.sql`. 테스트는 접미 `_change_posts.sql` 로 찾는다. `atomic` 으로 끝나는 식별자 금지(CLI 2.75 분할기). `supabase db push` 금지.
- 로컬 DB: 이 워크트리의 검증은 `npm run db:reset` → `npm run dev:bootstrap` 순. `npm run test:rls` 기본 DSN 은 54322(사용자 메인 로컬 DB)다 — 다른 스택을 쓸 때는 `RLS_DATABASE_URL` 을 지정한다(하네스의 `PROTECTED_DB_MARK` 가 보호 DB 를 거부). 끝나면 `npm run db:stop`(직접 띄운 것만).

## Review Focus

1. **「더 보기」 경계의 같은 시각 글** — `created_at` 은 µs 정밀도다. 커서를 JS `Date` 로 돌리면 ms 로 잘려 같은 ms 의 글이 빠지거나 두 번 나온다. 커서는 PostgREST 가 준 원문 문자열 그대로 + `id` 타이브레이크(과제 4 테스트 `cursorKeepsMicros`).
2. **검색어·커서를 통한 PostgREST 필터 주입** — `,` `(` `)` `%` `_` `"` `\` 가 든 검색어는 글자 그대로 찾아야 하고 필터를 바꾸면 안 된다. 검색은 `ilikeOrPattern`(domain/minutes.ts), 커서는 엄격한 정규식 통과분만 `.or()` 에 넣는다(과제 2 `parseChangeCursor` 테스트, 과제 4 `searchIsLiteral` 테스트).
3. **맥 입력 NFD 한글** — NFD 로 들어온 제목/검색어가 NFC 로 저장된 글을 찾아야 한다(과제 2 `normalizesNfd`, 과제 4 `queryIsNfc`).
4. **업로드 후 저장 실패·취소·수정에서 뺀 파일** — 미연결 객체는 아무도 읽지 못하고(저장소 읽기 정책이 `change_post_files` 행을 요구) 24시간 뒤 잡이 지운다. 수정에서 뺀 파일은 RPC 성공 뒤에만 지운다(과제 1 `unreferencedObjectUnreadable`, 과제 5 `noRemoveOnRpcFailure`, 과제 6 GC 테스트).
5. **이미지인 척하는 파일·다른 워크스페이스 id** — `image/png` 로 올린 HTML 은 미리보기 없이 내려받기만(서버 바이트 검사), 다른 워크스페이스의 글·파일 id 를 끼운 요청은 「없음」(과제 1 RLS, 과제 2 `sniffImageMime`, 과제 4 `crossWorkspaceFileNotFound`, 과제 5 `foreignPostRejected`).

---

## File Structure

| 파일 | 책임 |
|---|---|
| `supabase/migrations/0065_change_posts.sql` / `supabase/rollbacks/0065_change_posts_rollback.sql` | 표 2·정책·버킷·저장소 정책·`storage_ws` 엔터티 확장·RPC 2·사후검사 / 되돌리기 |
| `tests/rls/change-posts.test.ts`, `tests/rls/isolation-map.ts` | DB 계약(RPC·RLS·저장소·FK·롤백 왕복) |
| `src/lib/domain/changePosts.ts` | 순수 규칙: 상수·검증·정규화·커서·객체 키·이미지 판별·뷰 타입 |
| `src/lib/domain/storagePath.ts` | 엔터티 `change-files` 추가 |
| `src/lib/modules/{defaults,registry,labels}.ts`, `src/lib/nav/ids.ts`, `src/components/app/navIcons.ts`, `src/lib/domain/usageMenu.ts`, `src/lib/workspace/paths.ts`, `scripts/lib/bootstrap-modules.mjs`, `src/lib/workspace/deleteRemaining.ts` | 모듈·메뉴 등록 |
| `src/lib/data/changes.ts` | 세션(RLS) 조회: 목록·한 건·이름·첨부 메타 |
| `src/app/actions/changes.ts` | 서버 액션 6개 |
| `src/lib/changes/uploadChangeFiles.ts` | 브라우저 업로드 루프(서명 URL) |
| `src/lib/changes/fileGc.ts`, `src/app/api/cron/change-files-gc/route.ts`, `src/lib/jobs/registry.ts`, `scripts/lib/jobs-consts.mjs`, `vercel.json` | 고아 객체 정리 잡 |
| `src/app/(app)/w/[slug]/changes/page.tsx` | 서버 페이지(관문·첫 페이지·시간대) |
| `src/components/changes/{ChangesView,ChangePostForm,ChangeAttachments}.tsx` | 화면 |
| `src/lib/i18n/dict/changes.ts`(+`ko.ts`·`libUi.ts`·`platform.ts`) | 문구 |
| `src/content/manual/13-changes.md`(+생성물) | 사용자 매뉴얼·길잡이 힌트 |

---

### Task 1: DB — 표·RLS·버킷·RPC·롤백 (마이그레이션 단독 커밋)

**Files:**
- Create: `supabase/migrations/0065_change_posts.sql`, `supabase/rollbacks/0065_change_posts_rollback.sql`, `tests/rls/change-posts.test.ts`
- Modify: `tests/rls/isolation-map.ts`(A_ROW_FILTER 에 `change_posts: \`t.workspace_id = ${A}\``, `change_post_files: \`t.workspace_id = ${A}\``); 필요하면 표·권한을 열거하는 기존 RLS 테스트(`h2-table-grants`·`schema-invariants`·`storage-realtime`)의 목록

**Interfaces:**
- Produces (SQL, 다음 과제가 부른다):
  - `public.create_change_post(p_actor uuid, p_workspace_id uuid, p_post_id uuid, p_request_id uuid, p_title text, p_body text, p_files jsonb) returns jsonb` → `{ "status": "created"|"replayed", "id": uuid, "version": int }`
  - `public.update_change_post(p_actor uuid, p_workspace_id uuid, p_post_id uuid, p_expected_version integer, p_title text, p_body text, p_keep_file_ids uuid[], p_new_files jsonb) returns jsonb` → `{ "status": "updated"|"unchanged"|"replayed", "id": uuid, "version": int, "removed_keys": text[] }`
  - `p_files`/`p_new_files` 원소: `{ "id": uuid, "object_key": text, "original_name": text, "mime": text }`(byte_size 는 RPC 가 `storage.objects.metadata->>'size'` 에서 정한다)
  - 사유 코드(errcode): `CHANGE_ACTOR_FORBIDDEN`(42501) · `CHANGE_INPUT_INVALID`(22023 — null 인자·jsonb 모양) · `CHANGE_TITLE_INVALID`·`CHANGE_BODY_INVALID`(22023) · `CHANGE_FILES_TOO_MANY`(22023) · `CHANGE_FILE_PATH_INVALID`(22023) · `CHANGE_FILE_TOO_LARGE`(22023) · `CHANGE_FILE_NOT_UPLOADED`(P0002) · `CHANGE_FILE_DUPLICATE`(23505) · `CHANGE_REQUEST_REUSED`(23505) · `CHANGE_POST_NOT_FOUND`(P0002 — 다른 워크스페이스 글 포함) · `CHANGE_FILE_NOT_FOUND`(P0002 — keep id 가 그 글의 파일이 아님) · `CHANGE_POST_VERSION_CONFLICT`(P0001 — 40001 은 PostgREST 가 재시도해 응답이 멈춘다, 과제 5 실측)

**마이그레이션 내용(순서대로, 머리 주석은 0061 꼴 — 왜/무엇/사유 코드/롤백):**

```sql
create table public.change_posts (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  title text not null, body text not null,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz, updated_by uuid references auth.users(id) on delete set null,
  version integer not null default 1, request_id uuid not null,
  constraint change_posts_id_ws_key unique (id, workspace_id),
  constraint change_posts_request_key unique (workspace_id, request_id),
  constraint change_posts_title_check check (char_length(title) between 1 and 120 and title !~ '[\r\n]' and btrim(title) <> ''),
  constraint change_posts_body_check check (char_length(body) between 1 and 3000 and btrim(body, E' \t\r\n') <> ''),
  constraint change_posts_version_check check (version >= 1),
  constraint change_posts_updated_check check (updated_at is not null or updated_by is null)
);
create index change_posts_ws_created_idx on public.change_posts (workspace_id, created_at desc, id desc);
create table public.change_post_files (
  id uuid primary key, workspace_id uuid not null, post_id uuid not null,
  original_name text not null check (char_length(original_name) between 1 and 255 and original_name !~ '[[:cntrl:]]'),
  object_key text not null unique, mime text not null check (char_length(mime) between 1 and 255),
  byte_size bigint not null check (byte_size between 0 and 52428800), position integer not null check (position between 0 and 9),
  uploaded_by uuid references auth.users(id) on delete set null, created_at timestamptz not null default now(),
  constraint change_post_files_post_fk foreign key (post_id, workspace_id) references public.change_posts(id, workspace_id) on delete cascade
);
create index change_post_files_post_idx on public.change_post_files (post_id, position);
```
- `change_post_files` 는 `workspaces` 를 직접 참조하지 않는다 — `delete_empty_workspace`(0055)의 FK 훑기는 `change_posts` 한 표만 세고, 여러 열 FK(`WORKSPACE_DELETE_UNKNOWN_REFERENCE`)를 만들지 않는다.
- 권한: 두 표 `revoke all … from public, anon, authenticated; grant all … to service_role; grant select … to authenticated;` RLS 켬. 정책 `change_posts_ws_read`·`change_post_files_ws_read` = `for select to authenticated using (public.is_ws_member(workspace_id))`(0056 이 보관 판정을 넣은 함수). 쓰기 정책 없음.
- 버킷: `insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values ('change-files','change-files', false, 52428800, null) on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit;`
- `create or replace function public.storage_ws(p_name text)` — 0007 본문 그대로에서 엔터티 목록만 `('minutes','minute-files','deliverables','issue-attachments','change-files')`. (다른 마이그레이션은 이 함수를 다시 정의하지 않았다 — 0007 이 유일한 원문.)
- 저장소 정책 2개(삭제 정책 없음 — 지우기는 service_role):
  - `"change-files insert"` for insert to authenticated with check: `bucket_id = 'change-files' and public.storage_ws(name) is not null and split_part(name,'/',4) = '_' and split_part(name,'/',5) = 'change-files' and public.is_ws_admin(public.storage_ws(name))`
  - `"change-files read"` for select to authenticated using: `bucket_id = 'change-files' and public.storage_ws(name) is not null and public.is_ws_member(public.storage_ws(name)) and exists (select 1 from public.change_post_files f where f.object_key = objects.name and f.workspace_id = public.storage_ws(objects.name))`
- RPC 두 개: `language plpgsql security definer set search_path to '' set lock_timeout to '15s'`, `revoke all on function … from public, anon, authenticated;`(service_role 만). 공통 순서: 인자 null·jsonb 모양 → 텍스트 규칙(테이블 check 와 같은 판정, 0061 의 `v_space` 공백 집합으로 trim 판정) → `actor_is_workspace_admin(p_actor, p_workspace_id)` 거짓이면 42501(없는·보관된 워크스페이스도 같은 거부) → 잠금 → 파일 검사 → 쓰기.
  - create: `pg_advisory_xact_lock(hashtextextended('change-post:'||p_workspace_id||':'||p_request_id, 0))` → 같은 `(workspace_id, request_id)` 행이 있으면 `id = p_post_id` 이고 title·body 같을 때 `replayed`, 아니면 `CHANGE_REQUEST_REUSED` → `p_post_id` 가 이미 있으면 `CHANGE_REQUEST_REUSED` → 파일 검사 → insert(`created_by = p_actor`, `updated_* = null`, version 1) → 파일 insert(position = 배열 순서, `uploaded_by = p_actor`).
  - 파일 검사(공통): 원소 수 ≤ 10(update 는 keep + new ≤ 10, 초과는 `CHANGE_FILES_TOO_MANY`), 키 중복 없음, `object_key` 가 정확히 `'ws/'||p_workspace_id||'/p/_/change-files/'||p_post_id||'/'||(id)||'-'` 로 시작하고 `public.storage_ws(object_key) = p_workspace_id`(아니면 `CHANGE_FILE_PATH_INVALID`), `storage.objects` 에 `bucket_id='change-files' and name=object_key` 행이 있어야 하고(`CHANGE_FILE_NOT_UPLOADED`), `(metadata->>'size')::bigint` 가 0~52428800(아니면 `CHANGE_FILE_TOO_LARGE`, 크기를 못 읽으면 `CHANGE_FILE_NOT_UPLOADED`), 이미 `change_post_files.object_key` 로 쓰인 키는 `CHANGE_FILE_DUPLICATE`.
  - update: `select … for update` 로 글 잠금(`id = p_post_id and workspace_id = p_workspace_id`, 없으면 `CHANGE_POST_NOT_FOUND`) → keep id 가 전부 그 글 파일인지(`CHANGE_FILE_NOT_FOUND`) → **재전송 판정**: `version = p_expected_version + 1 and updated_by = p_actor` 이고 현재 title·body·파일 id 집합이 요청(keep ∪ new id)과 같으면 `replayed`(removed_keys `{}`) → `version <> p_expected_version` 이면 `CHANGE_POST_VERSION_CONFLICT` → **무변경 판정**: title·body 같고 keep = 현재 전부이고 new 없음이면 `unchanged`(아무것도 쓰지 않는다) → 파일 검사 → 뺀 파일 delete(키를 `removed_keys` 로 모은다) → new insert → position 을 keep 의 기존 순서 + new 배열 순서로 0..n-1 재부여 → `update change_posts set title, body, updated_at = now(), updated_by = p_actor, version = version + 1`(created_* 는 손대지 않는다).
- 사후검사 `CHANGE_POSTS_POSTCHECK` do-block: 버킷 존재·비공개, `storage_ws` 가 옛 네 엔터티와 `change-files` 경로에 non-null·`'ws/<uuid>/p/_/other/<uuid>/a'` 에 null, 두 표 RLS on, authenticated 에 두 RPC 실행권 없음.
- 롤백: `change_posts` 행이나 `change-files` 객체가 하나라도 있으면 `raise exception 'CHANGE_POSTS_ROLLBACK_NOT_EMPTY'` → 정책 2·RPC 2·표 2(파일 먼저) drop → `storage_ws` 를 0007 원문으로 되돌림 → `set local storage.allow_delete_query = 'true'; delete from storage.buckets where id = 'change-files'; reset storage.allow_delete_query;`(0031 롤백 꼴).

- [x] **Step 1: 실패하는 RLS 테스트 작성** — `tests/rls/change-posts.test.ts`(0061 테스트 꼴: `bySuffix('supabase/migrations','_change_posts.sql')`, `begin…rollback` 케이스, 하네스 `F`·`asService`·`asUser`·`pgError`). 저장소 객체는 service 로 `insert into storage.objects (bucket_id, name, owner, metadata) values ('change-files', $key, $user, jsonb_build_object('size', n, 'mimetype', m))`. 케이스와 기대값:
  - ① 등록: `F.users.wsAdmin` 이 `F.ws` 에 파일 2개로 create → `status='created'`, version 1, `created_by = wsAdmin`, `updated_at`·`updated_by` null, 파일 byte_size 는 metadata 값, position 0·1. 같은 request 재호출 → `replayed`·같은 id·행 수 그대로. 같은 request·다른 제목 → `CHANGE_REQUEST_REUSED`. `F.users.platform` → created.
  - ② 거부: 멤버(`F.users.aLoose`)·B 관리자(`F.users.bAdmin`)가 A 에 → 42501 `CHANGE_ACTOR_FORBIDDEN`; 같은 트랜잭션에서 `update workspaces set archived_at = now()` 뒤 wsAdmin → 42501. 제목 `'   '`·`'a\nb'`·121자, 내용 `''`·3001자 → `CHANGE_TITLE_INVALID`/`CHANGE_BODY_INVALID`. 120자·3000자 → 성공.
  - ③ 파일: 객체 없는 키 → `CHANGE_FILE_NOT_UPLOADED`; B 워크스페이스 경로·다른 글 id 경로·fileId 접두가 다른 키 → `CHANGE_FILE_PATH_INVALID`; size 52428801 → `CHANGE_FILE_TOO_LARGE`(52428800 은 성공); 11개 → `CHANGE_FILES_TOO_MANY`; 다른 글이 쓰는 키 → `CHANGE_FILE_DUPLICATE`. 거부된 호출 뒤 두 표 행 수 불변.
  - ④ 수정: 제목만 바꿈 → `updated`, version 2, `updated_by` 설정, `created_at`·`created_by` 불변. 같은 호출 재전송 → `replayed`. expected 1 로 다시(내용 다름) → `CHANGE_POST_VERSION_CONFLICT`. 무변경 → `unchanged`, version·updated_* 불변. 파일 하나만 빼기 → `updated`, `removed_keys` = 그 키, 남은 파일 position 0, `updated_by` 갱신. keep 에 다른 글의 파일 id → `CHANGE_FILE_NOT_FOUND`. B 의 글 id 로 A 워크스페이스 인자 → `CHANGE_POST_NOT_FOUND`.
  - ⑤ RLS 읽기(`unreferencedObjectUnreadable` 포함): A 멤버(aLoose)는 A 글·파일을 읽고 B 멤버(`F.users.bMember`)는 0행. 보관 후 A 멤버 0행. authenticated 의 insert/update/delete → 42501(권한). 저장소: A 관리자는 A 경로 `change-files` 객체 insert 가능, A 멤버는 거부, `p/<projectId>/` 경로는 관리자도 거부. 행이 없는 객체는 A 멤버도 select 0행, 행이 있으면 A 멤버 1행·B 멤버 0행.
  - ⑥ 격리·수명: service 로 B 워크스페이스 id + A 글 id 의 파일 행 insert → FK 위반 23503. `delete from auth.users where id = <작성자>` → 글은 남고 `created_by` null. `delete_empty_workspace` 는 글 있는 워크스페이스에 `status='blocked'`, `remaining ? 'change_posts'`. anon·authenticated 는 두 RPC 실행 42501.
  - ⑦ 롤백 왕복: 빈 상태에서 ROLLBACK 실행 → 표 없음, `storage_ws('ws/<A>/p/_/change-files/<uuid>/a')` null, 이슈 첨부 경로는 non-null → MIGRATION 재실행 성공. 글이 있으면 ROLLBACK 이 `CHANGE_POSTS_ROLLBACK_NOT_EMPTY`.
- [x] **Step 2: 실패 확인** — `npm run db:reset` 전 상태에서 `npx vitest run -c vitest.config.rls.ts tests/rls/change-posts.test.ts` → 「*_change_posts.sql 가 0개다」로 FAIL.
- [x] **Step 3: 마이그레이션·롤백 작성** — 위 내용 그대로. `isolation-map.ts` 두 줄 추가.
- [x] **Step 4: 통과 확인** — `npm run db:reset && npm run dev:bootstrap` 뒤 `npm run test:rls` 전체 PASS(새 표 때문에 깨지는 열거형 테스트는 목록에 두 표를 더해 맞춘다 — 판정 완화 금지). `npm run settings:verify` PASS.
- [x] **Step 5: 커밋** — `git add supabase/migrations/0065_change_posts.sql supabase/rollbacks/0065_change_posts_rollback.sql tests/rls/change-posts.test.ts tests/rls/isolation-map.ts [수정한 열거 테스트]` → `git commit` (메시지 예: 「0065 — 변화관리 글·첨부 표와 관리자 전용 저장 RPC(요청 키 멱등·버전 검사·한 트랜잭션)」 + `Staging-verified: local db reset …` 트레일러). src 파일을 섞지 않는다.

### Task 2: 순수 도메인 규칙

**Files:**
- Create: `src/lib/domain/changePosts.ts`, `tests/domain/change-posts.test.ts`
- Modify: `src/lib/domain/storagePath.ts`(ENTITIES 에 `'change-files'`), `src/lib/domain/minutes.ts`(`truncateFileName` 을 export 만 — 동작 불변), `tests/domain/storage-path.test.ts`(change-files 왕복 1건)

**Interfaces (Produces — 클라이언트·서버가 함께 import):**
```ts
export const CHANGE_TITLE_MAX = 120, CHANGE_BODY_MAX = 3000, CHANGE_FILE_MAX_BYTES = 52_428_800,
  CHANGE_FILE_MAX_COUNT = 10, CHANGE_PAGE_SIZE = 20, CHANGE_SEARCH_MAX = 100, CHANGE_BUCKET = 'change-files'
export const CHANGE_PREVIEW_MIMES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'] as const
export type ChangePreviewMime = (typeof CHANGE_PREVIEW_MIMES)[number]
export type ChangeInputError = 'titleRequired' | 'titleTooLong' | 'titleNewline' | 'bodyRequired' | 'bodyTooLong'
export function normalizeChangeText(s: string): string                       // NFC → trim()
export function validateChangeInput(i: { title: unknown; body: unknown }):
  { ok: true; title: string; body: string } | { ok: false; error: ChangeInputError }
export function normalizeChangeQuery(q: unknown): string                     // 문자열 아니면 '', NFC·trim·100자 자름
export interface ChangeCursor { createdAt: string; id: string }
export function encodeChangeCursor(c: ChangeCursor): string                  // `${createdAt}|${id}`
export function parseChangeCursor(raw: unknown): ChangeCursor | null
export function makeChangeFileKey(workspaceId: string, postId: string, fileId: string, name: string): string
export function isChangeFileKeyFor(key: string, workspaceId: string, postId: string, fileId: string): boolean
export function checkNewFiles(existingCount: number, files: readonly { name: string; size: number }[]):
  { ok: true } | { ok: false; error: 'tooMany' } | { ok: false; error: 'tooLarge'; name: string }
export function sniffImageMime(head: Uint8Array): ChangePreviewMime | null
export function storedChangeMime(claimed: string, sniffed: ChangePreviewMime | null): string
export function isChangePreviewMime(m: string | null | undefined): m is ChangePreviewMime
export interface ChangeFileView { id: string; name: string; size: number; mime: string; preview: boolean }
export interface ChangePostView {
  id: string; title: string; body: string; version: number
  createdAt: string; createdByName: string | null          // null = 계정 삭제, '' = 이름을 모름(화면은 '—')
  updatedAt: string | null; updatedByName: string | null
  files: ChangeFileView[]
}
export type ChangeListResult = { ok: true; posts: ChangePostView[]; nextCursor: string | null } | { ok: false; error: string }
```
- 커서 정규식: `createdAt` = `^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}:\d{2})$`, `id` = 소문자/대문자 uuid. `|` 가 정확히 하나.
- 객체 키: `makeStoragePath({ workspaceId, projectId: null, entity: 'change-files', entityId: postId, fileName: \`${fileId}-${truncateFileName(sanitizeFileName(name), 120, 16)}\` })`.
- `sniffImageMime`: PNG `89 50 4E 47 0D 0A 1A 0A`, JPEG `FF D8 FF`, GIF `47 49 46 38 (37|39) 61`, WebP `52 49 46 46 ?? ?? ?? ?? 57 45 42 50`. `storedChangeMime`: sniffed 가 있으면 그것, 없고 claimed 가 미리보기 4종이면 `'application/octet-stream'`, 그 밖에는 claimed(빈 값·255자 초과는 `'application/octet-stream'`).

- [x] **Step 1: 실패하는 테스트** — `tests/domain/change-posts.test.ts`:
  - `validateChangeInput({ title: '  a ', body: ' b\n' })` → `{ ok: true, title: 'a', body: 'b' }`; 공백만 제목 → `titleRequired`; `'a'.repeat(121)` → `titleTooLong`(120 은 ok); `'a\nb'` 제목 → `titleNewline`; 내용 3001자 → `bodyTooLong`; 숫자·null → `titleRequired`/`bodyRequired`.
  - `normalizesNfd`: `validateChangeInput({ title: '가', body: 'x' }).title === '가'`; `normalizeChangeQuery('  가 ') === '가'`; 101자 → 100자; `123` → `''`.
  - 커서: `parseChangeCursor(encodeChangeCursor({ createdAt: '2026-12-20T01:02:03.123456+00:00', id: U }))` 왕복(µs 보존); `'x|y'`·`'2026-12-20T01:02:03Z|' + U + ',id.eq.1'`·`'a|b|c'`·`null` → null.
  - 키: `makeChangeFileKey(W, P, F, '보고서 (최종).pdf')` 가 `ws/${W}/p/_/change-files/${P}/${F}-` 로 시작하고 `parseStoragePath` 가 `entity 'change-files'` 로 읽는다; 300자 이름도 마지막 세그먼트 ≤ 200; `isChangeFileKeyFor` 는 다른 W·P·F 에 false.
  - `checkNewFiles(8, [2개])` ok, `(9, [2개])` → tooMany, 크기 `52_428_801` → `{ error: 'tooLarge', name }`, `52_428_800` ok, `NaN` → tooLarge.
  - `sniffImageMime` 네 서명 각각 true, `'<html>'` 바이트 → null; `storedChangeMime('image/png', null) === 'application/octet-stream'`, `storedChangeMime('application/pdf', null) === 'application/pdf'`, `storedChangeMime('image/png', 'image/gif') === 'image/gif'`.
- [x] **Step 2: 실패 확인** — `npx vitest run tests/domain/change-posts.test.ts tests/domain/storage-path.test.ts` → 모듈 없음 FAIL.
- [x] **Step 3: 구현** — 위 시그니처. 상수·판정은 여기 한 곳(액션·화면·RPC 오류 매핑이 같은 값을 쓴다).
- [x] **Step 4: 통과 확인** — 같은 명령 PASS.
- [x] **Step 5: 커밋** — `git add src/lib/domain/changePosts.ts src/lib/domain/storagePath.ts src/lib/domain/minutes.ts tests/domain/change-posts.test.ts tests/domain/storage-path.test.ts` → 「변화관리 입력·커서·첨부 경로 규칙을 한 곳에 둔다」.

### Task 3: 모듈·메뉴 등록

**Files:**
- Modify: `src/lib/modules/defaults.ts`(MODULE_IDS 끝에 `'changes'`, WORKSPACE_SCOPED 에 추가), `src/lib/modules/registry.ts`, `src/lib/modules/labels.ts`(`changes: '변화관리'`, 키 `'module.changes'`), `src/lib/i18n/dict/libUi.ts`(`'module.changes': '변화관리'`), `src/lib/nav/ids.ts`(`'ws.changes'` — NAV_ITEM_IDS 의 `'ws.minutes'` 뒤, NAV_GROUP_OF `'ws.shared'`, 머리 주석 개수 28), `src/components/app/navIcons.ts`(`ScrollText` import·표), `src/lib/domain/usageMenu.ts`(메뉴 목록에 `{ key: 'changes', labelKey: 'nav.changes', fallback: '변화관리' }`, `USAGE_KEY_OF['ws.changes'] = 'changes'`), `src/lib/workspace/paths.ts`(WsSegment 에 `'changes'`), `scripts/lib/bootstrap-modules.mjs`(NON_CORE 순서와 같게 끝에 `'changes'`), `src/lib/workspace/deleteRemaining.ts`(키 `'changes'` — `minute_folders` 뒤, TABLE_KEY `change_posts: 'changes'`), `src/lib/i18n/dict/platform.ts`(`'platform.ws.remaining.changes': '변화관리 글 {n}건'`), `tests/gates/_tables.ts`(MODULE_TABLE_OWNER `change_posts: 'changes', change_post_files: 'changes'`)
- Create: `src/lib/i18n/dict/changes.ts`(`changesKo` — 이 과제에서는 `'nav.changes': '변화관리'` 한 줄로 시작), `src/lib/i18n/dict/ko.ts` 에 병합
- Test(수정): `tests/modules/registry.test.ts`(18→19), `tests/nav/nav-ids.test.ts`(27→28), `tests/workspace/delete-remaining.test.ts`(`{ change_posts: 2 }` → `[{ key: 'changes', count: 2 }]`), 개수·순서를 고정한 그 밖의 테스트(`tests/modules/*`·`tests/nav/*`·`tests/domain/usage-menu.test.ts`·`tests/settings/registry.test.ts`·`tests/manual/hints.test.ts` 의 이름 문자열 등)

**Interfaces:**
- Produces: 모듈 id `'changes'`; 레지스트리 항목
  `{ id: 'changes', core: false, scope: 'workspace', requires: [], envAvailable: always, botDomains: [], settings: settingsOf('changes'), nav: { workspace: { id: 'ws.changes', labelKey: 'nav.changes', icon: 'ScrollText', segment: 'changes', group: 'ws.shared', order: 25 } }, routePrefixes: ['/w/[slug]/changes'], apiPrefixes: [] }` — MODULES 배열 끝(MODULE_IDS 순서와 같게).
- 사전 키 `nav.changes`, `module.changes`, `platform.ws.remaining.changes`.
- **기존 워크스페이스의 `modules.allowed` 는 바꾸지 않는다**(데이터 이관 없음 — 아래 「결정」 참조). 새 워크스페이스는 `NON_CORE_MODULES` 기본값으로 켜진다.

- [x] **Step 1: 실패하는 테스트** — `tests/modules/registry.test.ts` 에 `it('changes — workspace 층, ws.shared 25, 경로 /w/[slug]/changes')`: `moduleDef('changes')` 의 scope·nav.workspace(id·segment·group·order·icon)·routePrefixes 를 위 값으로 단언; 개수 단언 19. `tests/nav/nav-ids.test.ts` 28 + `NAV_GROUP_OF['ws.changes'] === 'ws.shared'`. `tests/workspace/delete-remaining.test.ts` 위 사례. `tests/nav/nav-for.test.ts` 에 ws.shared 순서가 `ws.meetings, ws.minutes, ws.changes, ws.agents` 인 사례(이미 순서 단언이 있으면 그것을 고친다).
- [x] **Step 2: 실패 확인** — `npx vitest run tests/modules tests/nav tests/workspace/delete-remaining.test.ts` FAIL.
- [x] **Step 3: 구현** — 위 파일들. `navIcon('ScrollText')` 가 표에 있어야 `tests/shell/nav-icons` 가 통과한다.
- [x] **Step 4: 통과 확인** — `npx vitest run tests/modules tests/nav tests/shell tests/workspace tests/domain/usage-menu.test.ts tests/settings tests/manual tests/scripts tests/ai/hints-render.test.ts tests/gates` 실행. `ws.changes` 가 아직 매뉴얼 힌트에 없어서 `tests/manual/hints.test.ts`「내비 화면을 모두 보강」과 `tests/ai/hints-render` 가 실패하면 **과제 8 에서 고친다는 표시로 그 두 건만** 남기고 나머지는 PASS(개수·목록 테스트는 실제 값에 맞춘다). `npm run typecheck` PASS.
- [x] **Step 5: 커밋** — `verify` 스킬 → 위 파일을 이름으로 stage 하되 **`src/components/app/navIcons.ts` 는 빼고**(UI 위험 파일 — pre-push G2 는 그 파일을 담은 커밋 자체에 `Preview-checked:` 트레일러를 요구한다) 커밋 → 「변화관리를 워크스페이스 공통 모듈·회의록 아래 메뉴로 등록한다」. navIcons.ts 는 작업 트리에 둔 채 과제 7 커밋(로컬 눈확인 트레일러)에 함께 넣는다.

### Task 4: 읽기 — 데이터 로더와 읽기 액션

**Files:**
- Create: `src/lib/data/changes.ts`, `src/app/actions/changes.ts`(이 과제에서는 읽기 액션 3개), `tests/data/changes.test.ts`, `tests/actions/changes-read.test.ts`
- Modify: `tests/gates/manifest.ts`

**Interfaces:**
- Consumes: Task 2 의 `ChangeCursor`·`ChangePostView`·`ChangeListResult`·`normalizeChangeQuery`·`parseChangeCursor`·`encodeChangeCursor`·`CHANGE_PAGE_SIZE`·`isChangePreviewMime`·`CHANGE_BUCKET`; `ilikeOrPattern`(`src/lib/domain/minutes.ts`); `SIGNED_URL_TTL_SEC`(`src/lib/domain/signedUrl.ts`); `getActor`(`@/lib/authz`); `isWorkspaceMember`(`@/lib/domain/authz`); `requireModule`(`@/lib/modules/gate`).
- Produces:
  - `src/lib/data/changes.ts`(세션 `createServerClient`, RLS 경유): `listChangePosts(workspaceId: string, opts: { q: string; cursor: ChangeCursor | null }): Promise<ChangeListResult>`, `getChangePost(workspaceId: string, postId: string): Promise<{ ok: true; post: ChangePostView } | { ok: false; error: string }>`
  - `src/app/actions/changes.ts`('use server'): `fetchChangePosts(workspaceId: string, q: string, cursor: string | null): Promise<ChangeListResult>`, `getChangePreviewUrls(workspaceId: string, fileIds: string[]): Promise<{ ok: true; urls: Record<string, string> } | { ok: false; error: string }>`, `getChangeFileUrl(workspaceId: string, fileId: string, mode: 'download' | 'preview'): Promise<{ ok: true; url: string } | { ok: false; error: string }>`
- 로더 규칙: 글 select `id, title, body, version, created_at, created_by, updated_at, updated_by` `.eq('workspace_id', wid)`, 검색어가 있으면 `.or(\`title.ilike.${pat},body.ilike.${pat}\`)`, 커서가 있으면 `.or(\`created_at.lt.${c.createdAt},and(created_at.eq.${c.createdAt},id.lt.${c.id})\`)`, `.order('created_at', { ascending: false }).order('id', { ascending: false }).limit(21)`. 21번째가 있으면 20개만 돌리고 `nextCursor` = 20번째의 **원문** `created_at` + id. 그 페이지 글 id 로 `change_post_files`(`id, post_id, original_name, mime, byte_size, position`, position 순) 한 번, 작성·수정자 id 로 `profiles`(`user_id, display_name`) 한 번 — 글이 0건이면 둘 다 부르지 않는다. 글·파일 조회 실패 → `{ ok: false }`(로그). 이름 조회 실패 → 로그하고 이름 `''`(회의록 첨부 등록자 선례). `created_by` null → `createdByName: null`. `preview = isChangePreviewMime(mime)`.
- 액션 공통 관문(`changeReadGate(workspaceId)` — 파일 안 비공개 함수, export 하지 않는다): 세션 없음 → `ERR_ANON`; `getActor()` throw → `ERR_LOOKUP`; 소속 아님 → `ERR_MISSING`; `requireModule({ workspaceId }, 'changes')`. 그 뒤 입력 검증(`parseChangeCursor` 실패 → `ERR_MISSING` 대신 사전 `changes.err.badCursor`, fileIds ≤ 200·uuid).
- `getChangePreviewUrls`: 세션으로 `change_post_files` 를 `workspace_id = wid`·`id in ids`·`mime in CHANGE_PREVIEW_MIMES` 로 읽고 `createSignedUrls(keys, SIGNED_URL_TTL_SEC)`(세션 — 저장소 읽기 정책 재통과). `getChangeFileUrl`: 같은 조건 한 건(`preview` 모드는 미리보기 mime 이 아니면 거부), `createSignedUrl(key, SIGNED_URL_TTL_SEC, mode === 'download' ? { download: original_name } : undefined)`. 서명 URL 은 저장하지 않는다.
- manifest 항목(셋 다): `{ guard: 'session', module: 'changes', note: '로그인 — 인자 워크스페이스(소속 확인), 행은 RLS 와 workspace_id 필터', sample: [W, …], target: 'workspace' }`(sample: `[W, '', null]`, `[W, []]`, `[W, U, 'download']`).

- [x] **Step 1: 실패하는 테스트**
  - `tests/data/changes.test.ts`(supabase 체인 mock — 호출된 메서드·인자를 기록): `cursorKeepsMicros` — 21행 응답의 20번째 `created_at '2026-12-20T00:00:00.123456+00:00'` 이 `nextCursor` 에 그대로; 커서 입력 시 `.or` 인자가 정확히 `created_at.lt.2026-…123456+00:00,and(created_at.eq.2026-…123456+00:00,id.lt.<id>)`. `searchIsLiteral` — q `'a,b)or(id.eq.1'` 의 `.or` 인자가 `title.ilike."%a,b)or(id.eq.1%",body.ilike."%a,b)or(id.eq.1%"`. `queryIsNfc` — NFD q 가 NFC 패턴으로. 글 0건이면 files·profiles 미호출. files 오류 → `{ ok: false }`. profiles 오류 → ok 이고 이름 `''`. `created_by: null` → `createdByName: null`.
  - `tests/actions/changes-read.test.ts`(가드·모듈·로더 mock): 비소속 워크스페이스 → `ERR_MISSING` 이고 로더 미호출; 모듈 꺼짐 → `{ ok: false, error: ERR_MODULE_DISABLED }` 이고 로더 미호출; 잘못된 커서 → 오류이고 로더 미호출; `crossWorkspaceFileNotFound` — 다른 워크스페이스 파일 id(조회 0행) → 오류, 서명 미호출; `preview` 모드에 pdf → 오류; `download` 모드는 `{ download: '원본명.pdf' }` 로 서명.
- [x] **Step 2: 실패 확인** — `npx vitest run tests/data/changes.test.ts tests/actions/changes-read.test.ts` FAIL.
- [x] **Step 3: 구현** — 위 규칙. manifest 3줄 추가.
- [x] **Step 4: 통과 확인** — 위 두 파일 + `npx vitest run tests/gates tests/invariants` PASS.
- [x] **Step 5: 커밋** — `git add src/lib/data/changes.ts src/app/actions/changes.ts tests/data/changes.test.ts tests/actions/changes-read.test.ts tests/gates/manifest.ts` → 「변화관리 목록·검색·첨부 링크를 소속·모듈 관문 뒤 세션으로 읽는다」.

### Task 5: 쓰기 — 업로드 준비·등록·수정 액션과 브라우저 업로드

**Files:**
- Modify: `src/app/actions/changes.ts`(쓰기 액션 3개), `tests/gates/manifest.ts`, `src/lib/i18n/dict/changes.ts`(서버 오류 문구)
- Create: `src/lib/changes/uploadChangeFiles.ts`, `tests/actions/changes-write.test.ts`, `tests/changes/upload-change-files.test.ts`

**Interfaces:**
- Consumes: Task 1 RPC 두 개와 사유 코드; Task 2 `validateChangeInput`·`checkNewFiles`·`makeChangeFileKey`·`isChangeFileKeyFor`·`sniffImageMime`·`storedChangeMime`·`CHANGE_BUCKET`·`CHANGE_FILE_MAX_COUNT`; Task 4 `getChangePost`; `requireWorkspaceAdmin`; `adminFor`(`@/lib/supabase/adminFor`).
- Produces:
```ts
export interface NewChangeFile { fileId: string; objectKey: string; name: string; mime: string }
export type ChangeSaveResult =
  | { ok: true; status: 'created' | 'replayed' | 'updated' | 'unchanged'; post: ChangePostView | null }
  | { ok: false; error: string; code?: 'conflict' | 'fileMissing' }
export async function prepareChangeUpload(workspaceId: string, input: { postId: string | null; existingCount: number; files: { name: string; size: number }[] }):
  Promise<{ ok: true; postId: string; uploads: { fileId: string; objectKey: string; token: string }[] } | { ok: false; error: string }>
export async function createChangePost(workspaceId: string, input: { requestId: string; postId: string | null; title: string; body: string; newFiles: NewChangeFile[] }): Promise<ChangeSaveResult>
export async function updateChangePost(workspaceId: string, postId: string, input: { expectedVersion: number; title: string; body: string; keepFileIds: string[]; newFiles: NewChangeFile[] }): Promise<ChangeSaveResult>
// src/lib/changes/uploadChangeFiles.ts (브라우저)
export type ChangeUploadOutcome = { fileIndex: number; ok: true } | { fileIndex: number; ok: false; error: string }
export async function uploadChangeFiles(uploads: { objectKey: string; token: string }[], files: readonly File[]): Promise<ChangeUploadOutcome[]>
```
- 세 액션 모두: `const g = await requireWorkspaceAdmin(workspaceId)` → `requireModule({ workspaceId }, 'changes')` → 입력 검증.
- `prepareChangeUpload`: `postId` 가 있으면 세션으로 그 글이 이 워크스페이스에 있는지 확인하고(없음 → `ERR_MISSING`) 파일 수를 **DB 에서** 세어 `checkNewFiles` 에 쓴다(클라이언트의 existingCount 는 화면 표시용, 서버는 DB 값과 더 큰 쪽); null 이면 `crypto.randomUUID()`. 파일마다 `fileId = randomUUID()`, `objectKey = makeChangeFileKey(...)`, **세션 클라이언트** `storage.from(CHANGE_BUCKET).createSignedUploadUrl(objectKey)`(저장소 insert 정책 재통과) → `{ fileId, objectKey, token }`. 서명 실패 → 사전 `changes.err.uploadPrepare`.
- `createChangePost`/`updateChangePost`: `validateChangeInput` → newFiles 마다 `isChangeFileKeyFor(objectKey, wid, postId, fileId)` 거짓이면 거부 → 이미지 판별: `const { admin } = adminFor({ workspaceId })`, `admin.storage.from(CHANGE_BUCKET).createSignedUrl(key, 60)` 뒤 `fetch(url, { headers: { Range: 'bytes=0-15' } })` 의 앞 16바이트로 `sniffImageMime` → `storedChangeMime(claimed, sniffed)`(읽기 실패는 로그하고 sniffed null — 미리보기만 빠진다) → `admin.rpc('create_change_post' | 'update_change_post', { p_actor: g.actor.userId, … })`. create 의 `postId` 가 null 이면 newFiles 가 비어 있어야 한다(아니면 거부) — 액션이 `randomUUID()`.
- RPC 오류 매핑(사전 키): `CHANGE_POST_VERSION_CONFLICT` → `changes.err.conflict` + `code: 'conflict'`; `CHANGE_FILE_NOT_UPLOADED`·`CHANGE_FILE_PATH_INVALID` → `changes.err.fileMissing` + `code: 'fileMissing'`; `CHANGE_FILES_TOO_MANY` → `changes.err.tooMany`; `CHANGE_FILE_TOO_LARGE` → `changes.err.tooLarge`; `CHANGE_REQUEST_REUSED` → `changes.err.requestReused`; `CHANGE_ACTOR_FORBIDDEN` → `ERR_DENIED`; `CHANGE_POST_NOT_FOUND`·`CHANGE_FILE_NOT_FOUND` → `ERR_MISSING`; 그 밖 → 로그 + `changes.err.saveFailed`.
- 성공 뒤: update 의 `removed_keys` 가 있으면 `admin.storage.from(CHANGE_BUCKET).remove(keys)`(실패는 로그만 — 고아는 Task 6 잡이 치운다) → `revalidatePath('/w/[slug]/changes', 'page')` → `getChangePost` 로 읽어 `post`(읽기 실패면 `post: null`).
- `uploadChangeFiles`: 순차(`createBrowserClient().storage.from(CHANGE_BUCKET).uploadToSignedUrl(objectKey, token, file, { contentType: file.type || 'application/octet-stream' })`), reject 도 결과로 바꾼다(issues 업로드 루프 선례), 파일마다 결과 하나. 재시도는 호출부가 실패분만 `prepareChangeUpload` 를 다시 불러 새 키로 올린다(같은 키 재사용 없음).
- manifest: 세 항목 `{ guard: 'workspaceAdmin', module: 'changes', sample: [...], target: 'workspace' }`(sample `[W, { postId: null, existingCount: 0, files: [] }]`, `[W, {}]`, `[W, U, {}]`).
- 감사표: `adminFor` 를 쓰므로 `docs/sp2-admin-client-audit.md` 행은 필요 없다(불변식이 요구하면 추가).

- [x] **Step 1: 실패하는 테스트**
  - `tests/actions/changes-write.test.ts`(가드·모듈·adminFor·rpc·storage·fetch mock): 가드 거부 시 모듈·RPC 미호출; 모듈 꺼짐 → `ERR_MODULE_DISABLED`, 검증·RPC 미호출; 빈 제목 → 사전 `changes.err.titleRequired`, RPC 미호출; RPC 인자 `p_actor` 가 가드의 `actor.userId`(입력에 다른 id 를 넣어도); `foreignPostRejected` — 다른 워크스페이스·다른 글 키의 newFile → 거부·RPC 미호출; 이미지 판별 — PNG 바이트면 mime `image/png`, HTML 바이트에 claimed `image/png` 면 `application/octet-stream`; `noRemoveOnRpcFailure` — RPC 오류면 `storage.remove` 미호출, `updated` + `removed_keys ['k']` 면 `remove(['k'])` 1회; remove 실패해도 `ok: true`; 버전 충돌 → `{ ok: false, code: 'conflict' }`; `unchanged` → `ok: true, status: 'unchanged'`; `prepareChangeUpload` 는 DB 파일 수 9 + 새 2 → tooMany, 서명 실패 → 오류.
  - `tests/changes/upload-change-files.test.ts`: 3파일 중 2번째 reject → `[ok, {ok:false}, ok]`(멈추지 않고 결과를 모두 낸다), contentType 빈 파일은 `application/octet-stream`.
- [x] **Step 2: 실패 확인** — `npx vitest run tests/actions/changes-write.test.ts tests/changes/upload-change-files.test.ts` FAIL.
- [x] **Step 3: 구현** — 위 규칙과 사전 문구(Task 7 표의 `changes.err.*`).
- [x] **Step 4: 통과 확인** — 위 두 파일 + `npx vitest run tests/gates tests/invariants` PASS(`rpc-actor-source`·`admin-scope`·`settings-writes` 포함).
- [x] **Step 5: 커밋** — `verify` 스킬 → `git add src/app/actions/changes.ts src/lib/changes/uploadChangeFiles.ts src/lib/i18n/dict/changes.ts tests/actions/changes-write.test.ts tests/changes/upload-change-files.test.ts tests/gates/manifest.ts` → 「변화관리 등록·수정을 관리자 가드·모듈 관문 뒤 한 RPC 로 저장하고, 뺀 파일은 저장 뒤에만 지운다」.

### Task 6: 고아 첨부 정리 잡(기존 잡 레지스트리 재사용)

**Files:**
- Create: `src/lib/changes/fileGc.ts`, `src/app/api/cron/change-files-gc/route.ts`, `tests/jobs/change-files-gc.test.ts`
- Modify: `src/lib/jobs/registry.ts`, `scripts/lib/jobs-consts.mjs`, `vercel.json`(`npm run jobs:write` 로 생성), `tests/gates/manifest.ts`(라우트 항목 + `CORE_ROUTE_ALLOW` 가 요구하면 경로 사유), `docs/sp2-admin-client-audit.md`(라우트 행 — 분류 `플랫폼`), `tests/jobs/registry.test.ts`(목록이 고정돼 있으면)

**Interfaces:**
- Produces: 잡 `{ id: 'change-files-gc', path: '/api/cron/change-files-gc', schedule: '30 20 * * *', module: null, envAvailable: always, manualModes: [] }`(05:30 KST, minutes-attachments-gc 뒤 — core 잡: 모듈을 꺼도 고아는 치운다).
- `export const CHANGE_FILES_GRACE_MS = 24 * 60 * 60 * 1000`
- `export async function runChangeFilesGc(client: ChangeFilesGcClient, now?: number, skipWorkspaces?: ReadonlySet<string>): Promise<{ ok: false; stage: 'list' | 'refs'; error: string } | { ok: true; scanned: number; deleted: number; failed: number; skippedYoung: number; skippedNoTime: number; skippedReferenced: number }>` — `ChangeFilesGcClient` 는 `storage.from().list/remove` + `from('change_post_files').select('object_key')` 범위 읽기만(form-templates-gc 의 `IncomingGcClient` 꼴).
- 규칙: `ws/<w>/p/_/change-files/<post>/<file>` 만 내려간다(보관된 워크스페이스는 목록도 읽지 않는다). 참조 키 전부는 `fetchAllPages` 로 읽고 실패하면 아무것도 지우지 않는다. 참조되지 않고 `created_at` 이 24시간 넘은 객체만 100개씩 remove. 라우트는 form-templates-gc 라우트와 같은 꼴(`authorizeJob`·`createAdminClient`·`archivedWorkspaceIds`·응답은 수량만·실패 500).

- [x] **Step 1: 실패하는 테스트** — `tests/jobs/change-files-gc.test.ts`(form-templates-gc 테스트의 `bucket()` 흉내 재사용 꼴): 참조된 오래된 객체 유지·참조 안 된 오래된 객체 삭제·24시간 경계(`edge`) 유지·젊은 객체 유지·시각 없음 유지; 참조 읽기 실패 → `{ ok: false, stage: 'refs' }`, remove 미호출; 목록 실패 → `stage: 'list'`; 보관 워크스페이스 접두는 list 도 안 함; 라우트: CRON_SECRET 없으면 401, 일부 삭제 실패 → 500 `REMOVE_FAILED`. `tests/jobs/registry.test.ts` 가 레지스트리·jobs-consts·vercel.json 일치를 본다.
- [x] **Step 2: 실패 확인** — `npx vitest run tests/jobs` FAIL.
- [x] **Step 3: 구현** — 위 규칙. `npm run jobs:write` 로 vercel.json crons 갱신.
- [x] **Step 4: 통과 확인** — `npx vitest run tests/jobs tests/gates tests/invariants` PASS.
- [x] **Step 5: 커밋** — `verify` 스킬 → 파일명 stage → 「변화관리 첨부의 미연결 객체를 하루 한 번 24시간 유예 뒤 지운다」.

### Task 7: 화면 — 페이지·목록·작성 폼·첨부

**Files:**
- Create: `src/app/(app)/w/[slug]/changes/page.tsx`, `src/components/changes/ChangesView.tsx`, `src/components/changes/ChangePostForm.tsx`, `src/components/changes/ChangeAttachments.tsx`, `tests/ui/changes-view.test.tsx`, `tests/ui/change-post-form.test.tsx`
- Modify: `src/lib/i18n/dict/changes.ts`(화면 문구 전부)

**Interfaces:**
- Consumes: Task 4 `listChangePosts`·`fetchChangePosts`·`getChangePreviewUrls`·`getChangeFileUrl`; Task 5 `prepareChangeUpload`·`createChangePost`·`updateChangePost`·`uploadChangeFiles`; `loadWorkspaceScope`(`@/lib/authz/workspaceScope`), `requireModulePage`(`@/lib/modules/pageGate`), `viewCalendar`(`@/lib/calendar/viewZone`), `isWorkspaceAdmin`(`@/lib/domain/authz`), `PageFrame`·`PageHeader`·`Modal`·`LoadErrorNotice`·`ConfigLoadError`, `formatStampIn`(`@/lib/i18n/format`), `formatBytes`(`@/lib/minutes/attachmentQueue`).
- Produces: `export function ChangesView(props: { workspaceId: string; timeZone: string; canWrite: boolean; initial: ChangeListResult }): JSX.Element`; `ChangePostForm(props: { workspaceId: string; post: ChangePostView | null; onCancel(): void; onSaved(r: { status: ChangeSaveResult['status']; post: ChangePostView | null }): void })`; `ChangeAttachments(props: { workspaceId: string; files: ChangeFileView[]; editable?: { onRemove(id: string): void } })`.
- 페이지: `generateMetadata` → `t('nav.changes')`; `loadWorkspaceScope(slug)`(첫 await) → `requireModulePage({ workspaceId: scope.ws.id }, 'changes')` → 열화(`scope.degraded`)면 로더를 부르지 않고 `LoadErrorNotice` → `viewCalendar` 실패면 `ConfigLoadError` → `listChangePosts(ws.id, { q: '', cursor: null })` → `<ChangesView canWrite={isWorkspaceAdmin(scope.actor, scope.ws.id)} … />`. `dynamic = 'force-dynamic'`.
- 화면 구조(시안 배치, 앱 공통 클래스): `PageFrame width="portal"` + `PageHeader title={t('nav.changes')} primaryAction={canWrite && mode === 'list' ? <button className="btn btn-primary"><Plus/>등록</button> : undefined}`. 목록 모드: 검색 줄 `flex justify-end border-b border-border py-3`, 그 안 `label.relative.block.w-full.sm:w-64` + Search 아이콘 + `input.app-input.pl-9 type=search aria-label=placeholder='제목과 내용 검색'`. 글은 `<article class="border-b border-border py-4 [overflow-wrap:anywhere]">` — `h2.text-base.font-semibold.text-fg`(제목), `p.mt-1.5.whitespace-pre-wrap.text-sm.leading-6.text-fg-secondary`(본문, 말줄임 없음, 텍스트 노드로만 — `dangerouslySetInnerHTML` 금지), 첨부(있을 때만), 이력 줄 `flex items-center justify-between gap-2` 안 `flex flex-wrap gap-x-4 gap-y-1`: `작성 <b>이름</b> · YYYY-MM-DD HH:mm`, 수정 이력이 있으면 `최종 수정 …`, 오른쪽 `canWrite` 일 때 `btn btn-ghost btn-sm`「수정」(aria-label `{title} 수정`). 이름 null → `삭제된 사용자`, `''` → `—`. 빈 상태 `p.py-8.text-center.text-sm.text-fg-muted`(검색어 없을 때 `아직 등록된 변화가 없습니다.`, 있을 때 `검색 결과가 없습니다.`). 조회 실패는 `LoadErrorNotice`(onRetry = 현재 검색어로 다시). 「더 보기」 `btn btn-ghost` 는 `nextCursor` 가 있을 때만.
- 검색: 입력 300ms 디바운스, 요청 순번(ref)으로 늦게 온 옛 응답은 버린다. 비우면 첫 페이지.
- 쓰기 모드(등록·수정): 검색 줄과 목록을 숨기고 `form.max-w-[800px].space-y-4.py-5` — 제목(`app-input`, maxLength 120, 열릴 때 focus), 내용(`app-textarea` rows 6, maxLength 3000, Enter 는 줄바꿈), `btn btn-ghost btn-sm` Paperclip「이미지·파일 첨부」+ `text-meta text-fg-muted`「파일당 50MB · 최대 10개」, 숨긴 `input type=file multiple`, 고른 파일·기존 파일 목록(각각 「제거」), 오류 `p.text-sm.text-danger role=alert`(있을 때만 렌더), 오른쪽 아래 「취소」(ghost)·「등록」/「수정 저장」(primary).
- 저장 흐름(`ChangePostForm`): 폼이 열릴 때 `requestId = crypto.randomUUID()` 를 한 번 만들고 재시도에도 같은 값. 제출 중 두 버튼 `disabled`·`aria-busy`. 순서: `validateChangeInput`·`checkNewFiles` 로 먼저 거르기 → 새 파일이 있으면 `prepareChangeUpload` → `uploadChangeFiles` → 실패한 파일이 있으면 성공분은 기억하고 실패 파일 이름과 「실패한 파일만 다시 올리기」를 보이고 멈춘다(글은 저장하지 않는다) → 모두 올라가면 create/update. 실패하면 입력·고른 파일을 그대로 둔다. `code: 'conflict'` 면 `다른 사람이 먼저 고쳤습니다. 입력한 내용을 복사해 두고 취소한 뒤 다시 고쳐 주세요.`
- 등록 성공: 폼을 닫고 검색어를 비우고 `fetchChangePosts(wid, '', null)` 로 첫 페이지를 다시 읽는다 — 성공이면 `role=status`「등록했습니다.」, 실패면「등록했습니다. 목록을 다시 불러와 주세요.」(재등록 없음). 수정 성공: 그 글을 응답 `post` 로 제자리 교체(순서 유지)·「수정했습니다.」, `post: null` 이면 「수정했습니다. 목록을 다시 불러와 주세요.」, `unchanged` 면 「바뀐 내용이 없습니다.」. 취소: 입력을 버리고 이전 검색어·목록 유지, 등록 버튼(또는 그 글의 「수정」)으로 포커스.
- 첨부(`ChangeAttachments`): 마운트 때 미리보기 파일 id 로 `getChangePreviewUrls` 한 번. 미리보기 파일은 `button`(aria-label `{name} 미리보기`) 안 `img.h-11.w-16.rounded.object-cover`(alt '') + 이름 + `formatBytes`; 이미지 `onError`·URL 없음 → 내려받기 링크로 바꿔 그린다. 그 밖은 `button.text-action` Download 아이콘 + 이름 + 크기 — 누르면 `getChangeFileUrl(…, 'download')` 로 받은 URL 로 이동(실패는 그 줄 아래 오류 문구). 확대는 `Modal`(제목 = 파일명) 안 `img.max-h-[70vh].object-contain` + 「원본 내려받기」, 닫으면 미리보기 버튼으로 포커스 복귀. 긴 파일명은 `[overflow-wrap:anywhere]`. 한 줄 묶음 `mt-2.5 flex flex-wrap gap-2`, 항목 `inline-flex max-w-full min-w-0 items-center rounded-(--radius-control) border border-border bg-surface-subtle`.
- 사전(`changesKo`, 한국어만): `nav.changes`, `changes.add`(등록), `changes.searchPlaceholder`, `changes.empty`, `changes.noResults`, `changes.loadFailed`(변화관리 글을 불러오지 못했습니다.), `changes.more`(더 보기), `changes.field.title`·`changes.field.titlePlaceholder`(제목을 입력하세요)·`changes.field.body`·`changes.field.bodyPlaceholder`(변경 내용을 입력하세요), `changes.attach`, `changes.limits`, `changes.cancel`, `changes.submit`, `changes.saveEdit`(수정 저장), `changes.edit`, `changes.editAria`, `changes.remove`, `changes.removeAria`, `changes.previewAria`, `changes.downloadOriginal`(원본 내려받기), `changes.stamp.created`(작성), `changes.stamp.updated`(최종 수정), `changes.deletedUser`(삭제된 사용자), `changes.created`, `changes.createdReload`, `changes.updated`, `changes.updatedReload`, `changes.unchanged`, `changes.retryUpload`(실패한 파일만 다시 올리기), `changes.err.titleRequired`(제목을 입력하세요.)·`titleTooLong`(제목은 120자까지 입력할 수 있습니다.)·`titleNewline`(제목은 한 줄로 입력하세요.)·`bodyRequired`(내용을 입력하세요.)·`bodyTooLong`(내용은 3,000자까지 입력할 수 있습니다.)·`tooMany`(첨부는 10개까지 올릴 수 있습니다.)·`tooLarge`({name}: 파일당 50MB까지 올릴 수 있습니다.)·`uploadFailed`({name}을(를) 올리지 못했습니다.)·`uploadPrepare`·`fileMissing`(올린 파일을 확인하지 못했습니다. 다시 올려 주세요.)·`conflict`·`requestReused`·`saveFailed`(저장하지 못했습니다. 다시 시도해 주세요.)·`linkFailed`(파일 링크를 만들지 못했습니다.)·`badCursor`. 그 밖의 안내 문구는 두지 않는다.

- [x] **Step 1: 실패하는 테스트**(`// @vitest-environment jsdom`, password-reset-screens 테스트의 createRoot·act·vi.mock 꼴, 액션은 mock):
  - `tests/ui/changes-view.test.tsx`: 제목·본문(줄바꿈 포함, `<script>` 문자열이 텍스트로) 표시; 수정 이력 없는 글은 「최종 수정」 없음, 있는 글은 둘 다; `createdByName: null` → 「삭제된 사용자」; `canWrite=false` 면 「등록」·「수정」 버튼 없음; 빈 목록·빈 검색 결과 문구 구분; `initial.ok=false` → 오류 알림(빈 상태 문구 아님); 검색 race — 첫 요청이 늦게 끝나도 마지막 검색어 결과만 남는다; `nextCursor` 없으면 「더 보기」 없음, 있으면 눌러 뒤에 붙인다; 등록 성공 후 재조회 실패 → 「등록했습니다. 목록을 다시 불러와 주세요.」; 취소하면 이전 검색어 유지; 이미지 `error` 이벤트 → 내려받기 링크로 바뀐다; 확대 창 닫으면 미리보기 버튼에 포커스.
  - `tests/ui/change-post-form.test.tsx`: 공백 제목으로 제출 → 오류 문구, 액션 미호출; 제출 두 번 클릭 → `createChangePost` 1회, 두 호출이 같은 `requestId`; 11번째 파일 → `tooMany` 문구; 50MB+1 파일 → 이름이 든 `tooLarge`; 업로드 1개 실패 → 저장 액션 미호출·실패 파일 이름·재시도 버튼, 재시도는 실패분만 `prepareChangeUpload`; 저장 실패 → 입력 유지; 수정 모드에서 기존 파일 「제거」 후 저장 → `keepFileIds` 에서 빠짐; `conflict` → 안내 문구·입력 유지; 본문 textarea 에서 Enter 가 제출하지 않는다.
- [x] **Step 2: 실패 확인** — `npx vitest run tests/ui/changes-view.test.tsx tests/ui/change-post-form.test.tsx` FAIL.
- [x] **Step 3: 구현** — 위 구조. 시안의 `<style>`·상단 바·가상 이름은 가져오지 않는다. `empty:hidden` 대신 조건부 렌더.
- [x] **Step 4: 통과 확인** — 위 두 파일 + `npx vitest run tests/css tests/ui tests/gates` + `npm run lint` + `npm run typecheck` PASS. 로컬 눈확인(과제 9 의 화면 점검 중 PC·360px 한 번)을 마친 시각을 기록.
- [x] **Step 5: 커밋** — `verify` 스킬 → 파일명 stage(Task 3 에서 미룬 `src/components/app/navIcons.ts` 가 있으면 함께) → 「변화관리 화면 — 포털 공통 머리·버튼·입력으로 목록에서 바로 읽고 같은 자리에서 쓴다」 + `Preview-checked: local … — 변화관리 메뉴(목록·등록·수정·첨부, PC·360px)`.

### Task 8: 사용자 매뉴얼·길잡이 힌트

**Files:**
- Create: `src/content/manual/13-changes.md`
- Modify: `src/content/manual/chapters.generated.json`·`chapters.generated.ts`·`hints.generated.json`(`npm run manual:build` 생성물), `src/content/manual/09-announcements.md`(screens `p.announcements` 의 notFor 에 `{ task: "워크스페이스 전체에 바뀐 기준 알리기", screen: ws.changes }` 한 줄), `tests/manual/hints.test.ts`(테스트 이름의 개수 문자열 27→28)

**Interfaces:**
- 머리말: `title: 변화관리`, `part: daily`, `audience: member`, `summary`(한 문장: 워크스페이스 전체가 같이 보는 표준용어·업무 절차·시스템 변경 소식을 읽고, 관리자가 제목과 내용으로 바로 게시하는 방법), `screens:` 하나 —
  `id: ws.changes`, `desc: 워크스페이스 전체가 함께 보는 표준용어·업무 규칙·시스템 변경 소식을 읽고 찾습니다`, `keywords: [변화관리, 변경 사항, 변경 공지, 표준용어, 업무 규칙, 프로세스 변경, 시스템 변경]`, `notFor: [{ task: "프로젝트 팀에만 공지하기", screen: p.announcements }, { task: "회의 결정 사항 보기", screen: ws.minutes }]`, `next: [ws.minutes]`, `tasks: [글 찾기, 글 등록하기, 글 고치기, 첨부 파일 보기와 내려받기]`, `tests:` 4개(예: `{ q: "바뀐 용어를 전 직원에게 알리려면", section: 글 등록하기 }`, `{ q: "지난달 바뀐 배포 절차 찾기", section: 글 찾기 }`, `{ q: "변화관리에 올린 글의 첨부를 바꾸고 싶어", section: 글 고치기 }`, `{ q: "변화관리 메뉴가 없어요", section: 자주 겪는 문제 }`). `terms` 는 두지 않는다(다른 장과 뜻 충돌 방지). guides 없음.
- 본문 절(## 제목 = tasks 와 같은 글자): 「변화관리 화면 열기」(워크스페이스 메뉴 → 회의록 아래), 「글 읽기」(제목·본문·첨부·작성/최종 수정, 시각은 워크스페이스 시간대, 최신 등록 순·20건·더 보기), 「글 찾기」, 「글 등록하기」(워크스페이스 관리자·플랫폼 관리자, 제목·내용만 필수, 첨부 10개·50MB, 등록 즉시 공개), 「글 고치기」(작성 정보 유지, 수정해도 순서 그대로, 동시 수정 안내), 「첨부 파일 보기와 내려받기」(PNG·JPEG·WebP·GIF 만 미리보기·확대), 「자주 겪는 문제」(메뉴가 없으면 플랫폼 관리자가 워크스페이스 설정의 허용 기능에서 「변화관리」를 켠다 — 기존 워크스페이스는 기본으로 꺼져 있다; 글 삭제 기능은 없다 — 고쳐서 바로잡는다).

- [x] **Step 1: 실패 확인** — `npx vitest run tests/manual tests/ai/hints-render.test.ts` → `ws.changes` 힌트 없음으로 FAIL(과제 3 에서 남겨 둔 두 건).
- [x] **Step 2: 장 작성** — 위 머리말·절. 화면 문구와 같은 말(「등록」「수정 저장」「이미지·파일 첨부」)을 쓴다.
- [x] **Step 3: 생성** — `npm run manual:build`.
- [x] **Step 4: 통과 확인** — `npx vitest run tests/manual tests/ai` PASS(`help-eval/llm.eval` 처럼 키가 필요한 평가는 기존처럼 건너뛰어지는지만 확인).
- [x] **Step 5: 커밋** — `git add src/content/manual/13-changes.md src/content/manual/09-announcements.md src/content/manual/chapters.generated.json src/content/manual/chapters.generated.ts src/content/manual/hints.generated.json tests/manual/hints.test.ts` → 「매뉴얼에 변화관리 장을 더하고 길잡이 화면 힌트에 ws.changes 를 싣는다」.

### Task 9: 통합 검증·화면 확인·체크리스트 갱신

**Files:**
- Modify: `docs/superpowers/plans/2026-12-20-change-management.md`(완료 항목 `- [x]`, 하지 않은 항목은 사유 한 줄), 이 계획서의 체크박스

- [x] **Step 1: 정적·단위** — `npm run lint` · `npm run typecheck` · `npm run test` · `npm run build` 모두 PASS(빌드의 prebuild kit 검사 포함).
- [x] **Step 2: DB** — `npm run db:reset`(0000~0065 재적용 PASS) → `npm run dev:bootstrap` → `npm run test:rls` 전체 PASS → `npm run settings:verify` PASS. 롤백 리허설: 데이터 없는 상태에서 `supabase/rollbacks/0065_change_posts_rollback.sql` 적용 → 0065 재적용(테스트 ⑦ 이 같은 것을 트랜잭션 안에서 보지만 한 번은 실제 DB 에서).
- [x] **Step 3: 화면(로컬 `npm run dev`, 실제 브라우저 — `D-Flow-backup/ui-check-kit` 의 임시 자료 만들기·지우기 순서)** — 워크스페이스 설정에서 「변화관리」 허용 뒤: 메뉴가 회의록 아래; 관리자로 제목·내용만 등록 → 맨 위·작성 정보만; 이미지(PNG)+PDF 첨부 등록 → 썸네일·확대·닫기 포커스 복귀·원본 내려받기·PDF 내려받기(원본 파일명); 수정에서 파일 하나 제거·하나 추가 → 작성 정보 유지·최종 수정 표시·순서 유지; 변경 없이 저장; 두 탭 동시 수정 → 충돌 안내; 11개·50MB 초과 거부; 검색(제목·본문·한글·특수문자 `%`·`,`) → 21번째 글도 검색됨·더 보기; 멤버 계정 → 등록·수정 버튼 없음; 다른 워크스페이스 계정 → `/w/<A>/changes` 404·서명 URL 직접 요청 실패. 데스크톱(1440)·360px 폭에서 가로 스크롤 없음·버튼 줄바꿈 정상. 확인 시각을 커밋 트레일러에 쓴다.
  — 결과(2026-12-20 14:05~14:13, 실제 Chrome): 모두 통과하되 **원본 파일명만 FAIL** — 한글 파일명이 `%EA%B3%B5…` 퍼센트 인코딩 이름으로 내려받아진다(바이트는 같음). 원인은 supabase-js 2.108 `createSignedUrl({ download })` 의 이중 인코딩(`URLSearchParams` 뒤 `encodeURI`)으로 회의록·이슈·산출물 첨부도 같다 — 과제 9 는 앱 코드를 고치지 않으므로 남은 일로 넘긴다. 상세는 `task-9-report.md`.
- [x] **Step 4: 체크리스트 갱신** — Codex 체크리스트의 각 항목을 실제 결과로 체크(예: 「빈 워크스페이스 삭제 검사에 글 유무」 → 0055 의 FK 훑기 + `platform.ws.remaining.changes`). 하지 않은 것(운영 적용·기존 워크스페이스 허용 켜기)은 「남은 일」로 적는다.
- [x] **Step 5: 커밋** — `git add docs/superpowers/plans/2026-12-20-change-management.md docs/superpowers/plans/2026-12-20-change-management-impl.md` → 「변화관리 개발 체크리스트를 검증 결과로 갱신한다」. 직접 띄운 로컬 Supabase 는 `npm run db:stop`. push 하지 않는다.
  — 전용 스택은 최종 리뷰가 쓰므로 이번에는 내리지 않았다(컨트롤러 지시, test:rls 가 통과하는 상태로 둠).

---

## 결정(설계가 열어 둔 곳)

- **기존 워크스페이스의 허용 목록에 자동으로 넣지 않는다.** 0020 은 `issue_analysis` 를 데이터 이관으로 넣었지만, 운영은 「마이그레이션 먼저, 코드 나중」이라 그 사이 옛 코드가 `modules.allowed` 의 모르는 id(`changes`)를 손상으로 읽고 모든 비core 모듈을 닫는다(`parseModuleList` fail-closed). 새 워크스페이스는 기본값으로 켜지고, 기존 워크스페이스는 플랫폼 관리자가 설정의 허용 기능에서 켠다(매뉴얼 「자주 겪는 문제」).
- **업로드는 service_role 이 발급한 서명 업로드 URL**(구현 중 바꿈 — 처음 계획은 세션 클라이언트 발급). `prepareChangeUpload` 가 `requireWorkspaceAdmin` → `requireModule({ workspaceId }, 'changes')` → 입력 검증(개수·크기, 기존 개수는 DB 값) 뒤에만 `adminFor` 로 `createSignedUploadUrl(key, { upsert: false })` 을 만들고, 토큰은 그 관리자 응답에만 실린다. 키는 서버가 정한다(원본 이름은 경로로 쓰지 않는다). 저장소 INSERT 정책(관리자·경로 재판정)은 2차 방어로 그대로 두고, 저장 때 RPC 가 `storage.objects` 의 존재·크기를 다시 본다.
- **새 글 재시도는 `prepareChangeUpload` 의 `isNew` 모드**로 한다 — 첫 준비가 준 새 글 id 를 그대로 넘기면 서버는 그 id 의 글이 아직 없을 때만 받고(있으면 거부) 실패한 파일만 다시 준비한다. 앞서 올렸다 버려진 객체는 연결 행이 없어 아무도 못 읽고 정리 잡이 24시간 뒤 지운다.
- **버전 충돌 사유 코드 `CHANGE_POST_VERSION_CONFLICT` 의 errcode 는 `P0001`** — 40001(serialization_failure)은 PostgREST 가 재시도 대상으로 보고 같은 호출을 되풀이해 게이트웨이 시간 초과까지 응답하지 않는다(0012 `SETTINGS_REVISION_CONFLICT` 와 같은 코드).
- **미리보기 URL 도 첨부(download)로 서명한다** — `<img>` 는 그대로 그리고, 주소를 직접 열면 저장된 Content-Type 과 무관하게 내려받는다. 저장 때 객체 Content-Type 은 바이트 검사(이미지)로 정하고 그 밖은 `application/octet-stream`.
- **작성·수정자 이름은 `adminFor({ workspaceId })` 로 읽는다**(읽기 전용, 이미 RLS 로 거른 그 쪽 글의 작성·수정자 id 만) — 세션 `profiles_read` 는 지금 워크스페이스를 함께 쓰는 계정만 보여 줘서 떠난 구성원·비소속 플랫폼 관리자의 이름이 빈칸이 된다. 계정이 지워져 id 가 null 이면 「삭제된 사용자」, 이름을 못 읽으면 빈 값(모름)으로 둔다.
- **시각 표기는 `YYYY-MM-DD HH:mm`**(시안의 `2026.12.18 09:30` 대신 BUG-20 단일 표기).
- **삭제 없음**, 첨부 순서 바꾸기 없음, 검색 인덱스(pg_trgm) 없음 — 워크스페이스당 글 수가 수천을 넘으면 그때 인덱스를 더한다.
