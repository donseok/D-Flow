-- 0067_change_posts_project_scope.sql
-- 변화관리 — 워크스페이스 공통 게시판(0065)을 프로젝트 단위 게시판으로 전환한다.
-- 왜:
--   · 사용자 요청: 변화관리 메뉴를 각 프로젝트별로 보여 주고 작성할 수 있게 한다(공지와 같은 프로젝트 스코프).
--   · 글과 첨부가 project_id 를 갖는다 — 다른 프로젝트의 글·첨부를 읽거나 끼워 넣을 수 없고(RLS·복합 FK·경로 검사),
--     프로젝트 삭제(0058) 때 캐스케이드로 함께 사라지며 요약(project_delete_summary)과 저장소 정리 대상(delete_project referenced)에 들어간다.
--   · 쓰기 권한: 등록은 프로젝트 멤버 이상(멤버·프로젝트 관리자·워크스페이스/플랫폼 관리자 — actor_is_project_member, 조회 전용 제외),
--     수정·삭제는 프로젝트 멤버 이상이면서 **작성자 본인만**(created_by = p_actor, 다른 관리자 포함 타인 불가).
--     읽기는 프로젝트 열람 권한(can_read_project — 보관된 워크스페이스는 0056 이 닫는다).
--   · 저장 경로는 ws/<wid>/p/<pid>/change-files/<postId>/<fileId>-<이름> (p/_ 경로는 업로드 정책에서 거부).
-- 무엇:
--   ⓪ 선행 검사 — 기존 글이나 '_' 경로의 change-files 객체가 하나라도 있으면 CHANGE_POSTS_NOT_EMPTY(23514) 로 멈춘다
--      (어느 프로젝트 글인지 임의로 추측해 옮기거나 지우지 않는다).
--   ① 표 변경 — change_posts·change_post_files 에 project_id not null 추가.
--      change_posts 는 기존 단일 열 FK(workspace_id → workspaces, delete_empty_workspace 0055 훑기 유지)를 두고
--      복합 FK (project_id, workspace_id) → projects(id, workspace_id) on delete cascade 를 더한다(0003 projects_id_ws_uidx).
--      요청 키 유일 제약과 목록 인덱스는 (project_id, ...) 기준으로 바꾼다.
--      change_post_files 는 복합 FK (post_id, workspace_id, project_id) → change_posts(id, workspace_id, project_id) on delete cascade.
--   ② RLS 읽기 정책 교체 — can_read_project(project_id). 권한(authenticated SELECT 전용·쓰기 정책 없음)은 그대로.
--   ③ 저장소 정책 교체 — change-files insert 는 p/<pid> + is_project_member + project_ws 일치, read 는 can_read_project + project_id 일치 연결 행.
--   ④ 내부 함수 둘(actor_is_project_member·change_post_files_check)과 DEFINER RPC 셋(create_change_post·update_change_post·delete_change_post)을
--      p_project_id 기준으로 교체·추가. workspace_id 는 projects 행에서 읽어 호출자의 (wid, pid) 불일치를 구조적으로 막는다.
--      수정·삭제는 잠금 뒤 created_by = p_actor 를 강제한다(작성자 본인 외 불가). 충돌 코드는 P0001(PostgREST 재시도 회피).
--   ⑤ 프로젝트 삭제(0058) 갱신 — project_delete_summary.removed 에 change_posts, delete_project.referenced 에 change-files 추가.
--      project_delete_unknown_references() 는 그대로 null(ON DELETE CASCADE).
--   ⑥ 사후검사 CHANGE_POSTS_PROJECT_POSTCHECK.
-- 사유 코드(0065 와 같은 집합):
--   CHANGE_POSTS_NOT_EMPTY(23514 — 기존 행 또는 '_' 객체 존재) · CHANGE_INPUT_INVALID · CHANGE_TITLE_INVALID · CHANGE_BODY_INVALID ·
--   CHANGE_ACTOR_FORBIDDEN(42501 — 없는 프로젝트·보관된 워크스페이스 포함) · CHANGE_ISOLATION(25001) ·
--   CHANGE_FILES_TOO_MANY · CHANGE_FILE_PATH_INVALID · CHANGE_FILE_TOO_LARGE · CHANGE_FILE_NOT_UPLOADED ·
--   CHANGE_FILE_DUPLICATE · CHANGE_REQUEST_REUSED · CHANGE_POST_NOT_FOUND · CHANGE_FILE_NOT_FOUND · CHANGE_POST_VERSION_CONFLICT(P0001).
-- 롤백: supabase/rollbacks/0067_change_posts_project_scope_rollback.sql(글이나 프로젝트 경로 객체가 있으면 멈춘다).

