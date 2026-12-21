-- Project completion is derived from leaf progress. Keep the authenticated
-- identity so guard_workflow_actual still enforces approvals and agent locks.
create function public.force_complete_project(p_project_id uuid, p_expected_name text)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  project_name text;
  changed integer;
begin
  if actor is null or not public.is_project_admin(p_project_id) then
    raise exception using errcode = '42501', message = 'AUTHZ_FORBIDDEN';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('wbs-import:' || p_project_id::text, 0));
  select name into project_name from public.projects where id = p_project_id for update;
  if not found or nullif(btrim(p_expected_name), '') is null
    or btrim(project_name) is distinct from btrim(p_expected_name) then
    raise exception 'PROJECT_NAME_MISMATCH';
  end if;
  perform id from public.wbs_items where project_id = p_project_id order by id for update;
  if not found then
    -- An empty project needs one real leaf for progress and lifecycle reports.
    insert into public.wbs_items(project_id, code, name, milestone)
      values (p_project_id, '1', '프로젝트 완료', true);
  end if;
  if exists (select 1 from public.agent_work_orders where project_id = p_project_id
             and status in ('ready','claimed','reported')) then
    raise exception 'WORKFLOW_ACTUAL_LOCKED';
  end if;
  with leaves as (
    select w.id, w.actual_pct from public.wbs_items w
    where w.project_id = p_project_id and w.actual_pct is distinct from 100
      and not exists (select 1 from public.wbs_items c where c.project_id = p_project_id and c.parent_id = w.id)
  ), updated as (
    update public.wbs_items w set actual_pct = 100, updated_at = now()
    from leaves l where w.id = l.id and w.project_id = p_project_id
    returning w.id, l.actual_pct as previous
  )
  insert into public.change_logs(user_id, wbs_item_id, field, old_value, new_value)
    select actor, id, 'actual_pct', previous::text, '100' from updated;
  get diagnostics changed = row_count;
  return changed;
end $$;
revoke all on function public.force_complete_project(uuid,text) from public, anon;
grant execute on function public.force_complete_project(uuid,text) to authenticated;
