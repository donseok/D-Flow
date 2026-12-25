-- 0073 롤백 — 위험 ↔ 이슈 연결 표(issue_risk_links)를 지운다.
-- 앱을 먼저 되돌린다 — 앱이 이 표를 읽는 동안 지우면 포트폴리오가 이슈 등록 여부를 확인하지 못하고 등록이 실패한다.
-- 멈춤 ISSUE_RISK_LINKS_ROLLBACK_BLOCKED(23514): 연결이 한 행이라도 있으면 아무것도 바꾸지 않는다 — 어느 이슈가 어느 위험의 조치인지는 이 표에만 있다.
--   조치: 덤프를 떠 두고, 버려도 되는지 확인한 뒤 표를 비우고 다시 돈다.
-- 되돌리지 않는 데이터: 현황판에서 등록한 이슈(issues) — 손으로 등록한 이슈와 같은 행이라 그대로 남는다.
begin;

do $$
declare
  v_n bigint;
begin
  select count(*) into v_n from public.issue_risk_links;
  if v_n > 0 then
    raise exception using errcode = '23514', message = 'ISSUE_RISK_LINKS_ROLLBACK_BLOCKED',
      detail = pg_catalog.format('위험 연결 %s행이 남아 있다 — 지우면 어느 위험의 조치인지가 사라진다', v_n);
  end if;
end $$;

drop table public.issue_risk_links;

commit;