begin;

-- ⓪ 선행 검사 — 임의 귀속·삭제 방지(fail-closed)
do $$
declare
  v_posts bigint;
  v_objects bigint;
begin
  select count(*) into v_posts from public.change_posts;
  select count(*) into v_objects from storage.objects o
   where o.bucket_id = 'change-files' and split_part(o.name, '/', 4) = '_';
  if v_posts > 0 or v_objects > 0 then
    raise exception using errcode = '23514', message = 'CHANGE_POSTS_NOT_EMPTY',
      detail = pg_catalog.format('기존 변화관리 글 %s행·공통 경로(_) change-files 객체 %s개가 남아 있다 — 프로젝트로 이관하거나 정리한 뒤 다시 적용한다', v_posts, v_objects);
  end if;
end $$;

-- 기존 정책·RPC·내부 함수 제거
drop policy "change-files read" on storage.objects;
drop policy "change-files insert" on storage.objects;
drop policy change_posts_ws_read on public.change_posts;
drop policy change_post_files_ws_read on public.change_post_files;

drop function public.update_change_post(uuid, uuid, uuid, integer, text, text, uuid[], jsonb);
drop function public.create_change_post(uuid, uuid, uuid, uuid, text, text, jsonb);
drop function public.change_post_files_check(uuid, uuid, jsonb, integer);

-- ① 표 변경 -------------------------------------------------------------------------------------------------------------
alter table public.change_post_files drop constraint change_post_files_post_fk;
alter table public.change_posts drop constraint change_posts_id_ws_key;
alter table public.change_posts drop constraint change_posts_request_key;
drop index public.change_posts_ws_created_idx;

alter table public.change_posts
  add column project_id uuid not null,
  add constraint change_posts_project_ws_fk foreign key (project_id, workspace_id)
    references public.projects(id, workspace_id) on delete cascade,
  add constraint change_posts_id_ws_proj_key unique (id, workspace_id, project_id),
  add constraint change_posts_request_key unique (project_id, request_id);
create index change_posts_proj_created_idx on public.change_posts (project_id, created_at desc, id desc);

alter table public.change_post_files
  add column project_id uuid not null,
  add constraint change_post_files_post_fk foreign key (post_id, workspace_id, project_id)
    references public.change_posts(id, workspace_id, project_id) on delete cascade;

-- ② RLS 읽기 정책 교체 — 권한(authenticated SELECT 전용·쓰기 정책 없음)은 0065 그대로 ------------------------------------
create policy change_posts_project_read on public.change_posts for select to authenticated
  using (public.can_read_project(project_id));
create policy change_post_files_project_read on public.change_post_files for select to authenticated
  using (public.can_read_project(project_id));

-- ③ 저장소 정책 교체 — ws/<wid>/p/<pid>/change-files/<postId>/<fileId>-<이름> ----------------------------------------------
create policy "change-files insert" on storage.objects for insert to authenticated with check (
  bucket_id = 'change-files'
  and public.storage_ws(name) is not null
  and public.storage_project(name) is not null
  and split_part(name, '/', 5) = 'change-files'
  and exists (select 1 from public.projects p
               where p.id = public.storage_project(objects.name)
                 and p.workspace_id = public.storage_ws(objects.name)
                 and public.is_project_member(p.id))
);
create policy "change-files read" on storage.objects for select to authenticated using (
  bucket_id = 'change-files'
  and public.storage_ws(name) is not null
  and public.storage_project(name) is not null
  and public.can_read_project(public.storage_project(name))
  and exists (select 1 from public.change_post_files f
               where f.object_key = objects.name
                 and f.workspace_id = public.storage_ws(objects.name)
                 and f.project_id = public.storage_project(objects.name))
);

-- ④ 내부 함수 둘 + RPC 셋 ---------------------------------------------------------------------------------------------------
-- 행위자 등급 재판정 — 프로젝트 멤버 이상(프로젝트 관리자·워크스페이스 관리자·플랫폼 관리자 승계 포함). 보관된 워크스페이스는 false(0056 짝).
create function public.actor_is_project_member(p_actor uuid, p_project_id uuid) returns boolean
language sql stable security definer set search_path to '' as $$
  select p_actor is not null and p_project_id is not null
    and not public.workspace_archived(public.project_ws(p_project_id))
    and (
      public.actor_is_project_admin(p_actor, p_project_id)
      or (exists (select 1 from public.projects p
                    join public.workspace_members m on m.workspace_id = p.workspace_id
                   where p.id = p_project_id and m.user_id = p_actor)
          and exists (select 1 from public.project_members pm
                        join public.people pe on pe.id = pm.person_id
                       where pm.project_id = p_project_id and pe.user_id = p_actor
                         and pm.active and pe.active and pm.access_role is not null))
    )
