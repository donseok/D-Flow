-- 0062_wbs_structure_realtime_rollback.sql
-- 0062 의 구조·메타 브로드캐스트 트리거 셋과 함수를 제거하고 project_delete_unknown_references() 를 0058 목록으로 되돌린다.
begin;

drop trigger if exists wbs_items_structure_insert_broadcast on public.wbs_items;
drop trigger if exists wbs_items_structure_update_broadcast on public.wbs_items;
drop trigger if exists wbs_items_structure_delete_broadcast on public.wbs_items;

drop function if exists public.wbs_items_structure_insert_broadcast();
drop function if exists public.wbs_items_structure_update_broadcast();
drop function if exists public.wbs_items_structure_delete_broadcast();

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
     ('trigger', 'minute_folders.minute_folders_kind_guard'), ('trigger', 'project_members.authz_events_record'))
$$;

do $$
declare
  v_unknown text;
begin
  v_unknown := public.project_delete_unknown_references();
  if v_unknown is not null then
    raise exception 'WBS_STRUCTURE_REALTIME_ROLLBACK_POSTCHECK: project_delete_unknown_references 미등록: %', v_unknown;
  end if;
end $$;

commit;
