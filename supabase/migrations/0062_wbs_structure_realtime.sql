-- 0062_wbs_structure_realtime.sql
-- WBS 구조·메타 변경의 실시간 전파 — 작업 계획에서 행 추가·삭제·이름·담당자·계층·정렬·선행·워크플로·위임 태그를
-- 바꿀 때도 열어 둔 위임·승인(AgentHubView)·에이전트 오피스(SeatmapRealtime)·보드(WbsRealtimeRefresh)가 1~5초 내
-- 자동 동기화되게 한다.
-- 왜:
--   · 기존 0028 wbs_items_broadcast(FOR EACH ROW)는 stage·actual_pct·custom 세 열의 UPDATE 만 쏜다.
--   · 행 추가·삭제·이름·담당자 변경 등은 위임·승인 탭을 옆에 열어 둔 상태에서 자동 반영되지 않아 새로고침·탭 전환이 필요했다.
--   · 대량 가져오기·정렬·일괄 담당자 수정 때 행 수만큼 브로드캐스트가 폭주하지 않도록 FOR EACH STATEMENT +
--     transition table(old_rows/new_rows)로 프로젝트당 1건만 쏜다.
--   · id 에 nil UUID('00000000-0000-0000-0000-000000000000') + kind='structure' 를 실어 기존/신규 WbsGanttSheet 의
--     행 단위 부분 패치(applyWbsChange)가 stage·actual_pct 를 덮어쓰지 않게 하면서, 재조회 구독자(허브·오피스·보드)는
--     기존 채널(project-<id>-wbs / wbs_changed)과 기존 RLS 정책 그대로 신호를 받는다.
-- 프로젝트 삭제(0058): AFTER DELETE 트리거가 wbs_items 에 생기므로 project_delete_unknown_references() 허용 목록에
--   함께 등록하고, delete_project 삭제 구간(app.wiki_purge='on')에서는 송신을 생략한다.
-- 롤백: supabase/rollbacks/0062_wbs_structure_realtime_rollback.sql.

begin;

-- ① 송신 도우미 셋(INSERT / UPDATE / DELETE — FOR EACH STATEMENT, service_role 전용) ---------------------------------------
create function public.wbs_items_structure_insert_broadcast() returns trigger
language plpgsql security definer set search_path to '' as $$
declare
  v_pid uuid;
begin
  for v_pid in select distinct n.project_id from new_rows n loop
    begin
      perform realtime.send(
        pg_catalog.jsonb_build_object(
          'id', '00000000-0000-0000-0000-000000000000',
          'project_id', v_pid,
          'stage', null,
          'actual_pct', null,
          'updated_at', pg_catalog.clock_timestamp(),
          'kind', 'structure'
        ),
        'wbs_changed',
        'project-' || v_pid::text || '-wbs',
        true
      );
    exception when others then
      null; -- 송신 실패가 본 WBS 쓰기를 막지 않는다(0028 정책 유지)
    end;
  end loop;
  return null;
end $$;
revoke all on function public.wbs_items_structure_insert_broadcast() from public, anon, authenticated;
grant execute on function public.wbs_items_structure_insert_broadcast() to service_role;

create function public.wbs_items_structure_update_broadcast() returns trigger
language plpgsql security definer set search_path to '' as $$
declare
  v_pid uuid;
begin
  for v_pid in
    select distinct n.project_id
      from new_rows n
      join old_rows o on o.id = n.id
      where o.parent_id is distinct from n.parent_id
         or o.code is distinct from n.code
         or o.name is distinct from n.name
         or o.sort_order is distinct from n.sort_order
         or o.milestone is distinct from n.milestone
         or o.dev_workflow is distinct from n.dev_workflow
         or o.tags is distinct from n.tags
         or o.assignee_member_id is distinct from n.assignee_member_id
         or o.agent_prompt is distinct from n.agent_prompt
         or o.external_ref is distinct from n.external_ref
         or o.depends is distinct from n.depends
         or o.depends_waived is distinct from n.depends_waived
         or o.model is distinct from n.model
         or o.is_owner_split is distinct from n.is_owner_split
         or o.planned_start is distinct from n.planned_start
         or o.planned_end is distinct from n.planned_end
         or o.weight is distinct from n.weight
  loop
    begin
      perform realtime.send(
        pg_catalog.jsonb_build_object(
          'id', '00000000-0000-0000-0000-000000000000',
          'project_id', v_pid,
          'stage', null,
          'actual_pct', null,
          'updated_at', pg_catalog.clock_timestamp(),
          'kind', 'structure'
        ),
        'wbs_changed',
        'project-' || v_pid::text || '-wbs',
        true
      );
    exception when others then
      null;
    end;
  end loop;
  return null;