$$;
revoke all on function public.actor_is_project_member(uuid, uuid) from public, anon, authenticated;

create function public.change_post_files_check(p_workspace_id uuid, p_project_id uuid, p_post_id uuid, p_files jsonb, p_kept integer)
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
                where f.project_id = p_project_id and (f.id = v_id or f.object_key = v_key)) then
      raise exception using errcode = '23505', message = 'CHANGE_FILE_DUPLICATE';
    end if;
    if not pg_catalog.starts_with(v_key, 'ws/' || p_workspace_id::text || '/p/' || p_project_id::text || '/change-files/' || p_post_id::text || '/' || v_id::text || '-')
       or public.storage_ws(v_key) is distinct from p_workspace_id
       or public.storage_project(v_key) is distinct from p_project_id then
      raise exception using errcode = '22023', message = 'CHANGE_FILE_PATH_INVALID';
    end if;
    -- 전역 중복 검사(0065 와 같은 근거) — PK·유일 제약 23505 를 사유 코드로 바꾸는 마지막 그물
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

-- 등록 — 반환 { status: 'created'|'replayed', id, version }
create function public.create_change_post(
  p_actor uuid, p_project_id uuid, p_post_id uuid, p_request_id uuid, p_title text, p_body text, p_files jsonb
) returns jsonb
language plpgsql security definer set search_path to '' set lock_timeout to '15s' as $$
declare
  v_space constant text := E'\t\n\x0B\f\r ' || U&'\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF';
  v_ws uuid;
  v_existing record;
  v_checked jsonb;
begin
  if p_actor is null or p_project_id is null or p_post_id is null or p_request_id is null or p_title is null or p_body is null
     or not public.change_post_files_shape_ok(p_files) then
    raise exception using errcode = '22023', message = 'CHANGE_INPUT_INVALID';
  end if;
  if pg_catalog.char_length(p_title) not between 1 and 120 or p_title ~ '[\r\n]' or pg_catalog.btrim(p_title, v_space) = '' then
    raise exception using errcode = '22023', message = 'CHANGE_TITLE_INVALID';
  end if;
  if pg_catalog.char_length(p_body) not between 1 and 3000 or pg_catalog.btrim(p_body, v_space) = '' then
    raise exception using errcode = '22023', message = 'CHANGE_BODY_INVALID';
  end if;
  -- workspace_id 는 프로젝트에서 유도한다(호출자 불일치 차단). 없는 프로젝트·보관된 워크스페이스·조회 전용은 42501(actor_is_project_member).
  select p.workspace_id into v_ws from public.projects p where p.id = p_project_id;
  if v_ws is null or not public.actor_is_project_member(p_actor, p_project_id) then
    raise exception using errcode = '42501', message = 'CHANGE_ACTOR_FORBIDDEN';
  end if;
  if pg_catalog.current_setting('transaction_isolation') is distinct from 'read committed' then
    raise exception using errcode = '25001', message = 'CHANGE_ISOLATION';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('change-post:' || p_project_id::text || ':' || p_request_id::text, 0));
  select p.id, p.title, p.body, p.version into v_existing
    from public.change_posts p where p.project_id = p_project_id and p.request_id = p_request_id;
  if found then
    if v_existing.id = p_post_id and v_existing.title = p_title and v_existing.body = p_body then
      return pg_catalog.jsonb_build_object('status', 'replayed', 'id', v_existing.id, 'version', v_existing.version);
    end if;
    raise exception using errcode = '23505', message = 'CHANGE_REQUEST_REUSED';
  end if;
  if exists (select 1 from public.change_posts p where p.id = p_post_id) then
    raise exception using errcode = '23505', message = 'CHANGE_REQUEST_REUSED';
  end if;

  select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(c) order by c.o_ord), '[]'::jsonb) into v_checked
    from public.change_post_files_check(v_ws, p_project_id, p_post_id, p_files, 0) c;

  begin
    insert into public.change_posts (id, workspace_id, project_id, title, body, created_by, request_id)
    values (p_post_id, v_ws, p_project_id, p_title, p_body, p_actor, p_request_id);
  exception when unique_violation then
    raise exception using errcode = '23505', message = 'CHANGE_REQUEST_REUSED';
  end;
  insert into public.change_post_files (id, workspace_id, project_id, post_id, original_name, object_key, mime, byte_size, position, uploaded_by)
  select x.o_id, v_ws, p_project_id, p_post_id, x.o_name, x.o_key, x.o_mime, x.o_size, x.o_ord, p_actor
    from pg_catalog.jsonb_to_recordset(v_checked) as x(o_id uuid, o_key text, o_name text, o_mime text, o_size bigint, o_ord integer);
  return pg_catalog.jsonb_build_object('status', 'created', 'id', p_post_id, 'version', 1);
