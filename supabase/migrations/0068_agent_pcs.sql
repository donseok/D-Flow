-- 개인 작업의 담당자는 그대로 두고, 실제 실행 권한은 착수에 쓴 연결 키에 묶는다.
-- 이름/호스트는 사람이 바꿀 수 있어 소유권 판정에 쓰지 않는다.
create table public.agent_pc_checks (
  project_id uuid not null references public.projects(id) on delete cascade,
  credential_id uuid not null references public.integration_credentials(id) on delete cascade,
  installation_id uuid not null,
  os text not null check (os in ('macos','wsl','linux')),
  checks jsonb not null check (jsonb_typeof(checks) = 'object'),
  checked_at timestamptz not null default now(),
  primary key (project_id, credential_id)
);
alter table public.agent_pc_checks enable row level security;
revoke all on public.agent_pc_checks from public, anon, authenticated;
grant select, insert, update, delete on public.agent_pc_checks to service_role;

create function public.check_pc_binding() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and old.installation_id <> new.installation_id then
    raise exception 'PC_KEY_ALREADY_BOUND' using errcode = '23505';
  end if;
  new.checked_at := clock_timestamp();
  return new;
end;
$$;
revoke all on function public.check_pc_binding() from public, anon, authenticated;
create trigger check_pc_binding before insert or update on public.agent_pc_checks
  for each row execute function public.check_pc_binding();

-- 키 폐기·삭제로 기존 주문이 다른 PC에 저절로 풀려서는 안 된다. 의도적으로 FK를 걸지 않는다.
alter table public.agent_work_orders add column claimed_by_credential_id uuid;
alter table public.agent_work_reports add column reporting_credential_id uuid;

create function public.apply_pc_workflow_event(
  p_event text, p_actor uuid, p_order_id uuid, p_agent text, p_agent_user_id uuid, p_pc_key uuid
) returns jsonb language plpgsql set search_path = '' as $$
declare
  v_key uuid;
  v_status text;
  v_project uuid;
  v_result jsonb;
begin
  if p_event is null or p_event not in ('claim','release','report_completion')
     or p_actor is null or p_actor is distinct from p_agent_user_id or p_pc_key is null then
    raise exception 'invalid pc event' using errcode = '22023';
  end if;
  select claimed_by_credential_id, status, project_id into v_key, v_status, v_project
    from public.agent_work_orders where id = p_order_id for update;
  if not found or (p_event <> 'claim' and v_key is not null and v_key <> p_pc_key)
     or not exists (
       select 1 from public.integration_credentials c join public.projects p on p.id = v_project
       where c.id = p_pc_key and c.owner_user_id = p_actor and c.kind = 'agent_runner'
         and c.enabled and c.revoked_at is null and c.expires_at > now()
         and c.workspace_id = p.workspace_id and (c.project_ids is null or v_project = any(c.project_ids))
         and c.scopes && array['work:claim','work:report']::text[]
     ) then
    return jsonb_build_object('ok',false,'conflict',true,'reason','conflict','order_status',v_status);
  end if;
  v_result := public.apply_workflow_event(p_event => p_event, p_actor => p_actor, p_order_id => p_order_id,
      p_agent => p_agent, p_agent_user_id => p_agent_user_id);
  if (v_result->>'ok')::boolean and p_event in ('claim','release') then
    update public.agent_work_orders set claimed_by_credential_id =
        case when p_event = 'claim' then p_pc_key else null end
      where id = p_order_id;
  end if;
  return v_result;
end;
$$;
revoke all on function public.apply_pc_workflow_event(text,uuid,uuid,text,uuid,uuid) from public, anon, authenticated;
grant execute on function public.apply_pc_workflow_event(text,uuid,uuid,text,uuid,uuid) to service_role;

-- API가 주문을 읽은 직후 반납과 재착수가 일어나더라도 다른 PC의 보고를 남기지 않는다.
create function public.guard_pc_report() returns trigger
language plpgsql set search_path = '' as $$
declare v_order public.agent_work_orders%rowtype;
begin
  select * into v_order from public.agent_work_orders where id = new.work_order_id for update;
  if (v_order.claimed_by_credential_id is not null or new.reporting_credential_id is not null) and
    (v_order.status <> 'claimed' or v_order.claimed_by_user_id is distinct from new.actor_user_id or
     (v_order.claimed_by_credential_id is not null and v_order.claimed_by_credential_id is distinct from new.reporting_credential_id)) then
    raise exception 'PC_CLAIM_CHANGED' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
revoke all on function public.guard_pc_report() from public, anon, authenticated;
create trigger guard_pc_report before insert on public.agent_work_reports for each row execute function public.guard_pc_report();

-- 같은 호스트 이름·에이전트 이름을 쓰는 PC라도 감시 신호가 충돌하지 않는다.
alter table public.agent_watchers
  add column credential_id uuid,
  drop constraint agent_watchers_workspace_user_agent_key,
  add constraint agent_watchers_pc_key unique nulls not distinct (workspace_id,user_id,agent,credential_id,project_id);
