-- 0073_issue_risk_links.sql
-- 위험 ↔ 이슈 연결 — 아침 현황판(포트폴리오)의 위험 줄에서 등록한 이슈를 다음 날 같은 줄에 잇는다(설계 docs/superpowers/specs/2026-12-25-morning-board-design.md §5).
-- 왜: 위험은 매번 계산해 내는 것이라 행이 없다. 어느 이슈가 어느 위험의 조치인지는 이 표에만 있다. issue_links 는 회의록 버전·문단 열이 전부
--     NOT NULL 이라 위험에는 채울 값이 없다.
-- 무엇:
--   ① 표 issue_risk_links — 이슈 하나에 위험 열쇠 하나(issue_id 유일). 등록 당시의 제목·설명 사본을 함께 남긴다("등록할 때 3건 → 지금 5건").
--      참조는 이슈 하나(CASCADE — 등록을 되돌리거나 이슈를 지우면 함께 사라진다). 열쇠의 목록은 앱(RISK_KEY_RE)이 정본이라 여기서는 빈 값만 막는다.
--   ② 권한 — 읽기 정책 하나(issues 와 같은 읽기 범위)와 세션의 INSERT 하나(그 프로젝트 멤버가 자기가 만든 이슈에만, 다섯 열만). UPDATE·DELETE 는 없다.
--      service_role 이나 RPC 를 거치지 않는다 — 등록 액션이 이슈와 같은 세션으로 넣는다.
--   ③ 사후검사 ISSUE_RISK_LINKS_POSTCHECK.
-- 되돌리기: supabase/rollbacks/ 의 같은 이름 파일. 앱을 먼저 되돌린다.
begin;

-- ① 표 -------------------------------------------------------------------------------------------------------------------
create table public.issue_risk_links (
  id uuid primary key default gen_random_uuid(),
  issue_id uuid not null constraint issue_risk_links_issue_uidx unique,
  project_id uuid not null,
  risk_key text not null constraint issue_risk_links_key_check check (btrim(risk_key) <> '' and char_length(risk_key) <= 120),
  title_snapshot text not null constraint issue_risk_links_title_check check (btrim(title_snapshot) <> '' and char_length(title_snapshot) <= 300),
  detail_snapshot text not null default '' constraint issue_risk_links_detail_check check (char_length(detail_snapshot) <= 1000),
  created_at timestamptz not null default now(),
  constraint issue_risk_links_issue_project_fk foreign key (issue_id, project_id)
    references public.issues(id, project_id) on delete cascade
);
create index issue_risk_links_project_key_idx on public.issue_risk_links (project_id, risk_key);

-- ② 권한·정책 — 기본 권한이 새 표에 준 세션 권한을 걷고 필요한 것만 다시 준다 -----------------------------------------------------
revoke all on public.issue_risk_links from public, anon, authenticated;
grant all on public.issue_risk_links to service_role;
grant select on public.issue_risk_links to authenticated;
grant insert (issue_id, project_id, risk_key, title_snapshot, detail_snapshot) on public.issue_risk_links to authenticated;
alter table public.issue_risk_links enable row level security;
create policy issue_risk_links_ws_read on public.issue_risk_links for select to authenticated
  using (project_id in (select public.accessible_project_ids()));
create policy member_insert_own_issue_risk_links on public.issue_risk_links for insert to authenticated
  with check (public.is_project_member(project_id)
              and exists (select 1 from public.issues i where i.id = issue_id and i.created_by = auth.uid()));

-- ③ 사후검사 — 카탈로그만 읽는다(행을 보지 않는다) --------------------------------------------------------------------------------
do $$
declare
  v text;
begin
  if not (select c.relrowsecurity from pg_class c where c.oid = 'public.issue_risk_links'::regclass) then
    raise exception 'ISSUE_RISK_LINKS_POSTCHECK: RLS 가 꺼져 있다';
  end if;
  if not has_table_privilege('authenticated', 'public.issue_risk_links', 'SELECT')
     or not has_column_privilege('authenticated', 'public.issue_risk_links', 'issue_id', 'INSERT')
     or has_column_privilege('authenticated', 'public.issue_risk_links', 'created_at', 'INSERT')
     or has_table_privilege('authenticated', 'public.issue_risk_links', 'INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN')
     or has_any_column_privilege('authenticated', 'public.issue_risk_links', 'UPDATE, REFERENCES')
     or has_table_privilege('anon', 'public.issue_risk_links', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN')
     or has_any_column_privilege('anon', 'public.issue_risk_links', 'SELECT, INSERT, UPDATE, REFERENCES') then
    raise exception 'ISSUE_RISK_LINKS_POSTCHECK: 세션 권한이 SELECT 와 다섯 열의 INSERT 가 아니다';
  end if;
  v := public.project_delete_unknown_references();
  if v is not null then raise exception 'ISSUE_RISK_LINKS_POSTCHECK: delete_project 가 모르는 참조·삭제 트리거가 생겼다: %', v; end if;
end $$;

commit;