end
$$;

-- 수정 — 반환 { status: 'updated'|'unchanged'|'replayed', id, version, removed_keys }
create function public.update_change_post(
  p_actor uuid, p_project_id uuid, p_post_id uuid, p_expected_version integer, p_title text, p_body text,
  p_keep_file_ids uuid[], p_new_files jsonb
) returns jsonb
language plpgsql security definer set search_path to '' set lock_timeout to '15s' as $$
declare
  v_space constant text := E'\t\n\x0B\f\r ' || U&'\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF';
  v_ws uuid;
  v_post record;
  v_current uuid[];
  v_requested uuid[];
  v_checked jsonb;
  v_removed text[];
  v_kept integer := coalesce(pg_catalog.cardinality(p_keep_file_ids), 0);
  v_version integer;
begin
  if p_actor is null or p_project_id is null or p_post_id is null or p_expected_version is null or p_expected_version < 1
     or p_title is null or p_body is null or p_keep_file_ids is null or pg_catalog.array_position(p_keep_file_ids, null) is not null
     or (select pg_catalog.count(distinct k) from pg_catalog.unnest(p_keep_file_ids) k) <> v_kept
     or not public.change_post_files_shape_ok(p_new_files) then
    raise exception using errcode = '22023', message = 'CHANGE_INPUT_INVALID';
  end if;
  if pg_catalog.char_length(p_title) not between 1 and 120 or p_title ~ '[\r\n]' or pg_catalog.btrim(p_title, v_space) = '' then
    raise exception using errcode = '22023', message = 'CHANGE_TITLE_INVALID';
  end if;
  if pg_catalog.char_length(p_body) not between 1 and 3000 or pg_catalog.btrim(p_body, v_space) = '' then
    raise exception using errcode = '22023', message = 'CHANGE_BODY_INVALID';
  end if;
  select p.workspace_id into v_ws from public.projects p where p.id = p_project_id;
  if v_ws is null or not public.actor_is_project_member(p_actor, p_project_id) then
    raise exception using errcode = '42501', message = 'CHANGE_ACTOR_FORBIDDEN';
  end if;
  if pg_catalog.current_setting('transaction_isolation') is distinct from 'read committed' then
    raise exception using errcode = '25001', message = 'CHANGE_ISOLATION';
  end if;

  select p.title, p.body, p.version, p.created_by, p.updated_by into v_post
    from public.change_posts p where p.id = p_post_id and p.project_id = p_project_id
     for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'CHANGE_POST_NOT_FOUND';
  end if;
  -- 수정은 작성자 본인만(관리자 포함 타인·삭제된 작성자(null)는 거부 — 버전·첨부 정보도 드러내지 않는다)
  if v_post.created_by is distinct from p_actor then
    raise exception using errcode = '42501', message = 'CHANGE_ACTOR_FORBIDDEN';
  end if;
  select coalesce(pg_catalog.array_agg(f.id order by f.position, f.id), '{}') into v_current
    from public.change_post_files f where f.post_id = p_post_id;
  if not (p_keep_file_ids <@ v_current) then
    raise exception using errcode = 'P0002', message = 'CHANGE_FILE_NOT_FOUND';
  end if;
  v_requested := p_keep_file_ids || array(select (e ->> 'id')::uuid from pg_catalog.jsonb_array_elements(p_new_files) e);

  if v_post.version = p_expected_version + 1 and v_post.updated_by = p_actor
     and v_post.title = p_title and v_post.body = p_body and v_current <@ v_requested and v_requested <@ v_current then
    return pg_catalog.jsonb_build_object('status', 'replayed', 'id', p_post_id, 'version', v_post.version, 'removed_keys', '[]'::jsonb);
  end if;
  if v_post.version <> p_expected_version then
    raise exception using errcode = 'P0001', message = 'CHANGE_POST_VERSION_CONFLICT';
  end if;
  if v_post.title = p_title and v_post.body = p_body and pg_catalog.jsonb_array_length(p_new_files) = 0
     and v_current <@ p_keep_file_ids then
    return pg_catalog.jsonb_build_object('status', 'unchanged', 'id', p_post_id, 'version', v_post.version, 'removed_keys', '[]'::jsonb);
  end if;

  select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(c) order by c.o_ord), '[]'::jsonb) into v_checked
    from public.change_post_files_check(v_ws, p_project_id, p_post_id, p_new_files, v_kept) c;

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
  insert into public.change_post_files (id, workspace_id, project_id, post_id, original_name, object_key, mime, byte_size, position, uploaded_by)
  select x.o_id, v_ws, p_project_id, p_post_id, x.o_name, x.o_key, x.o_mime, x.o_size, v_kept + x.o_ord, p_actor
    from pg_catalog.jsonb_to_recordset(v_checked) as x(o_id uuid, o_key text, o_name text, o_mime text, o_size bigint, o_ord integer);
  update public.change_posts p
     set title = p_title, body = p_body, updated_at = pg_catalog.now(), updated_by = p_actor, version = p.version + 1
   where p.id = p_post_id
  returning p.version into v_version;
  return pg_catalog.jsonb_build_object('status', 'updated', 'id', p_post_id, 'version', v_version, 'removed_keys', pg_catalog.to_jsonb(v_removed));
