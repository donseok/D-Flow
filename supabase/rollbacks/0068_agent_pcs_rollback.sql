drop trigger guard_pc_report on public.agent_work_reports;
drop function public.guard_pc_report();
drop function public.apply_pc_workflow_event(text,uuid,uuid,text,uuid,uuid);
alter table public.agent_work_reports drop column reporting_credential_id;
alter table public.agent_work_orders drop column claimed_by_credential_id;
drop table public.agent_pc_checks;
drop function public.check_pc_binding();
-- 이전 유일 키로 합칠 때 일시적인 감시 신호 중 가장 최근 것만 남긴다.
lock table public.agent_watchers in access exclusive mode;
delete from public.agent_watchers a using public.agent_watchers b
  where a.workspace_id = b.workspace_id and a.user_id = b.user_id and a.agent = b.agent
    and (a.last_seen_at, a.id) < (b.last_seen_at, b.id);
alter table public.agent_watchers
  drop constraint agent_watchers_pc_key,
  drop column credential_id,
  add constraint agent_watchers_workspace_user_agent_key unique (workspace_id,user_id,agent);
