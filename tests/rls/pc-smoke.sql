-- fixture.sql + fixture-ws.sql 다음, 호출측 트랜잭션에서 실행하고 롤백한다.
do $$
declare
  u uuid := '00000000-0000-0000-7e57-0000000000a3';
  p uuid := '00000000-0000-0000-7e57-0000000000c1';
  a uuid := '00000000-0000-0000-7e57-00000000f702';
  b uuid := gen_random_uuid();
  o uuid := gen_random_uuid();
  r jsonb;
begin
  insert into public.integration_credentials(id,workspace_id,kind,name,token_prefix,token_hash,expires_at,owner_user_id,scopes,project_ids)
    select b,workspace_id,kind,'rls-second','RlsTestPc002',repeat('c',64),expires_at,u,scopes,project_ids
    from public.integration_credentials where id=a;
  insert into public.agent_work_orders(id,project_id,status) values(o,p,'ready');
  insert into public.agent_watchers(user_id,agent,project_id,credential_id) values(u,'shared',p,a),(u,'shared',p,b);
  delete from public.agent_watchers where user_id=u and credential_id=b and agent='shared';
  assert (select count(*)=1 from public.agent_watchers where user_id=u and agent='shared');
  begin
    insert into public.agent_pc_checks(project_id,credential_id,installation_id,os,checks) values(p,a,gen_random_uuid(),'linux','{}')
      on conflict(project_id,credential_id) do update set installation_id=excluded.installation_id;
    raise exception 'copied key';
  exception when unique_violation then
    assert sqlerrm = 'PC_KEY_ALREADY_BOUND';
  end;
  r := public.apply_pc_workflow_event('claim',u,o,'same',u,a);
  assert r->>'ok'='true',r::text;
  assert public.apply_pc_workflow_event('claim',u,o,'same',u,b)->>'ok'='false';
  assert public.apply_pc_workflow_event('release',u,o,null,u,b)->>'ok'='false';
  assert public.apply_pc_workflow_event('report_completion',u,o,null,u,b)->>'ok'='false';
  assert public.apply_pc_workflow_event('release',u,o,null,u,a)->>'ok'='true';
  assert public.apply_pc_workflow_event('claim',u,o,'same',u,b)->>'ok'='true';
  begin
    insert into public.agent_work_reports(work_order_id,kind,percent,summary,agent,actor_user_id,reporting_credential_id)
      values (o,'progress',50,'old','same',u,a);
    raise exception 'old pc reported';
  exception when raise_exception then
    assert sqlerrm = 'PC_CLAIM_CHANGED',sqlerrm;
  end;
  insert into public.agent_work_reports(work_order_id,kind,percent,summary,agent,actor_user_id,reporting_credential_id)
    values (o,'completion',100,'new','same',u,b);
  assert public.apply_pc_workflow_event('report_completion',u,o,null,u,b)->>'ok'='true';

  -- 실제 WBS 리프 항목에 연결된 주문도 set search_path = '' 아래에서 단계·실적·이력 전이가 정상 동작한다.
  declare
    o2 uuid := gen_random_uuid();
    leaf uuid := '00000000-0000-0000-7e57-0000000000f1';
  begin
    update public.wbs_items set dev_workflow = true, stage = 'as', actual_pct = 0, tags = array['agent'] where id = leaf;
    insert into public.agent_work_orders(id,project_id,wbs_item_id,status) values(o2,p,leaf,'ready');
    assert public.apply_pc_workflow_event('claim',u,o2,'pc-a',u,a)->>'ok'='true';
    assert (select stage = 'ip' from public.wbs_items where id = leaf);
    assert (select claimed_by_credential_id = a from public.agent_work_orders where id = o2);
    assert public.apply_pc_workflow_event('release',u,o2,null,u,b)->>'ok'='false';
    assert public.apply_pc_workflow_event('release',u,o2,null,u,a)->>'ok'='true';
    assert (select stage = 'as' from public.wbs_items where id = leaf);
    assert (select claimed_by_credential_id is null from public.agent_work_orders where id = o2);
    assert public.apply_pc_workflow_event('claim',u,o2,'pc-b',u,b)->>'ok'='true';
    insert into public.agent_work_reports(work_order_id,kind,percent,summary,agent,actor_user_id,reporting_credential_id)
      values (o2,'completion',100,'done','pc-b',u,b);
    assert public.apply_pc_workflow_event('report_completion',u,o2,null,u,b)->>'ok'='true';
    assert (select stage = 'im' from public.wbs_items where id = leaf);
  end;

  -- 프로젝트 삭제 가드가 새 표(agent_pc_checks)와 충돌하지 않는다.
  assert public.project_delete_unknown_references() is null;
end;
$$;