end
$$;

-- 삭제 — 반환 { status: 'deleted', id, removed_keys }. 작성자 본인(겸 프로젝트 멤버 이상)만 삭제할 수 있다.
-- 첨부 행은 ON DELETE CASCADE 로 함께 지워지고, 객체 키(removed_keys)는 액션이 커밋 뒤 저장소에서 지운다.
create function public.delete_change_post(
  p_actor uuid, p_project_id uuid, p_post_id uuid
) returns jsonb
language plpgsql security definer set search_path to '' set lock_timeout to '15s' as $$
declare
  v_ws uuid;
  v_post record;
  v_removed text[];
begin
  if p_actor is null or p_project_id is null or p_post_id is null then
    raise exception using errcode = '22023', message = 'CHANGE_INPUT_INVALID';
  end if;
  select p.workspace_id into v_ws from public.projects p where p.id = p_project_id;
  if v_ws is null or not public.actor_is_project_member(p_actor, p_project_id) then
    raise exception using errcode = '42501', message = 'CHANGE_ACTOR_FORBIDDEN';
  end if;
  if pg_catalog.current_setting('transaction_isolation') is distinct from 'read committed' then
    raise exception using errcode = '25001', message = 'CHANGE_ISOLATION';
  end if;

  select p.created_by into v_post
    from public.change_posts p where p.id = p_post_id and p.project_id = p_project_id
     for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'CHANGE_POST_NOT_FOUND';
  end if;
  -- 삭제는 작성자 본인만(관리자 포함 타인·삭제된 작성자(null)는 거부)
  if v_post.created_by is distinct from p_actor then
    raise exception using errcode = '42501', message = 'CHANGE_ACTOR_FORBIDDEN';
  end if;

  select coalesce(pg_catalog.array_agg(f.object_key order by f.position, f.id), '{}') into v_removed
    from public.change_post_files f where f.post_id = p_post_id;
  delete from public.change_posts p where p.id = p_post_id;
  return pg_catalog.jsonb_build_object('status', 'deleted', 'id', p_post_id, 'removed_keys', pg_catalog.to_jsonb(v_removed));
end
$$;

revoke all on function public.change_post_files_check(uuid, uuid, uuid, jsonb, integer)
  from public, anon, authenticated, service_role;
