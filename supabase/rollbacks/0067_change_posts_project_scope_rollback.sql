-- 0067 롤백 — 변화관리 글·첨부를 프로젝트 단위에서 0065(워크스페이스 공통) 구조·정책·RPC·프로젝트 삭제 함수(0058)로 되돌린다.
-- 앱을 먼저 되돌린다. 글이나 프로젝트 경로 change-files 객체가 하나라도 있으면 CHANGE_POSTS_ROLLBACK_NOT_EMPTY(23514) 로 멈춘다.
begin;

do $$
declare
  v_posts bigint;
  v_objects bigint;
begin
  select count(*) into v_posts from public.change_posts;
  select count(*) into v_objects from storage.objects o
   where o.bucket_id = 'change-files' and split_part(o.name, '/', 4) <> '_';
  if v_posts > 0 or v_objects > 0 then
    raise exception using errcode = '23514', message = 'CHANGE_POSTS_ROLLBACK_NOT_EMPTY',
      detail = pg_catalog.format('변화관리 글 %s행·프로젝트 경로 change-files 객체 %s개가 남아 있다 — 지우면 되돌릴 수 없다', v_posts, v_objects);
  end if;
end $$;

drop policy "change-files read" on storage.objects;
drop policy "change-files insert" on storage.objects;
drop policy change_posts_project_read on public.change_posts;
drop policy change_post_files_project_read on public.change_post_files;

drop function public.delete_change_post(uuid, uuid, uuid);
drop function public.update_change_post(uuid, uuid, uuid, integer, text, text, uuid[], jsonb);
drop function public.create_change_post(uuid, uuid, uuid, uuid, text, text, jsonb);
drop function public.change_post_files_check(uuid, uuid, uuid, jsonb, integer);
drop function public.actor_is_project_member(uuid, uuid);

alter table public.change_post_files drop constraint change_post_files_post_fk;
alter table public.change_post_files drop column project_id;

drop index public.change_posts_proj_created_idx;
alter table public.change_posts drop constraint change_posts_request_key;
alter table public.change_posts drop constraint change_posts_id_ws_proj_key;
alter table public.change_posts drop constraint change_posts_project_ws_fk;
alter table public.change_posts drop column project_id;

alter table public.change_posts
  add constraint change_posts_id_ws_key unique (id, workspace_id),
  add constraint change_posts_request_key unique (workspace_id, request_id);
create index change_posts_ws_created_idx on public.change_posts (workspace_id, created_at desc, id desc);

alter table public.change_post_files
  add constraint change_post_files_post_fk foreign key (post_id, workspace_id)
    references public.change_posts(id, workspace_id) on delete cascade;

create policy change_posts_ws_read on public.change_posts for select to authenticated
  using (public.is_ws_member(workspace_id));
create policy change_post_files_ws_read on public.change_post_files for select to authenticated
  using (public.is_ws_member(workspace_id));

create policy "change-files insert" on storage.objects for insert to authenticated with check (
  bucket_id = 'change-files' and public.storage_ws(name) is not null
  and split_part(name, '/', 4) = '_' and split_part(name, '/', 5) = 'change-files'
  and public.is_ws_admin(public.storage_ws(name))
);
create policy "change-files read" on storage.objects for select to authenticated using (
  bucket_id = 'change-files' and public.storage_ws(name) is not null and public.is_ws_member(public.storage_ws(name))
  and exists (select 1 from public.change_post_files f
               where f.object_key = objects.name and f.workspace_id = public.storage_ws(objects.name))
);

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

create function public.create_change_post(
  p_actor uuid, p_workspace_id uuid, p_post_id uuid, p_request_id uuid, p_title text, p_body text, p_files jsonb
) returns jsonb
language plpgsql security definer set search_path to '' set lock_timeout to '15s' as $$
declare
  v_space constant text := E'\t\n\x0B\f\r ' || U&'\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF';
  v_existing record;
  v_checked jsonb;
begin
  if p_actor is null or p_workspace_id is null or p_post_id is null or p_request_id is null or p_title is null or p_body is null
     or not public.change_post_files_shape_ok(p_files) then
    raise exception using errcode = '22023', message = 'CHANGE_INPUT_INVALID';
  end if;
  if pg_catalog.char_length(p_title) not between 1 and 120 or p_title ~ '[\r\n]' or pg_catalog.btrim(p_title, v_space) = '' then
    raise exception using errcode = '22023', message = 'CHANGE_TITLE_INVALID';
  end if;
  if pg_catalog.char_length(p_body) not between 1 and 3000 or pg_catalog.btrim(p_body, v_space) = '' then
    raise exception using errcode = '22023', message = 'CHANGE_BODY_INVALID';
  end if;
  if not exists (select 1 from public.workspaces w where w.id = p_workspace_id)
     or not public.actor_is_workspace_admin(p_actor, p_workspace_id) then
    raise exception using errcode = '42501', message = 'CHANGE_ACTOR_FORBIDDEN';
  end if;
  if pg_catalog.current_setting('transaction_isolation') is distinct from 'read committed' then
    raise exception using errcode = '25001', message = 'CHANGE_ISOLATION';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('change-post:' || p_workspace_id::text || ':' || p_request_id::text, 0));
  select p.id, p.title, p.body, p.version into v_existing
    from public.change_posts p where p.workspace_id = p_workspace_id and p.request_id = p_request_id;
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
    from public.change_post_files_check(p_workspace_id, p_post_id, p_files, 0) c;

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
  if p_actor is null or p_workspace_id is null or p_post_id is null or p_expected_version is null or p_expected_version < 1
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
  if not exists (select 1 from public.workspaces w where w.id = p_workspace_id)
     or not public.actor_is_workspace_admin(p_actor, p_workspace_id) then
    raise exception using errcode = '42501', message = 'CHANGE_ACTOR_FORBIDDEN';
  end if;
  if pg_catalog.current_setting('transaction_isolation') is distinct from 'read committed' then
    raise exception using errcode = '25001', message = 'CHANGE_ISOLATION';
  end if;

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
    from public.change_post_files_check(p_workspace_id, p_post_id, p_new_files, v_kept) c;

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

revoke all on function public.change_post_files_check(uuid, uuid, jsonb, integer)
  from public, anon, authenticated, service_role;
revoke all on function public.create_change_post(uuid, uuid, uuid, uuid, text, text, jsonb),
  public.update_change_post(uuid, uuid, uuid, integer, text, text, uuid[], jsonb) from public, anon, authenticated;
grant execute on function public.create_change_post(uuid, uuid, uuid, uuid, text, text, jsonb),
  public.update_change_post(uuid, uuid, uuid, integer, text, text, uuid[], jsonb) to service_role;

-- 0058 원문 복원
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
    'form-templates', (select count(*) from public.form_templates ft where pg_catalog.starts_with(pg_catalog.lower(ft.storage_path), v_prefix)));

  return pg_catalog.jsonb_build_object(
    'status', 'deleted', 'project_id', p_project_id, 'workspace_id', v_ws, 'name', v_name,
    'removed', v_summary -> 'removed', 'credentials', v_credentials,
    'storage_prefix', v_prefix, 'referenced', v_referenced);
end $$;

commit;
