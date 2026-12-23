-- 롤백 — 담당자 본인의 입력을 닫고 "담당 팀이 내 팀"만 보는 규칙으로 되돌린다.
-- 앱을 먼저 되돌린다. 새 앱을 둔 채 돌리면 담당자에게 입력 칸이 열리는데 저장이 "권한이 없습니다"로 거부된다(새는 것은 없다).
-- 데이터는 바꾸지 않는다 — 담당자가 그동안 넣은 실적·산출물·첨부는 남는다. 그 사람은 자기가 올린 첨부를 더는 읽거나 지우지 못한다.
begin;

drop policy member_update_actual on public.wbs_items;
create policy member_update_actual on public.wbs_items for update to authenticated
  using (public.is_project_member(project_id) and public.wbs_is_leaf(id) and public.item_owned_by_my_team(id, project_id))
  with check (public.is_project_member(project_id) and public.wbs_is_leaf(id) and public.item_owned_by_my_team(id, project_id));

create or replace function public.can_attach(item uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.wbs_items w
     where w.id = item
       and (public.is_project_admin(w.project_id)
         or (public.is_project_member(w.project_id)
             and exists (select 1 from public.item_owners o
                          where o.wbs_item_id = item
                            and o.team_id in (select public.my_team_ids(w.project_id))))))
$$;

do $$
begin
  if exists (select 1 from pg_catalog.pg_policies p
              where p.schemaname = 'public' and p.tablename = 'wbs_items' and p.policyname = 'member_update_actual'
                and pg_catalog.strpos(p.qual || ' ' || p.with_check, 'assignee_member_id') > 0)
     or exists (select 1 from pg_catalog.pg_proc p
                 where p.oid = 'public.can_attach(uuid)'::regprocedure and pg_catalog.strpos(p.prosrc, 'assignee_member_id') > 0) then
    raise exception using errcode = '23514', message = 'ASSIGNEE_ACTUAL_ROLLBACK_POSTCHECK', detail = '담당자 조건이 남아 있다';
  end if;
end $$;

commit;