revoke all on function public.create_change_post(uuid, uuid, uuid, uuid, text, text, jsonb),
  public.update_change_post(uuid, uuid, uuid, integer, text, text, uuid[], jsonb),
  public.delete_change_post(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.create_change_post(uuid, uuid, uuid, uuid, text, text, jsonb),
  public.update_change_post(uuid, uuid, uuid, integer, text, text, uuid[], jsonb),
  public.delete_change_post(uuid, uuid, uuid) to service_role;

-- ⑤ 프로젝트 삭제(0058) 갱신 — 요약에 change_posts, referenced 에 change-files 추가 ------------------------------------
create or replace function public.project_delete_summary(p_project_id uuid) returns jsonb
language sql stable security definer set search_path to '' as $$
  select pg_catalog.jsonb_build_object(
    'minutes', (select count(*) from public.minutes m
                 where m.project_id = p_project_id
                    or m.meeting_id in (select g.id from public.meetings g where g.project_id = p_project_id)
                    or m.team_id in (select t.id from public.teams t where t.project_id = p_project_id)
                    or m.folder_id in (select f.id from public.minute_folders f
                                        where f.project_id = p_project_id
                                           or f.team_id in (select t.id from public.teams t where t.project_id = p_project_id))),
    'minutes_archived', (select count(*) from public.minutes m
                 where m.archived_at is not null
                   and (m.project_id = p_project_id
                    or m.meeting_id in (select g.id from public.meetings g where g.project_id = p_project_id)
                    or m.team_id in (select t.id from public.teams t where t.project_id = p_project_id)
                    or m.folder_id in (select f.id from public.minute_folders f
                                        where f.project_id = p_project_id
                                           or f.team_id in (select t.id from public.teams t where t.project_id = p_project_id)))),
    'removed', pg_catalog.jsonb_build_object(
      'wbs_items', (select count(*) from public.wbs_items w where w.project_id = p_project_id),
      'issues', (select count(*) from public.issues i where i.project_id = p_project_id),
      'weekly_reports', (select count(*) from public.weekly_reports r where r.project_id = p_project_id),
      'meetings', (select count(*) from public.meetings g where g.project_id = p_project_id),
      'wiki_items', (select count(*) from public.wiki_items k where k.project_id = p_project_id),
      'wiki_topics', (select count(*) from public.wiki_topics k where k.project_id = p_project_id),
      'announcements', (select count(*) from public.announcements a where a.project_id = p_project_id),
      'change_posts', (select count(*) from public.change_posts cp where cp.project_id = p_project_id),
      'attendance_records', (select count(*) from public.attendance_records a where a.project_id = p_project_id),
      'project_members', (select count(*) from public.project_members pm where pm.project_id = p_project_id),
      'teams', (select count(*) from public.teams t where t.project_id = p_project_id),
      'form_templates', (select count(*) from public.form_templates ft where ft.project_id = p_project_id),
      'attachments', (select count(*) from public.deliverable_attachments d join public.wbs_items w on w.id = d.wbs_item_id
                       where w.project_id = p_project_id)
                   + (select count(*) from public.issue_attachments ia where ia.project_id = p_project_id)))
$$;

create or replace function public.delete_project(p_actor uuid, p_project_id uuid, p_expected_name text)
returns jsonb language plpgsql security definer set search_path to '' set lock_timeout to '15s' as $$
declare
  v_ws uuid;
  v_name text;
  v_unknown text;
  v_summary jsonb;
  v_minutes bigint;
  v_teams uuid[];
  v_team_texts text[];
  v_credentials integer := 0;
  v_prefix text;
  v_referenced jsonb;
begin
  if p_actor is null or p_project_id is null or p_expected_name is null then
    raise exception using errcode = '22023', message = 'PROJECT_DELETE_INVALID';
  end if;
  if pg_catalog.current_setting('transaction_isolation') is distinct from 'read committed' then
    raise exception using errcode = '25001', message = 'PROJECT_DELETE_ISOLATION';
  end if;
  select p.workspace_id into v_ws from public.projects p where p.id = p_project_id;
  if v_ws is null or not public.actor_is_workspace_admin(p_actor, v_ws) then
    raise exception using errcode = '42501', message = 'AUTHZ_FORBIDDEN';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('wbs-import:' || p_project_id::text, 0));
  select p.name into v_name from public.projects p where p.id = p_project_id for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'PROJECT_NOT_FOUND';
  end if;
  if pg_catalog.btrim(v_name) is distinct from pg_catalog.btrim(p_expected_name) then
    raise exception using errcode = '22023', message = 'PROJECT_NAME_MISMATCH';
  end if;
  v_unknown := public.project_delete_unknown_references();
  if v_unknown is not null then
    raise exception using errcode = '0A000', message = 'PROJECT_DELETE_UNKNOWN_REFERENCE', detail = v_unknown;
  end if;

  v_summary := public.project_delete_summary(p_project_id);
  v_minutes := (v_summary ->> 'minutes')::bigint;
  if v_minutes > 0 then
    return pg_catalog.jsonb_build_object('status', 'blocked', 'reason', 'minutes', 'minutes', v_minutes,
                                         'minutes_archived', (v_summary ->> 'minutes_archived')::bigint, 'name', v_name);
  end if;

  select coalesce(pg_catalog.array_agg(t.id), '{}'::uuid[]), coalesce(pg_catalog.array_agg(t.id::text), '{}'::text[])
    into v_teams, v_team_texts from public.teams t where t.project_id = p_project_id;

  begin
    update public.integration_credentials c
       set project_ids = case when c.project_ids is null then null else pg_catalog.array_remove(c.project_ids, p_project_id) end,
           default_project_id = case when c.default_project_id = p_project_id then null else c.default_project_id end,
           default_team_id = case when c.default_team_id = any (v_teams) then null else c.default_team_id end,
           team_map = coalesce((select pg_catalog.jsonb_object_agg(e.key, e.value)
                                  from pg_catalog.jsonb_each_text(c.team_map) e
                                 where not (pg_catalog.lower(e.value) = any (v_team_texts))), '{}'::jsonb)
     where c.workspace_id = v_ws
       and (p_project_id = any (c.project_ids) or c.default_project_id = p_project_id or c.default_team_id = any (v_teams)
            or exists (select 1 from pg_catalog.jsonb_each_text(c.team_map) e where pg_catalog.lower(e.value) = any (v_team_texts)));
    get diagnostics v_credentials = row_count;
  exception when check_violation then
    raise exception using errcode = '23514', message = 'PROJECT_DELETE_CREDENTIAL_BLOCKED', detail = sqlerrm;
  end;

  perform pg_catalog.set_config('app.authz_actor', p_actor::text, true);
  perform pg_catalog.set_config('app.wiki_purge', 'on', true);
  begin
    delete from public.wbs_stage_approvals a where a.project_id = p_project_id;
    delete from public.agent_work_orders o where o.project_id = p_project_id;
    delete from public.area_teams art using public.project_areas pa
     where pa.id = art.area_id and pa.project_id = p_project_id;
    delete from public.project_member_teams pmt using public.project_members pm
     where pm.id = pmt.member_id and pm.project_id = p_project_id;
    delete from public.weekly_report_rows r where r.project_id = p_project_id;
    delete from public.issue_assignees ia where ia.project_id = p_project_id;
    delete from public.issues i where i.project_id = p_project_id;
    delete from public.issue_major_processes mp where mp.project_id = p_project_id;
    delete from public.attendance_records ar where ar.project_id = p_project_id;
    delete from public.meeting_attendees ma where ma.project_id = p_project_id;
    delete from public.wiki_change_events ce where ce.project_id = p_project_id;
    delete from public.wiki_questions q where q.project_id = p_project_id;
    delete from public.wiki_items k where k.project_id = p_project_id;
    delete from public.wbs_items w where w.project_id = p_project_id;
    delete from public.minute_folders f
     where f.project_id = p_project_id or f.team_id = any (v_teams);
    delete from public.projects p where p.id = p_project_id;
  exception when foreign_key_violation then
    raise exception using errcode = '23503', message = 'PROJECT_DELETE_REFERENCED', detail = sqlerrm;
  end;
  perform pg_catalog.set_config('app.wiki_purge', '', true);
  perform pg_catalog.set_config('app.authz_actor', '', true);

  insert into public.authz_events (kind, workspace_id, project_id, before, cause, actor_user_id)
  values ('project_deleted', v_ws, p_project_id,
          pg_catalog.jsonb_build_object('name', v_name, 'removed', v_summary -> 'removed'), 'direct', p_actor);

  v_prefix := 'ws/' || v_ws::text || '/p/' || p_project_id::text || '/';
  v_referenced := pg_catalog.jsonb_build_object(
    'deliverables', (select count(*) from public.deliverable_attachments d where pg_catalog.starts_with(pg_catalog.lower(d.file_path), v_prefix)),
    'issue-attachments', (select count(*) from public.issue_attachments ia where pg_catalog.starts_with(pg_catalog.lower(ia.file_path), v_prefix)),
    'minutes', (select count(*) from public.minute_files mf where pg_catalog.starts_with(pg_catalog.lower(mf.file_path), v_prefix))
             + (select count(*) from public.minute_versions mv where pg_catalog.starts_with(pg_catalog.lower(mv.file_path), v_prefix)),
    'form-templates', (select count(*) from public.form_templates ft where pg_catalog.starts_with(pg_catalog.lower(ft.storage_path), v_prefix)),
    'change-files', (select count(*) from public.change_post_files cf where pg_catalog.starts_with(pg_catalog.lower(cf.object_key), v_prefix)));

  return pg_catalog.jsonb_build_object(
    'status', 'deleted', 'project_id', p_project_id, 'workspace_id', v_ws, 'name', v_name,
    'removed', v_summary -> 'removed', 'credentials', v_credentials,
    'storage_prefix', v_prefix, 'referenced', v_referenced);
