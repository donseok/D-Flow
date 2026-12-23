-- 담당자 본인의 실적·산출물 입력 — "담당 팀이 내 팀"만 보던 규칙에 "담당자가 나"를 더한다.
-- 왜: 작업에 담당자만 정하고 담당 팀을 비워 둘 수 있다(WBS 표의 담당자 칸, 회의록에서 등록한 작업). 멤버의 쓰기 규칙은 팀만 보므로,
--   자기가 담당자로 적힌 작업인데도 실적·산출물·첨부를 넣지 못하고 관리자에게 부탁해야 했다.
-- 새 규칙 — 쓰는 사람(관리자는 예전처럼 전부): 그 프로젝트의 멤버(권한 칸이 찬 활성 명단) ∧ (담당 팀이 내 팀 ∨ 담당자가 나).
--   작업 행(실적·산출물·추가 필드)은 맨 아래 작업이라는 조건이 그대로 붙고, 첨부는 예전처럼 상위 작업에도 된다.
-- 무엇:
--   ① 정책 member_update_actual — using·with check 의 팀 조건 옆에 담당자 조건.
--   ② can_attach(item) — 같은 조건. 첨부 표의 정책 둘과 deliverables 버킷의 정책 셋이 이 함수만 보므로 함께 열린다.
-- 왜 item_owned_by_my_team 같은 도우미를 만들지 않고 열을 바로 견주나:
--   · 담당 팀은 다른 표(item_owners)에 있어 DEFINER 도우미가 있어야 정책이 돌지 않지만, 담당자는 이 행의 열이라 읽으러 갈 데가 없다.
--   · with check 가 "바뀐 뒤의 담당자"를 본다. 표를 다시 읽는 도우미는 문장이 시작될 때의 옛 값을 읽어, 남에게 넘기는 쓰기도 통과시킨다.
--   · 2,000줄에서 재 보니 도우미 0.26초, 열 비교 0.16초다. 담당자가 빈 줄은 함수를 부르지도 않는다. 세션에 열리는 함수도 늘지 않는다.
-- my_member_id 는 명단에 없거나 꺼졌거나 워크스페이스를 떠났거나 보관된 곳이면 null 이다. 담당자 빈 칸과 그 null 이 "같다"로 읽히지 않게
--   빈 칸을 먼저 거르고, 견준 결과의 null 은 false 로 닫는다.
-- 넓어지지 않는 것: 멤버가 고칠 수 있는 열(guard_non_admin_column_scope — 담당자를 자기로 바꿔 권한을 얻지 못한다),
--   맡긴 작업과 여러 단계 승인의 실적 100(guard_workflow_actual), 단계·위임 열(guard_workflow_columns).
-- 앱 짝: canEditActual·canAttachDeliverable·canEditDeliverable 과 updateActual·updateDeliverable·requireAttachPermission.
--   이 파일을 먼저 적용한다. 코드가 먼저 나가면 담당자에게 입력 칸이 열리는데 저장이 0행으로 거부된다.
-- 데이터: 한 줄도 바꾸지 않는다. 새로 열리는 작업 수를 NOTICE 로 남긴다.
-- 롤백: supabase/rollbacks/*_assignee_actual_rollback.sql — 정책과 함수를 팀 규칙만으로 되돌린다.

begin;

-- ① 작업 행 ------------------------------------------------------------------------------------------------------------
drop policy member_update_actual on public.wbs_items;
create policy member_update_actual on public.wbs_items for update to authenticated
  using (public.is_project_member(project_id) and public.wbs_is_leaf(id)
         and (public.item_owned_by_my_team(id, project_id)
              or (assignee_member_id is not null and coalesce(assignee_member_id = public.my_member_id(project_id), false))))
  with check (public.is_project_member(project_id) and public.wbs_is_leaf(id)
         and (public.item_owned_by_my_team(id, project_id)
              or (assignee_member_id is not null and coalesce(assignee_member_id = public.my_member_id(project_id), false))));

-- ② 첨부 ---------------------------------------------------------------------------------------------------------------
-- create or replace 라 실행권(authenticated·service_role)은 그대로다. 보관·소속은 두 등급 함수와 my_member_id·my_team_ids 가 뿌리에서 거른다.
create or replace function public.can_attach(item uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.wbs_items w
     where w.id = item
       and (public.is_project_admin(w.project_id)
         or (public.is_project_member(w.project_id)
             and ((w.assignee_member_id is not null
                   and coalesce(w.assignee_member_id = public.my_member_id(w.project_id), false))
                  or exists (select 1 from public.item_owners o
                              where o.wbs_item_id = item
                                and o.team_id in (select public.my_team_ids(w.project_id)))))))
$$;

-- 사후 검사 --------------------------------------------------------------------------------------------------------------
do $$
declare
  r record;
  v_missing text;
  v_actual boolean;
  v_checked integer := 0;
  v_opened bigint;
begin
  -- A. 정책의 두 술어가 네 조건을 모두 지녔다. 다른 정책은 늘거나 줄지 않았다
  select pg_catalog.string_agg(x.side || ':' || x.token, ', ') into v_missing
    from (select s.side, s.body, t.token
            from pg_catalog.pg_policies p
            cross join lateral (values ('using', p.qual), ('with check', p.with_check)) as s(side, body)
            cross join unnest(array['is_project_member(project_id)', 'wbs_is_leaf(id)', 'item_owned_by_my_team(id, project_id)',
                                    'assignee_member_id IS NOT NULL', 'my_member_id(project_id)']) as t(token)
           where p.schemaname = 'public' and p.tablename = 'wbs_items' and p.policyname = 'member_update_actual'
             and p.cmd = 'UPDATE' and p.roles = '{authenticated}') x
   where pg_catalog.strpos(coalesce(x.body, ''), x.token) = 0;
  if v_missing is not null
     or (select count(*) from pg_catalog.pg_policies p where p.schemaname = 'public' and p.tablename = 'wbs_items' and p.cmd in ('UPDATE', 'ALL')) <> 2
     or not exists (select 1 from pg_catalog.pg_policies p where p.schemaname = 'public' and p.tablename = 'wbs_items'
                     and p.policyname = 'member_update_actual' and p.cmd = 'UPDATE' and p.roles = '{authenticated}') then
    raise exception using errcode = '23514', message = 'ASSIGNEE_ACTUAL_POSTCHECK',
      detail = pg_catalog.format('작업 행의 멤버 쓰기 정책이 기대와 다르다(빠진 조건: %s)', coalesce(v_missing, '없음'));
  end if;
  -- B. can_attach — DEFINER·빈 search_path, 등급 판정이 남아 있다, 익명과 PUBLIC 에 열리지 않았다
  if not exists (select 1 from pg_catalog.pg_proc p
                  where p.oid = 'public.can_attach(uuid)'::regprocedure and p.prosecdef and p.provolatile = 's'
                    and p.proconfig @> array['search_path=""']
                    and pg_catalog.strpos(p.prosrc, 'public.is_project_admin(') > 0
                    and pg_catalog.strpos(p.prosrc, 'public.is_project_member(') > 0
                    and pg_catalog.strpos(p.prosrc, 'public.my_team_ids(') > 0
                    and pg_catalog.strpos(p.prosrc, 'public.my_member_id(') > 0)
     or pg_catalog.has_function_privilege('anon', 'public.can_attach(uuid)', 'execute')
     or exists (select 1 from pg_catalog.pg_proc p, pg_catalog.aclexplode(p.proacl) a
                 where p.oid = 'public.can_attach(uuid)'::regprocedure and a.grantee = 0 and a.privilege_type = 'EXECUTE')
     or not pg_catalog.has_function_privilege('authenticated', 'public.can_attach(uuid)', 'execute') then
    raise exception using errcode = '23514', message = 'ASSIGNEE_ACTUAL_POSTCHECK', detail = 'can_attach 의 속성·본문·실행권이 기대와 다르다';
  end if;
  -- C. 실제 담당자(최대 200명)로 돌려, 등급에서 바로 계산한 답과 견준다. 되도록 자기 팀이 맡지 않은 작업을 골라 새 갈래를 본다.
  --    담당자가 하나도 없는 DB 에서는 0명으로 지나간다 — 자료가 있는 DB 에서도 롤백 뒤 다시 적용해 본다.
  for r in
    select distinct on (w.assignee_member_id) w.id as item, pe.user_id,
           (ws.archived_at is null
            and (exists (select 1 from public.platform_admins a where a.user_id = pe.user_id)
              or exists (select 1 from public.workspace_members m
                          where m.workspace_id = p.workspace_id and m.user_id = pe.user_id
                            and (m.role = 'admin' or (pm.active and pe.active and pm.access_role is not null))))) as expected
      from public.wbs_items w
      join public.project_members pm on pm.id = w.assignee_member_id
      join public.people pe on pe.id = pm.person_id and pe.user_id is not null
      join public.projects p on p.id = w.project_id
      join public.workspaces ws on ws.id = p.workspace_id
     order by w.assignee_member_id,
              exists (select 1 from public.item_owners o join public.project_member_teams t on t.team_id = o.team_id
                       where o.wbs_item_id = w.id and t.member_id = w.assignee_member_id), w.id
     limit 200
  loop
    -- auth.uid() 는 요청 클레임을 읽는다 — 이 트랜잭션 안에서만 바꾼다
    perform pg_catalog.set_config('request.jwt.claim.sub', r.user_id::text, true);
    perform pg_catalog.set_config('request.jwt.claims', pg_catalog.json_build_object('sub', r.user_id, 'role', 'authenticated')::text, true);
    v_actual := public.can_attach(r.item);
    if v_actual is distinct from r.expected then
      raise exception using errcode = '23514', message = 'ASSIGNEE_ACTUAL_POSTCHECK',
        detail = pg_catalog.format('담당자의 첨부 판정이 기대와 다르다(작업 %s): 기대 %s, 실제 %s', r.item, r.expected, v_actual);
    end if;
    v_checked := v_checked + 1;
  end loop;
  perform pg_catalog.set_config('request.jwt.claim.sub', '', true);
  perform pg_catalog.set_config('request.jwt.claims', '', true);

  select count(*) into v_opened
    from public.wbs_items w
    join public.project_members pm on pm.id = w.assignee_member_id and pm.active and pm.access_role = 'member'
    join public.people pe on pe.id = pm.person_id and pe.active and pe.user_id is not null
   where public.wbs_is_leaf(w.id)
     and not exists (select 1 from public.item_owners o join public.project_member_teams t on t.team_id = o.team_id
                      where o.wbs_item_id = w.id and t.member_id = pm.id);
  raise notice 'assignee_actual: 사후 검사 통과 — 담당자 %명으로 견줬다. 담당자 본인에게 새로 열린 맨 아래 작업 %개', v_checked, v_opened;
end $$;

commit;
