-- 0071 롤백 — 프로젝트 읽기 범위를 0070 시점("워크스페이스 소속이면 그 워크스페이스의 모든 프로젝트를 읽는다")으로 되돌린다.
-- 앱을 먼저 되돌린다(새 앱은 명단 밖 프로젝트를 "없는 것"으로 본다 — 옛 규칙의 DB 위에서도 닫힌 쪽으로만 어긋난다).
-- 되돌리는 것: 함수 셋(accessible_project_ids·can_read_project·can_edit_issue)의 본문, 읽기 정책 여섯·쓰기 정책 셋·저장소 minutes 버킷 읽기 정책의 술어,
--   새 헬퍼 minute_object_visible 과 file_path 색인 둘, projects.is_private 의 기본값(false)·열 설명.
-- 데이터: **프로젝트를 전부 공개(is_private = false)로 돌린다.** 옛 규칙에서 비공개는 "권한 칸이 빈 명단 행에게도 화면을 숨기는 표시"였다 —
--   전부 비공개인 채 옛 앱으로 돌아가면 조회 전용 명단의 사람들이 자기 프로젝트를 잃는다. 적용 전에 비공개였던 프로젝트는 적용 때 NOTICE 로 남긴
--   id 목록으로 다시 잠근다(설정 화면의 공개 범위, 또는 그 id 로 update). 운영 dflow-prod 는 적용 전 9개 전부 공개였다 — 다시 잠글 것이 없다.
--   적용 뒤에 사람이 일부러 "워크스페이스 공개"로 돌린 프로젝트는 그대로 공개로 남는다(같은 값이다).
begin;

do $$
declare
  v_private bigint;
begin
  select count(*) into v_private from public.projects where is_private;
  raise notice 'project_read_scope 롤백: 비공개 %개를 공개로 돌린다 — 적용 전에 비공개였던 프로젝트는 적용 때의 NOTICE 목록으로 다시 잠글 것', v_private;
end $$;

-- 저장소 읽기 정책을 먼저 되돌려야 헬퍼를 지울 수 있다
drop policy "minutes bucket read" on storage.objects;
create policy "minutes bucket read" on storage.objects for select to authenticated using (
  bucket_id = 'minutes' and public.storage_ws(name) is not null and public.is_ws_member(public.storage_ws(name))
  and (public.storage_project(name) is null or public.can_read_project(public.storage_project(name)))
  and (split_part(name, '/', 5) <> 'minute-files' or public.minute_attachment_path_active(name)));
drop function public.minute_object_visible(text);
drop index public.minute_versions_file_path_idx;
drop index public.minute_files_file_path_idx;

create or replace function public.accessible_project_ids()
returns setof uuid
language sql stable security definer set search_path = ''
as $$
  select p.id from public.projects p
   where p.workspace_id in (select public.my_workspace_ids())
$$;

create or replace function public.can_read_project(pid uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select not public.workspace_archived(public.project_ws(pid)) and (public.is_superuser()
      or (pid is not null and public.is_ws_member(public.project_ws(pid))))
$$;

create or replace function public.can_edit_issue(iid uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.issues i
    where i.id = iid
      and ((i.created_by = auth.uid() and public.is_ws_member(public.project_ws(i.project_id)))
           or public.is_project_admin(i.project_id))
  )
$$;

drop policy projects_ws_read on public.projects;
create policy projects_ws_read on public.projects for select to authenticated
  using (workspace_id in (select public.my_workspace_ids()));

drop policy teams_ws_read on public.teams;
create policy teams_ws_read on public.teams for select to authenticated
  using (workspace_id in (select public.my_workspace_ids()));

drop policy minutes_ws_read on public.minutes;
create policy minutes_ws_read on public.minutes for select to authenticated
  using (workspace_id in (select public.my_workspace_ids()));

drop policy minute_folders_ws_read on public.minute_folders;
create policy minute_folders_ws_read on public.minute_folders for select to authenticated
  using (workspace_id in (select public.my_workspace_ids()));

drop policy ai_documents_read on public.ai_documents;
create policy ai_documents_read on public.ai_documents for select to authenticated
  using (workspace_id in (select public.my_workspace_ids()));

drop policy read_notification_events on public.notification_events;
create policy read_notification_events on public.notification_events for select to authenticated
  using (workspace_id in (select public.my_workspace_ids())
         and (exists (select 1 from public.notification_recipients r
                       where r.event_id = notification_events.id and r.user_id = auth.uid())
              or (audience = 'project' and public.is_project_member(project_id))));

drop policy insert_own_log on public.change_logs;
create policy insert_own_log on public.change_logs for insert to authenticated
  with check (user_id = auth.uid()
              and exists (select 1 from public.wbs_items w
                           where w.id = change_logs.wbs_item_id and public.can_read_project(w.project_id)));

drop policy insert_own_minute_folders on public.minute_folders;
create policy insert_own_minute_folders on public.minute_folders for insert to authenticated
  with check (created_by = auth.uid()
              and (public.is_ws_admin(workspace_id)
                   or exists (select 1 from public.projects p
                               where p.workspace_id = minute_folders.workspace_id and public.is_project_member(p.id))));

drop policy update_own_minute_folders on public.minute_folders;
create policy update_own_minute_folders on public.minute_folders for update to authenticated
  using (public.is_ws_member(workspace_id) and (created_by = auth.uid() or public.is_ws_admin(workspace_id)))
  with check (public.is_ws_member(workspace_id) and (created_by = auth.uid() or public.is_ws_admin(workspace_id)));

alter table public.projects alter column is_private set default false;
update public.projects set is_private = false where is_private;
comment on column public.projects.is_private is null;

commit;