end $$;

-- ⑥ 사후검사 CHANGE_POSTS_PROJECT_POSTCHECK ------------------------------------------------------------------------------
do $$
declare
  v text;
  v_fn text;
begin
  foreach v in array array['public.change_posts', 'public.change_post_files'] loop
    if not exists (select 1 from pg_attribute a where a.attrelid = v::regclass and a.attname = 'project_id' and a.attnotnull and not a.attisdropped) then
      raise exception 'CHANGE_POSTS_PROJECT_POSTCHECK: % 에 NOT NULL project_id 열이 없다', v;
    end if;
    if not (select c.relrowsecurity from pg_class c where c.oid = v::regclass) then
      raise exception 'CHANGE_POSTS_PROJECT_POSTCHECK: % 의 RLS 가 꺼져 있다', v;
    end if;
    if not has_table_privilege('authenticated', v, 'SELECT')
       or has_table_privilege('authenticated', v, 'INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN')
       or has_any_column_privilege('authenticated', v, 'INSERT, UPDATE, REFERENCES')
       or has_table_privilege('anon', v, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN') then
      raise exception 'CHANGE_POSTS_PROJECT_POSTCHECK: % 의 세션 권한이 authenticated SELECT 하나가 아니다', v;
    end if;
  end loop;
  foreach v_fn in array array['public.create_change_post(uuid, uuid, uuid, uuid, text, text, jsonb)',
                              'public.update_change_post(uuid, uuid, uuid, integer, text, text, uuid[], jsonb)',
                              'public.delete_change_post(uuid, uuid, uuid)'] loop
    if has_function_privilege('anon', v_fn, 'EXECUTE') or has_function_privilege('authenticated', v_fn, 'EXECUTE')
       or not has_function_privilege('service_role', v_fn, 'EXECUTE') then
      raise exception 'CHANGE_POSTS_PROJECT_POSTCHECK: % 의 실행권이 어긋났다', v_fn;
    end if;
    if not exists (select 1 from pg_proc p where p.oid = v_fn::regprocedure
                    and p.prosecdef and coalesce(p.proconfig, '{}') @> array['search_path=""']) then
      raise exception 'CHANGE_POSTS_PROJECT_POSTCHECK: % 가 DEFINER·빈 search_path 가 아니다', v_fn;
    end if;
    select p.prosrc into v from pg_proc p where p.oid = v_fn::regprocedure;
    if position('actor_is_project_member' in v) = 0 then
      raise exception 'CHANGE_POSTS_PROJECT_POSTCHECK: % 에 프로젝트 멤버 재판정이 없다', v_fn;
    end if;
    if position('if pg_catalog.current_setting(''transaction_isolation'') is distinct from ''read committed'' then' in v) = 0 then
      raise exception 'CHANGE_POSTS_PROJECT_POSTCHECK: % 에 격리 수준 검사가 없다', v_fn;
    end if;
  end loop;
  foreach v_fn in array array['public.update_change_post(uuid, uuid, uuid, integer, text, text, uuid[], jsonb)',
                              'public.delete_change_post(uuid, uuid, uuid)'] loop
    select p.prosrc into v from pg_proc p where p.oid = v_fn::regprocedure;
    if position('v_post.created_by is distinct from p_actor' in v) = 0 then
      raise exception 'CHANGE_POSTS_PROJECT_POSTCHECK: % 에 작성자 본인 검사가 없다', v_fn;
    end if;
  end loop;
  foreach v_fn in array array['public.change_post_files_check(uuid, uuid, uuid, jsonb, integer)', 'public.actor_is_project_member(uuid, uuid)'] loop
    if has_function_privilege('anon', v_fn, 'EXECUTE') or has_function_privilege('authenticated', v_fn, 'EXECUTE') then
      raise exception 'CHANGE_POSTS_PROJECT_POSTCHECK: 내부 함수 % 를 세션이 부를 수 있다', v_fn;
    end if;
  end loop;
  select string_agg(pp.policyname || ':' || pp.cmd, ', ' order by pp.policyname) into v
    from pg_policies pp where pp.schemaname = 'storage' and pp.tablename = 'objects' and pp.policyname like 'change-files%';
  if v is distinct from 'change-files insert:INSERT, change-files read:SELECT' then
    raise exception 'CHANGE_POSTS_PROJECT_POSTCHECK: change-files 저장소 정책이 어긋났다: %', v;
  end if;
  select string_agg(pp.policyname || ':' || pp.cmd, ', ' order by pp.policyname) into v
    from pg_policies pp where pp.schemaname = 'public' and pp.tablename in ('change_posts', 'change_post_files');
  if v is distinct from 'change_post_files_project_read:SELECT, change_posts_project_read:SELECT' then
    raise exception 'CHANGE_POSTS_PROJECT_POSTCHECK: RLS 정책이 어긋났다: %', v;
  end if;
  v := public.project_delete_unknown_references();
  if v is not null then
    raise exception 'CHANGE_POSTS_PROJECT_POSTCHECK: delete_project 가 모르는 참조·삭제 트리거가 생겼다: %', v;
  end if;
  if exists (select 1 from pg_constraint c where c.contype = 'f' and c.confrelid = 'public.workspaces'::regclass
              and c.conrelid in ('public.change_posts'::regclass, 'public.change_post_files'::regclass)
              and cardinality(c.conkey) <> 1) then
    raise exception 'CHANGE_POSTS_PROJECT_POSTCHECK: workspaces 를 여러 열로 가리키는 FK 가 생겼다';
  end if;
end $$;

commit;