end $$;
revoke all on function public.wbs_items_structure_update_broadcast() from public, anon, authenticated;
grant execute on function public.wbs_items_structure_update_broadcast() to service_role;

create function public.wbs_items_structure_delete_broadcast() returns trigger
language plpgsql security definer set search_path to '' as $$
declare
  v_pid uuid;
begin
  -- delete_project 의 전체 삭제 구간에서는 불필요한 브로드캐스트를 보내지 않는다(0058).
  if pg_catalog.current_setting('app.wiki_purge', true) = 'on' then
    return null;
  end if;
  for v_pid in select distinct o.project_id from old_rows o loop
    begin
      perform realtime.send(
        pg_catalog.jsonb_build_object(
          'id', '00000000-0000-0000-0000-000000000000',
          'project_id', v_pid,
          'stage', null,
          'actual_pct', null,
          'updated_at', pg_catalog.clock_timestamp(),
          'kind', 'structure'
        ),
        'wbs_changed',
        'project-' || v_pid::text || '-wbs',
        true
      );
    exception when others then
      null;
    end;
  end loop;
  return null;
end $$;
revoke all on function public.wbs_items_structure_delete_broadcast() from public, anon, authenticated;
grant execute on function public.wbs_items_structure_delete_broadcast() to service_role;

-- ② 트리거 셋 — 기존 0028 wbs_items_broadcast(stage·actual_pct·custom 행 단위)는 그대로 둔다 --------------------------------
create trigger wbs_items_structure_insert_broadcast
  after insert on public.wbs_items
  referencing new table as new_rows
  for each statement execute function public.wbs_items_structure_insert_broadcast();

create trigger wbs_items_structure_update_broadcast
  after update on public.wbs_items
  referencing old table as old_rows new table as new_rows
  for each statement execute function public.wbs_items_structure_update_broadcast();

create trigger wbs_items_structure_delete_broadcast
  after delete on public.wbs_items
  referencing old table as old_rows
  for each statement execute function public.wbs_items_structure_delete_broadcast();

