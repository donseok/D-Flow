-- 0065_change_posts.sql
-- 변화관리 — 워크스페이스 공통 게시판. 제목·내용(+선택 첨부)을 워크스페이스 관리자가 올리고 구성원 모두가 읽는다
-- (설계 docs/superpowers/specs/2026-12-20-change-management-design.md §4).
-- 왜:
--   · 특정 프로젝트에 매이지 않는 소식이라 공지(announcements — 프로젝트 단위)를 쓰지 못한다. 워크스페이스 열 하나로 스코프한다.
--   · 글과 첨부 목록은 한 트랜잭션으로 바뀌어야 한다(첨부 하나가 실패하면 글도 게시하지 않는다) — 쓰기는 RPC 1회 = 트랜잭션 1개.
--   · DEFINER RPC 라 RLS 가 빠진 자리다 — 액션 가드(requireWorkspaceAdmin)와 두 관문으로 행위자 등급(actor_is_workspace_admin)을 함수 안에서
--     다시 본다(보관된·없는 워크스페이스도 같은 거부). 세션은 표에 쓰지 못한다(쓰기 정책 없음, 권한은 SELECT 만).
--   · 두 번 누름·재전송은 요청 키(request_id, 워크스페이스 안에서 유일)로 같은 글을 돌려주고(replayed), 동시 수정은 버전 검사로 거부한다
--     (덮어쓰지 않는다). 첨부 크기는 클라이언트가 아니라 저장소가 적은 metadata.size 로 정한다.
--   · 첨부 객체는 저장 전에 먼저 올라간다 — 연결 행(change_post_files)이 없는 객체는 아무도 읽지 못하게 저장소 읽기 정책이 행을 요구한다
--     (취소·실패로 남은 객체는 정리 잡이 지운다). 수정에서 뺀 첨부의 객체는 RPC 가 지우지 않고 키(removed_keys)만 돌려준다 — 액션이 커밋 뒤 지운다.
-- 무엇:
--   ① 표 change_posts·change_post_files — 첨부는 (post_id, workspace_id) 복합 FK 로 글을 따라간다(다른 워크스페이스 글에 매달 수 없다).
--      첨부 표는 workspaces 를 직접 참조하지 않는다 — delete_empty_workspace(0055)의 FK 훑기가 change_posts 한 표만 센다(여러 열 FK 로
--      WORKSPACE_DELETE_UNKNOWN_REFERENCE 를 만들지 않는다). 계정 참조(작성·수정·업로드)는 SET NULL — 계정을 지워도 글과 날짜는 남는다.
--   ② 권한 — RLS 켬, 읽기 정책 둘(is_ws_member — 0056 의 보관 판정 포함). authenticated 는 SELECT 만, 쓰기는 service_role 만.
--      RLS 는 소속만 본다 — 모듈 스위치(changes)는 다른 모듈처럼 앱 관문(requireModule)이 닫는다.
--   ③ 버킷 change-files(비공개, 52,428,800바이트) + storage_ws 엔터티 목록에 change-files 추가(0007 본문 그대로) + 저장소 정책 둘
--      (업로드 = 워크스페이스 관리자의 '_' 경로, 읽기 = 구성원 + 연결 행이 있는 객체). 삭제 정책은 없다(지우기는 service_role).
--   ④ RPC create_change_post·update_change_post — DEFINER·service_role 전용. 순서: 인자 모양 → 텍스트 규칙 → 등급 → 격리 수준 → 잠금 →
--      (재전송·버전·무변경 판정) → 첨부 검사 → 쓰기. 첨부 모양·검사는 내부 함수 둘(change_post_files_shape_ok·change_post_files_check)이 맡는다.
--   ⑤ 사후검사 CHANGE_POSTS_POSTCHECK.
-- 사유 코드(앱이 문구로 바꾼다):
--   CHANGE_INPUT_INVALID(22023 — null 인자·jsonb 모양·keep 중복) · CHANGE_TITLE_INVALID·CHANGE_BODY_INVALID(22023) ·
--   CHANGE_ACTOR_FORBIDDEN(42501 — 없는·보관된 워크스페이스 포함) · CHANGE_ISOLATION(25001 — read committed 가 아님) ·
--   CHANGE_FILES_TOO_MANY(22023 — 기존 포함 10개 초과) · CHANGE_FILE_PATH_INVALID(22023) · CHANGE_FILE_TOO_LARGE(22023) ·
--   CHANGE_FILE_NOT_UPLOADED(P0002 — 객체 없음·크기를 못 읽음) · CHANGE_FILE_DUPLICATE(23505) · CHANGE_REQUEST_REUSED(23505) ·
--   CHANGE_POST_NOT_FOUND(P0002 — 다른 워크스페이스 글 포함) · CHANGE_FILE_NOT_FOUND(P0002 — keep id 가 그 글의 첨부가 아님) ·
--   CHANGE_POST_VERSION_CONFLICT(P0001 — 40001 이 아니다: PostgREST 는 40001(serialization_failure)을 재시도 대상으로 보고 같은 호출을 되풀이해
--   게이트웨이 시간 초과까지 응답하지 않는다. 0012 SETTINGS_REVISION_CONFLICT 와 같은 코드).
-- 프로젝트 삭제(0058): 두 표는 projects 를 참조하지 않는다 — project_delete_unknown_references() 는 그대로 null 이다(사후검사가 확인한다).
-- 데이터: 적용만으로 바뀌는 행은 없다(새 표는 비어 있고, 버킷 하나가 생긴다).
-- 롤백: supabase/rollbacks/*_change_posts_rollback.sql(글이나 change-files 객체가 하나라도 있으면 멈춘다).

begin;

-- ① 표 ----------------------------------------------------------------------------------------------------------------
create table public.change_posts (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  title text not null,
  body text not null,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz,
  updated_by uuid references auth.users(id) on delete set null,
  version integer not null default 1,
  request_id uuid not null,
  constraint change_posts_id_ws_key unique (id, workspace_id),
  constraint change_posts_request_key unique (workspace_id, request_id),
  constraint change_posts_title_check check (char_length(title) between 1 and 120 and title !~ '[\r\n]' and btrim(title) <> ''),
  constraint change_posts_body_check check (char_length(body) between 1 and 3000 and btrim(body, E' \t\r\n') <> ''),
  constraint change_posts_version_check check (version >= 1),
  constraint change_posts_updated_check check (updated_at is not null or updated_by is null)
);
-- 목록(최신 등록순 — created_at desc, id desc 커서)
create index change_posts_ws_created_idx on public.change_posts (workspace_id, created_at desc, id desc);

create table public.change_post_files (
  id uuid primary key,
  workspace_id uuid not null,
  post_id uuid not null,
  original_name text not null constraint change_post_files_name_check
    check (char_length(original_name) between 1 and 255 and original_name !~ '[[:cntrl:]]'),
  object_key text not null constraint change_post_files_object_key_key unique,
  mime text not null constraint change_post_files_mime_check check (char_length(mime) between 1 and 255),
  byte_size bigint not null constraint change_post_files_size_check check (byte_size between 0 and 52428800),
  position integer not null constraint change_post_files_position_check check (position between 0 and 9),
  uploaded_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  constraint change_post_files_post_fk foreign key (post_id, workspace_id)
    references public.change_posts(id, workspace_id) on delete cascade
);
create index change_post_files_post_idx on public.change_post_files (post_id, position);

-- ② 권한·정책 — 기본 권한이 새 표에 준 세션 권한을 걷고 authenticated 에 SELECT 만 다시 준다 ------------------------------------
revoke all on public.change_posts, public.change_post_files from public, anon, authenticated;
grant all on public.change_posts, public.change_post_files to service_role;
grant select on public.change_posts, public.change_post_files to authenticated;
alter table public.change_posts enable row level security;
alter table public.change_post_files enable row level security;
create policy change_posts_ws_read on public.change_posts for select to authenticated
  using (public.is_ws_member(workspace_id));
create policy change_post_files_ws_read on public.change_post_files for select to authenticated
  using (public.is_ws_member(workspace_id));

-- ③ 저장소 -------------------------------------------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('change-files', 'change-files', false, 52428800, null)
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit;

-- 0007 본문 그대로 — 엔터티 목록에 change-files 만 더한다(경로 규약 ws/<wid>/p/<pid|_>/<entity>/<id>/<file>, storagePath.ts 와 짝).
-- 다른 마이그레이션은 이 함수를 다시 정의하지 않았다(0007 이 유일한 원문 — 롤백이 그 원문으로 되돌린다). 실행권은 create or replace 가 유지한다
create or replace function public.storage_ws(p_name text) returns uuid
language sql immutable set search_path = '' as $$
  select case when array_length(string_to_array(p_name, '/'), 1) = 7
               and split_part(p_name, '/', 1) = 'ws' and split_part(p_name, '/', 3) = 'p'
               and (split_part(p_name, '/', 4) = '_' or public.uuid_or_null(split_part(p_name, '/', 4)) is not null)
               and split_part(p_name, '/', 5) in ('minutes', 'minute-files', 'deliverables', 'issue-attachments', 'change-files')
               and public.uuid_or_null(split_part(p_name, '/', 6)) is not null
               and char_length(split_part(p_name, '/', 7)) between 1 and 200
              then public.uuid_or_null(split_part(p_name, '/', 2)) end
$$;

-- 업로드 — 워크스페이스 관리자(플랫폼 관리자 포함)만, 프로젝트 없는 '_' 경로의 change-files 엔터티에만
create policy "change-files insert" on storage.objects for insert to authenticated with check (
  bucket_id = 'change-files' and public.storage_ws(name) is not null
  and split_part(name, '/', 4) = '_' and split_part(name, '/', 5) = 'change-files'
  and public.is_ws_admin(public.storage_ws(name))
);
-- 읽기 — 구성원 + 그 워크스페이스의 첨부 행이 있는 객체만. 연결 전(업로드 뒤 저장 전·실패·취소)의 객체는 올린 관리자도 읽지 못한다
create policy "change-files read" on storage.objects for select to authenticated using (
  bucket_id = 'change-files' and public.storage_ws(name) is not null and public.is_ws_member(public.storage_ws(name))
  and exists (select 1 from public.change_post_files f
               where f.object_key = objects.name and f.workspace_id = public.storage_ws(objects.name))
);

-- ④ 내부 함수 둘 + RPC 둘 ------------------------------------------------------------------------------------------------
-- 첨부 배열의 모양 — 배열, 원소는 객체, id(uuid 꼴 문자열)·object_key(1~1024자)·original_name(1~255자, 제어 문자 없음 — 표 검사와 같다)·
-- mime(1~255자). 표 검사 제약에 닿기 전에 22023 으로 거부하려고 같은 판정을 먼저 한다. null 이면 false
create function public.change_post_files_shape_ok(p_files jsonb) returns boolean
language sql immutable set search_path to '' as $$
  select case when pg_catalog.jsonb_typeof(p_files) = 'array' then not exists (
    select 1 from pg_catalog.jsonb_array_elements(p_files) e
     where not coalesce(
       pg_catalog.jsonb_typeof(e) = 'object'
       and pg_catalog.jsonb_typeof(e -> 'id') = 'string'
       and (e ->> 'id') ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
       and pg_catalog.jsonb_typeof(e -> 'object_key') = 'string'
       and pg_catalog.char_length(e ->> 'object_key') between 1 and 1024
       and pg_catalog.jsonb_typeof(e -> 'original_name') = 'string'
       and pg_catalog.char_length(e ->> 'original_name') between 1 and 255
       and (e ->> 'original_name') !~ '[[:cntrl:]]'
       and pg_catalog.jsonb_typeof(e -> 'mime') = 'string'
       and pg_catalog.char_length(e ->> 'mime') between 1 and 255, false))
  else false end
$$;

-- 새 첨부 검사(모양은 통과한 배열) — 통과하면 저장할 값(크기는 저장소 metadata.size)을 배열 순서(o_ord 0부터)로 돌려준다.
-- 순서: 개수(기존 p_kept 포함 10개) → 요청 안 중복(id·키) → 같은 워크스페이스에서 이미 쓰인 id·키(중복) → 경로(정확히 이 워크스페이스·이 글·
-- 이 파일 id 접두, storage_ws 가 이 워크스페이스) → 전역 중복(마지막 그물) → 업로드 여부·크기.
-- 다른 워크스페이스의 키는 경로에서 거부된다 — 그쪽 키가 쓰였는지를 중복 사유로 드러내지 않는다
create function public.change_post_files_check(p_workspace_id uuid, p_post_id uuid, p_files jsonb, p_kept integer)
returns table (o_id uuid, o_key text, o_name text, o_mime text, o_size bigint, o_ord integer)
language plpgsql stable set search_path to '' as $$
declare
  v_n integer := pg_catalog.jsonb_array_length(p_files);
  v_i integer;
  v_e jsonb;
  v_id uuid;
  v_key text;
  v_size text;
begin
  if v_n + p_kept > 10 then
    raise exception using errcode = '22023', message = 'CHANGE_FILES_TOO_MANY';
  end if;
  if (select pg_catalog.count(distinct pg_catalog.lower(e ->> 'id')) from pg_catalog.jsonb_array_elements(p_files) e) < v_n
     or (select pg_catalog.count(distinct e ->> 'object_key') from pg_catalog.jsonb_array_elements(p_files) e) < v_n then
    raise exception using errcode = '23505', message = 'CHANGE_FILE_DUPLICATE';
  end if;
  for v_i in 0 .. v_n - 1 loop
    v_e := p_files -> v_i;
    v_id := (v_e ->> 'id')::uuid;
    v_key := v_e ->> 'object_key';
    if exists (select 1 from public.change_post_files f
                where f.workspace_id = p_workspace_id and (f.id = v_id or f.object_key = v_key)) then
      raise exception using errcode = '23505', message = 'CHANGE_FILE_DUPLICATE';
    end if;
    if not pg_catalog.starts_with(v_key, 'ws/' || p_workspace_id::text || '/p/_/change-files/' || p_post_id::text || '/' || v_id::text || '-')
       or public.storage_ws(v_key) is distinct from p_workspace_id then
      raise exception using errcode = '22023', message = 'CHANGE_FILE_PATH_INVALID';
    end if;
    -- 전역 검사(워크스페이스 조건 없음) — 다른 워크스페이스의 첨부 id 와 겹쳐도 중복으로 답한다. 받아들이는 이유: 키는 위 경로 검사로 이 워크스페이스·
    -- 이 글 아래로 묶여 남의 키와 같을 수 없다. 첨부 id 는 호출자가 고를 수 있다(액션이 클라이언트가 준 글 id 를 받고, 관리자는 키 안의 파일 id 도
    -- 정할 수 있다) — 그러나 이 RPC 를 부를 수 있는 것은 그 워크스페이스의 관리자뿐이고, 남의 워크스페이스 UUID 는 밖에서 알 길이 없다.
    -- 남는 신호는 짐작한 UUID 에 대한 CHANGE_FILE_DUPLICATE 하나뿐이다.
    -- 여기서 막지 않으면 PK·유일 제약이 날 23505 를 사유 코드로 바꾸는 마지막 그물이다
    if exists (select 1 from public.change_post_files f where f.id = v_id or f.object_key = v_key) then
      raise exception using errcode = '23505', message = 'CHANGE_FILE_DUPLICATE';
    end if;
    select o.metadata ->> 'size' into v_size from storage.objects o where o.bucket_id = 'change-files' and o.name = v_key;
    if not found or v_size is null or v_size !~ '^[0-9]{1,18}$' then
      raise exception using errcode = 'P0002', message = 'CHANGE_FILE_NOT_UPLOADED';
    end if;
    if v_size::bigint > 52428800 then
      raise exception using errcode = '22023', message = 'CHANGE_FILE_TOO_LARGE';
    end if;
    o_id := v_id; o_key := v_key; o_name := v_e ->> 'original_name'; o_mime := v_e ->> 'mime'; o_size := v_size::bigint; o_ord := v_i;
    return next;
  end loop;
end
$$;

-- 등록 — 반환 { status: 'created'|'replayed', id, version }. p_files 원소 { id, object_key, original_name, mime }
create function public.create_change_post(
  p_actor uuid, p_workspace_id uuid, p_post_id uuid, p_request_id uuid, p_title text, p_body text, p_files jsonb
) returns jsonb
language plpgsql security definer set search_path to '' set lock_timeout to '15s' as $$
declare
  -- JS String.prototype.trim() 의 공백 집합(0013·0060·0061 과 같다) — 앱은 trim 한 값을 보내고, 공백만인 값은 여기서도 거부한다
  v_space constant text := E'\t\n\x0B\f\r ' || U&'\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF';
  v_existing record;
  v_checked jsonb;
begin
  -- 1. 인자 모양(잠금·조회보다 먼저)
  if p_actor is null or p_workspace_id is null or p_post_id is null or p_request_id is null or p_title is null or p_body is null
     or not public.change_post_files_shape_ok(p_files) then
    raise exception using errcode = '22023', message = 'CHANGE_INPUT_INVALID';
  end if;
  -- 2. 텍스트 규칙(표 검사와 같은 판정 + JS trim 공백 집합)
  if pg_catalog.char_length(p_title) not between 1 and 120 or p_title ~ '[\r\n]' or pg_catalog.btrim(p_title, v_space) = '' then
    raise exception using errcode = '22023', message = 'CHANGE_TITLE_INVALID';
  end if;
  if pg_catalog.char_length(p_body) not between 1 and 3000 or pg_catalog.btrim(p_body, v_space) = '' then
    raise exception using errcode = '22023', message = 'CHANGE_BODY_INVALID';
  end if;
  -- 3. 등급(DEFINER 라 RLS 가 빠진 자리 — 액션 가드 requireWorkspaceAdmin 과 두 관문). 보관된 워크스페이스는 등급 판정이 거부한다(0056).
  --    없는 워크스페이스도 같은 거부다 — actor_is_workspace_admin 은 플랫폼 관리자면 워크스페이스가 있는지 보지 않아 따로 본다
  if not exists (select 1 from public.workspaces w where w.id = p_workspace_id)
     or not public.actor_is_workspace_admin(p_actor, p_workspace_id) then
    raise exception using errcode = '42501', message = 'CHANGE_ACTOR_FORBIDDEN';
  end if;
  -- 격리 수준 규칙(H2 ③): 잠금 뒤 같은 요청 키의 행을 읽어 판정하므로 read committed 가 아니면 거절한다
  if pg_catalog.current_setting('transaction_isolation') is distinct from 'read committed' then
    raise exception using errcode = '25001', message = 'CHANGE_ISOLATION';
  end if;

  -- 4. 같은 요청 키를 한 줄로 세운다 → 재전송 판정
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('change-post:' || p_workspace_id::text || ':' || p_request_id::text, 0));
  select p.id, p.title, p.body, p.version into v_existing
    from public.change_posts p where p.workspace_id = p_workspace_id and p.request_id = p_request_id;
  if found then
    if v_existing.id = p_post_id and v_existing.title = p_title and v_existing.body = p_body then
      return pg_catalog.jsonb_build_object('status', 'replayed', 'id', v_existing.id, 'version', v_existing.version);
    end if;
    raise exception using errcode = '23505', message = 'CHANGE_REQUEST_REUSED';
  end if;
  -- 전역 검사(워크스페이스 조건 없음) — 다른 워크스페이스의 글 id 와 겹쳐도 재사용으로 답한다. 받아들이는 이유: 글 id 는 호출자가 고를 수 있지만
  -- (createChangePost·prepareChangeUpload(isNew) 가 클라이언트가 준 글 id 를 받는다) 이 RPC 를 부를 수 있는 것은 그 워크스페이스의 관리자뿐이고,
  -- 남의 워크스페이스 UUID 는 밖에서 알 길이 없다. 남는 신호는 짐작한 UUID 에 대한 CHANGE_REQUEST_REUSED 하나뿐이다. 글 id 는 표 전체에서 PK 라 어차피 겹칠 수 없다
  if exists (select 1 from public.change_posts p where p.id = p_post_id) then
    raise exception using errcode = '23505', message = 'CHANGE_REQUEST_REUSED';
  end if;

  -- 5. 첨부 검사(쓰기 없음)
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(c) order by c.o_ord), '[]'::jsonb) into v_checked
    from public.change_post_files_check(p_workspace_id, p_post_id, p_files, 0) c;

  -- 6. 쓰기 — 작성자·작성일시는 여기서 정하고 수정 칸은 비운다. 같은 글 id 의 동시 등록(다른 요청 키)은 PK 가 막는다 → 재사용 사유로
  begin
    insert into public.change_posts (id, workspace_id, title, body, created_by, request_id)
    values (p_post_id, p_workspace_id, p_title, p_body, p_actor, p_request_id);
  exception when unique_violation then
    raise exception using errcode = '23505', message = 'CHANGE_REQUEST_REUSED';
  end;
  insert into public.change_post_files (id, workspace_id, post_id, original_name, object_key, mime, byte_size, position, uploaded_by)
  select x.o_id, p_workspace_id, p_post_id, x.o_name, x.o_key, x.o_mime, x.o_size, x.o_ord, p_actor
    from pg_catalog.jsonb_to_recordset(v_checked) as x(o_id uuid, o_key text, o_name text, o_mime text, o_size bigint, o_ord integer);
  return pg_catalog.jsonb_build_object('status', 'created', 'id', p_post_id, 'version', 1);
end
$$;

-- 수정 — 반환 { status: 'updated'|'unchanged'|'replayed', id, version, removed_keys }. p_keep_file_ids 는 남길 기존 첨부(나머지는 뺀다),
-- p_new_files 는 새 첨부(create 와 같은 원소). 순서는 남긴 첨부의 기존 순서 + 새 첨부의 배열 순서로 0..n-1 을 다시 매긴다
create function public.update_change_post(
  p_actor uuid, p_workspace_id uuid, p_post_id uuid, p_expected_version integer, p_title text, p_body text,
  p_keep_file_ids uuid[], p_new_files jsonb
) returns jsonb
language plpgsql security definer set search_path to '' set lock_timeout to '15s' as $$
declare
  v_space constant text := E'\t\n\x0B\f\r ' || U&'\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF';
  v_post record;
  v_current uuid[];
  v_requested uuid[];
  v_checked jsonb;
  v_removed text[];
  v_kept integer := coalesce(pg_catalog.cardinality(p_keep_file_ids), 0);
  v_version integer;
begin
  -- 1. 인자 모양 — keep 은 null 원소·중복 없이
  if p_actor is null or p_workspace_id is null or p_post_id is null or p_expected_version is null or p_expected_version < 1
     or p_title is null or p_body is null or p_keep_file_ids is null or pg_catalog.array_position(p_keep_file_ids, null) is not null
     or (select pg_catalog.count(distinct k) from pg_catalog.unnest(p_keep_file_ids) k) <> v_kept
     or not public.change_post_files_shape_ok(p_new_files) then
    raise exception using errcode = '22023', message = 'CHANGE_INPUT_INVALID';
  end if;
  -- 2. 텍스트 규칙(create 와 같다)
  if pg_catalog.char_length(p_title) not between 1 and 120 or p_title ~ '[\r\n]' or pg_catalog.btrim(p_title, v_space) = '' then
    raise exception using errcode = '22023', message = 'CHANGE_TITLE_INVALID';
  end if;
  if pg_catalog.char_length(p_body) not between 1 and 3000 or pg_catalog.btrim(p_body, v_space) = '' then
    raise exception using errcode = '22023', message = 'CHANGE_BODY_INVALID';
  end if;
  -- 3. 등급(create 와 같다)
  if not exists (select 1 from public.workspaces w where w.id = p_workspace_id)
     or not public.actor_is_workspace_admin(p_actor, p_workspace_id) then
    raise exception using errcode = '42501', message = 'CHANGE_ACTOR_FORBIDDEN';
  end if;
  -- 격리 수준 규칙(H2 ③): 글 행을 잠근 뒤 그 첨부 목록을 읽어 판정한다
  if pg_catalog.current_setting('transaction_isolation') is distinct from 'read committed' then
    raise exception using errcode = '25001', message = 'CHANGE_ISOLATION';
  end if;

  -- 4. 글 잠금 — 이 워크스페이스의 글만(다른 워크스페이스 글은 잠그지도, 있다고 알리지도 않는다)
  select p.title, p.body, p.version, p.updated_by into v_post
    from public.change_posts p where p.id = p_post_id and p.workspace_id = p_workspace_id
     for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'CHANGE_POST_NOT_FOUND';
  end if;
  select coalesce(pg_catalog.array_agg(f.id order by f.position, f.id), '{}') into v_current
    from public.change_post_files f where f.post_id = p_post_id;
  if not (p_keep_file_ids <@ v_current) then
    raise exception using errcode = 'P0002', message = 'CHANGE_FILE_NOT_FOUND';
  end if;
  v_requested := p_keep_file_ids || array(select (e ->> 'id')::uuid from pg_catalog.jsonb_array_elements(p_new_files) e);

  -- 5. 재전송 — 바로 앞 버전에서 같은 행위자가 같은 결과를 이미 만들었다(응답을 못 받은 재시도)
  if v_post.version = p_expected_version + 1 and v_post.updated_by = p_actor
     and v_post.title = p_title and v_post.body = p_body and v_current <@ v_requested and v_requested <@ v_current then
    return pg_catalog.jsonb_build_object('status', 'replayed', 'id', p_post_id, 'version', v_post.version, 'removed_keys', '[]'::jsonb);
  end if;
  -- 6. 버전 — 그 사이 다른 수정이 있었다(덮어쓰지 않는다)
  if v_post.version <> p_expected_version then
    raise exception using errcode = 'P0001', message = 'CHANGE_POST_VERSION_CONFLICT';
  end if;
  -- 7. 무변경 — 아무것도 쓰지 않는다(수정자·수정일시·버전 그대로)
  if v_post.title = p_title and v_post.body = p_body and pg_catalog.jsonb_array_length(p_new_files) = 0
     and v_current <@ p_keep_file_ids then
    return pg_catalog.jsonb_build_object('status', 'unchanged', 'id', p_post_id, 'version', v_post.version, 'removed_keys', '[]'::jsonb);
  end if;

  -- 8. 새 첨부 검사(쓰기 없음) — 뺄 첨부의 id·키를 다시 쓰는 것도 중복이다
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(c) order by c.o_ord), '[]'::jsonb) into v_checked
    from public.change_post_files_check(p_workspace_id, p_post_id, p_new_files, v_kept) c;

  -- 9. 쓰기 — 뺀 첨부 삭제(키를 돌려준다 — 객체는 액션이 커밋 뒤 지운다) → 남은 첨부 순서 0..k-1 → 새 첨부 k.. → 글(작성 칸은 그대로)
  with d as (
    delete from public.change_post_files f
     where f.post_id = p_post_id and not (f.id = any (p_keep_file_ids))
    returning f.object_key, f.position, f.id
  )
  select coalesce(pg_catalog.array_agg(d.object_key order by d.position, d.id), '{}') into v_removed from d;
  update public.change_post_files f set position = r.rn - 1
    from (select g.id, pg_catalog.row_number() over (order by g.position, g.id) as rn
            from public.change_post_files g where g.post_id = p_post_id) r
   where f.id = r.id and f.position <> r.rn - 1;
  insert into public.change_post_files (id, workspace_id, post_id, original_name, object_key, mime, byte_size, position, uploaded_by)
  select x.o_id, p_workspace_id, p_post_id, x.o_name, x.o_key, x.o_mime, x.o_size, v_kept + x.o_ord, p_actor
    from pg_catalog.jsonb_to_recordset(v_checked) as x(o_id uuid, o_key text, o_name text, o_mime text, o_size bigint, o_ord integer);
  update public.change_posts p
     set title = p_title, body = p_body, updated_at = pg_catalog.now(), updated_by = p_actor, version = p.version + 1
   where p.id = p_post_id
  returning p.version into v_version;
  return pg_catalog.jsonb_build_object('status', 'updated', 'id', p_post_id, 'version', v_version, 'removed_keys', pg_catalog.to_jsonb(v_removed));
end
$$;

-- 실행권 — RPC 둘은 service_role 만. 내부 함수 둘은 아무에게도 주지 않는다(DEFINER RPC 가 소유자 권한으로 부른다)
revoke all on function public.change_post_files_shape_ok(jsonb), public.change_post_files_check(uuid, uuid, jsonb, integer)
  from public, anon, authenticated, service_role;
revoke all on function public.create_change_post(uuid, uuid, uuid, uuid, text, text, jsonb),
  public.update_change_post(uuid, uuid, uuid, integer, text, text, uuid[], jsonb) from public, anon, authenticated;
grant execute on function public.create_change_post(uuid, uuid, uuid, uuid, text, text, jsonb),
  public.update_change_post(uuid, uuid, uuid, integer, text, text, uuid[], jsonb) to service_role;

-- ⑤ 사후검사 CHANGE_POSTS_POSTCHECK — 카탈로그·순수 함수만 본다(행을 보지 않는다) --------------------------------------------------
do $$
declare
  v text;
  v_ws constant text := 'ws/00000000-0000-4000-8000-000000000001';
  v_id constant text := '00000000-0000-4000-8000-000000000002';
  v_fn text;
begin
  -- 버킷 — 있고 비공개
  if not exists (select 1 from storage.buckets b where b.id = 'change-files' and not b.public and b.file_size_limit = 52428800) then
    raise exception 'CHANGE_POSTS_POSTCHECK: change-files 버킷이 없거나 공개이거나 상한이 다르다';
  end if;
  -- storage_ws — 옛 네 엔터티와 change-files 는 받고, 모르는 엔터티는 null
  if public.storage_ws(v_ws || '/p/_/minutes/' || v_id || '/a') is null
     or public.storage_ws(v_ws || '/p/_/minute-files/' || v_id || '/a') is null
     or public.storage_ws(v_ws || '/p/' || v_id || '/deliverables/' || v_id || '/a') is null
     or public.storage_ws(v_ws || '/p/' || v_id || '/issue-attachments/' || v_id || '/a') is null
     or public.storage_ws(v_ws || '/p/_/change-files/' || v_id || '/' || v_id || '-a.png') is null
     or public.storage_ws(v_ws || '/p/_/other/' || v_id || '/a') is not null then
    raise exception 'CHANGE_POSTS_POSTCHECK: storage_ws 의 엔터티 판정이 어긋났다';
  end if;
  -- 두 표는 RLS 를 켰고, 세션 권한은 authenticated 의 SELECT 하나뿐(열 단위 포함)
  foreach v in array array['public.change_posts', 'public.change_post_files'] loop
    if not (select c.relrowsecurity from pg_class c where c.oid = v::regclass) then
      raise exception 'CHANGE_POSTS_POSTCHECK: % 의 RLS 가 꺼져 있다', v;
    end if;
    if not has_table_privilege('authenticated', v, 'SELECT')
       or has_table_privilege('authenticated', v, 'INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN')
       or has_any_column_privilege('authenticated', v, 'INSERT, UPDATE, REFERENCES')
       or has_table_privilege('anon', v, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN')
       or has_any_column_privilege('anon', v, 'SELECT, INSERT, UPDATE, REFERENCES') then
      raise exception 'CHANGE_POSTS_POSTCHECK: % 의 세션 권한이 authenticated 의 SELECT 하나가 아니다', v;
    end if;
  end loop;
  -- RPC 둘은 service_role 전용 DEFINER·빈 search_path, 내부 함수는 세션이 부를 수 없다
  foreach v_fn in array array['public.create_change_post(uuid, uuid, uuid, uuid, text, text, jsonb)',
                              'public.update_change_post(uuid, uuid, uuid, integer, text, text, uuid[], jsonb)'] loop
    if has_function_privilege('anon', v_fn, 'EXECUTE') or has_function_privilege('authenticated', v_fn, 'EXECUTE')
       or not has_function_privilege('service_role', v_fn, 'EXECUTE') then
      raise exception 'CHANGE_POSTS_POSTCHECK: % 의 실행권이 어긋났다(anon·authenticated 불가·service_role 가능이어야 한다)', v_fn;
    end if;
    if not exists (select 1 from pg_proc p where p.oid = v_fn::regprocedure
                    and p.prosecdef and coalesce(p.proconfig, '{}') @> array['search_path=""']) then
      raise exception 'CHANGE_POSTS_POSTCHECK: % 가 DEFINER·빈 search_path 가 아니다', v_fn;
    end if;
    select p.prosrc into v from pg_proc p where p.oid = v_fn::regprocedure;
    if position('if pg_catalog.current_setting(''transaction_isolation'') is distinct from ''read committed'' then' in v) = 0 then
      raise exception 'CHANGE_POSTS_POSTCHECK: % 에 격리 수준 검사가 없다', v_fn;
    end if;
  end loop;
  foreach v_fn in array array['public.change_post_files_shape_ok(jsonb)', 'public.change_post_files_check(uuid, uuid, jsonb, integer)'] loop
    if has_function_privilege('anon', v_fn, 'EXECUTE') or has_function_privilege('authenticated', v_fn, 'EXECUTE') then
      raise exception 'CHANGE_POSTS_POSTCHECK: 내부 함수 % 를 세션이 부를 수 있다', v_fn;
    end if;
  end loop;
  -- 저장소 정책은 업로드·읽기 둘뿐(삭제·수정 정책 없음)
  select string_agg(pp.policyname || ':' || pp.cmd, ', ' order by pp.policyname) into v
    from pg_policies pp where pp.schemaname = 'storage' and pp.tablename = 'objects' and pp.policyname like 'change-files%';
  if v is distinct from 'change-files insert:INSERT, change-files read:SELECT' then
    raise exception 'CHANGE_POSTS_POSTCHECK: change-files 저장소 정책이 어긋났다: %', v;
  end if;
  -- 프로젝트 삭제(0058)가 모르는 참조·삭제 트리거가 생기지 않았다
  v := public.project_delete_unknown_references();
  if v is not null then raise exception 'CHANGE_POSTS_POSTCHECK: delete_project 가 모르는 참조·삭제 트리거가 생겼다: %', v; end if;
  -- 빈 워크스페이스 삭제(0055)의 FK 훑기는 한 열짜리 FK 만 센다 — 새 표가 workspaces 를 여러 열로 가리키지 않는다
  if exists (select 1 from pg_constraint c where c.contype = 'f' and c.confrelid = 'public.workspaces'::regclass
              and c.conrelid in ('public.change_posts'::regclass, 'public.change_post_files'::regclass)
              and cardinality(c.conkey) <> 1) then
    raise exception 'CHANGE_POSTS_POSTCHECK: workspaces 를 여러 열로 가리키는 FK 가 생겼다';
  end if;
end $$;

commit;