-- ③ 프로젝트 삭제 허용 목록 갱신(0058) — 새 wbs_items 삭제 트리거를 등록한다 ------------------------------------------------
create or replace function public.project_delete_unknown_references() returns text
language sql stable security definer set search_path to '' as $$
  with recursive reach(rel) as (
    select 'public.projects'::pg_catalog.regclass::oid
    union
    select c.conrelid from pg_catalog.pg_constraint c join reach r on c.confrelid = r.rel
     where c.contype = 'f' and c.confdeltype = 'c'
  ),
  found(kind, ident) as (
    select 'fk', cl.relname || '.' || c.conname
      from pg_catalog.pg_constraint c join pg_catalog.pg_class cl on cl.oid = c.conrelid
     where c.contype = 'f' and c.confdeltype <> 'c' and c.confrelid in (select rel from reach)
    union all
    select 'trigger', cl.relname || '.' || g.tgname
      from pg_catalog.pg_trigger g join pg_catalog.pg_class cl on cl.oid = g.tgrelid
     where not g.tgisinternal and g.tgenabled <> 'D' and (g.tgtype & 8) <> 0 and g.tgrelid in (select rel from reach)
  )
  select pg_catalog.string_agg(f.kind || ':' || f.ident, ', ' order by f.kind, f.ident)
    from found f
   where (f.kind, f.ident) not in (values
     ('fk', 'area_teams.area_teams_team_id_fkey'), ('fk', 'project_member_teams.project_member_teams_team_id_fkey'),
     ('fk', 'weekly_report_rows.weekly_report_rows_area_fk'), ('fk', 'minute_folders.minute_folders_team_id_fkey'),
     ('fk', 'attendance_records.attendance_member_project_fk'), ('fk', 'issue_assignees.issue_assignees_member_project_fk'),
     ('fk', 'meeting_attendees.meeting_attendees_member_project_fk'), ('fk', 'issues.issues_assignee_project_fk'),
     ('fk', 'wbs_items.wbs_items_assignee_member_fk'), ('fk', 'wiki_items.wiki_items_owner_project_fk'),
     ('fk', 'issues.issues_area_fk'), ('fk', 'issue_major_processes.issue_major_processes_area_fk'),
     ('fk', 'issues.issues_major_process_fk'), ('fk', 'wiki_items.wiki_items_topic_project_fk'),
     ('fk', 'wbs_stage_approvals.wbs_stage_approvals_order_id_fkey'), ('fk', 'wbs_stage_approvals.wbs_stage_approvals_report_id_fkey'),
     ('fk', 'agent_work_orders.agent_work_orders_wbs_item_id_fkey'), ('fk', 'wiki_change_events.wiki_change_events_source_fk'),
     ('fk', 'wiki_change_events.wiki_change_events_wiki_item_id_fkey'), ('fk', 'wiki_questions.wiki_questions_topic_project_fk'),
     ('fk', 'wiki_topics.wiki_topics_parent_project_fk'),
     ('fk', 'minutes.minutes_project_fk'), ('fk', 'minutes.minutes_meeting_id_fkey'), ('fk', 'minutes.minutes_folder_id_fkey'),
     ('fk', 'minutes.minutes_team_id_fkey'),
     ('fk', 'usage_events.usage_events_project_id_fkey'),
     ('fk', 'integration_credentials.integration_credentials_default_project_id_fkey'),
     ('fk', 'integration_credentials.integration_credentials_default_team_id_fkey'),
     ('trigger', 'command_receipts.command_receipts_worm'), ('trigger', 'project_settings_history.project_settings_history_worm'),
     ('trigger', 'project_settings.project_settings_keep_row'), ('trigger', 'wiki_topic_revisions.wiki_topic_revisions_immutable_trg'),
     ('trigger', 'minute_folders.minute_folders_kind_guard'), ('trigger', 'project_members.authz_events_record'),
     ('trigger', 'wbs_items.wbs_items_structure_delete_broadcast'))
$$;

-- ④ 사후검사 -------------------------------------------------------------------------------------------------------------
do $$
declare
  v_unknown text;
begin
  if not exists (select 1 from pg_trigger where tgrelid = 'public.wbs_items'::regclass and tgname = 'wbs_items_broadcast' and not tgisinternal) then
    raise exception 'WBS_STRUCTURE_REALTIME_POSTCHECK: 기존 wbs_items_broadcast 트리거가 없다';
  end if;
  if not exists (select 1 from pg_trigger where tgrelid = 'public.wbs_items'::regclass and tgname = 'wbs_items_structure_insert_broadcast' and not tgisinternal)
     or not exists (select 1 from pg_trigger where tgrelid = 'public.wbs_items'::regclass and tgname = 'wbs_items_structure_update_broadcast' and not tgisinternal)
     or not exists (select 1 from pg_trigger where tgrelid = 'public.wbs_items'::regclass and tgname = 'wbs_items_structure_delete_broadcast' and not tgisinternal) then
    raise exception 'WBS_STRUCTURE_REALTIME_POSTCHECK: 구조 브로드캐스트 트리거가 빠졌다';
  end if;
  if has_function_privilege('anon', 'public.wbs_items_structure_insert_broadcast()', 'execute')
     or has_function_privilege('authenticated', 'public.wbs_items_structure_insert_broadcast()', 'execute')
     or has_function_privilege('anon', 'public.wbs_items_structure_update_broadcast()', 'execute')
     or has_function_privilege('authenticated', 'public.wbs_items_structure_update_broadcast()', 'execute')
     or has_function_privilege('anon', 'public.wbs_items_structure_delete_broadcast()', 'execute')
     or has_function_privilege('authenticated', 'public.wbs_items_structure_delete_broadcast()', 'execute') then
    raise exception 'WBS_STRUCTURE_REALTIME_POSTCHECK: 트리거 도우미 실행권이 열려 있다';
  end if;
  v_unknown := public.project_delete_unknown_references();
  if v_unknown is not null then
    raise exception 'WBS_STRUCTURE_REALTIME_POSTCHECK: project_delete_unknown_references 미등록: %', v_unknown;
  end if;
end $$;

commit;
