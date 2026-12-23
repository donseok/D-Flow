-- 0071_project_read_scope.sql
-- 프로젝트 읽기 범위 — "워크스페이스 소속이면 그 워크스페이스의 모든 프로젝트를 읽는다"를 "명단에 오른 프로젝트만 읽는다"로 바꾼다.
-- 왜: 2026-12-23 운영 보고 — 한 프로젝트의 멤버 계정으로 들어가면 같은 워크스페이스의 다른 프로젝트가 전부 보였다. 버그가 아니라 규칙이 그랬다:
--   can_read_project(pid) 는 "플랫폼 관리자 ∨ 그 워크스페이스 멤버", accessible_project_ids() 는 "내 워크스페이스의 프로젝트 전부"였고,
--   projects.is_private 는 화면에서만 숨기는 표시였다(RLS 는 그 열을 보지 않았다 — 숨긴 프로젝트의 행도 API 로는 그대로 읽혔다).
-- 새 규칙 — 프로젝트를 읽는 사람(전부 "그 워크스페이스가 보관되지 않았을 때"):
--   ① 플랫폼 관리자
--   ② 그 워크스페이스의 관리자(프로젝트 관리자를 승계한다 — 예전과 같다)
--   ③ 그 프로젝트 명단에 활성 행이 있는 계정(project_members.active ∧ people.active ∧ people.user_id = 본인)이면서 그 워크스페이스의 멤버.
--      권한 칸(access_role)은 보지 않는다 — 칸이 빈 행은 "조회 전용"이고, 조회 전용은 읽는 등급이다. 쓰기 등급(is_project_member·is_project_admin)은 그대로다.
--   ④ 프로젝트가 워크스페이스 공개(is_private = false)일 때의 그 워크스페이스 멤버 — 명단 없이 조회 전용.
--   is_private 가 이제 DB 경계다. 기본값을 true(비공개)로 바꾸고, 지금 있는 프로젝트도 전부 비공개로 돌린다(아래 "데이터").
-- 왜 함수 둘과 정책 몇 개만 고치나: 프로젝트 자료의 읽기 정책은 전부 아래 뿌리로 내려간다(적용 전 DB 의 pg_policies 147개를 대조했다).
--   accessible_project_ids()  ← `project_id in (select accessible_project_ids())` 꼴의 읽기 정책 37표(WBS·이슈·회의·주간·위키·명단·설정·에이전트·알림 …)
--   can_read_project(pid)     ← 변화관리 글·첨부, 위키 질문·되먹임·개정, 실시간 접속 표시 채널, 저장소(change-files·issue-attachments·minutes) 읽기
--   is_project_member·is_project_admin ← 권한 칸이 있어야 참이다 — 새 규칙보다 좁으므로 그대로 둔다(agent_work_orders·reports, WBS 실시간 채널 …)
--   이 둘을 거치지 않고 워크스페이스 축(my_workspace_ids)으로만 거르던 읽기 정책이 여섯이다 — 여기서 프로젝트 축을 더한다(④).
--   회의록의 자식 표(minute_versions·minute_files·minute_highlights·minute_insights·minute_embeddings·minute_favorites)는 정책이 minutes 를
--   서브쿼리로 읽는다 — 그 서브쿼리가 minutes 의 RLS 를 타므로 minutes_ws_read 하나로 같이 닫힌다(tests/rls/project-read-scope.test.ts 가 표마다 확인한다).
-- 그대로 두는 것(워크스페이스 공용 — 프로젝트 자료가 아니다):
--   workspaces·workspace_members·people·profiles(같은 워크스페이스 동료의 이름·소속 — 명단에 사람을 올리려면 보여야 한다)·workspace_settings·브랜딩,
--   공용 팀(teams.project_id is null), 프로젝트에도 회의에도 묶이지 않은 회의록·폴더, 본인 자료(즐겨찾기·환경 설정·명령 영수증).
-- 무엇:
--   ① accessible_project_ids() — 내 워크스페이스의 프로젝트 가운데 위 ①~④에 드는 것만. 인자·반환·DEFINER·search_path·실행권은 그대로다.
--      0056 의 관례를 지킨다: 본문에 my_workspace_ids() 가 남고, 소속 표(workspace_members·platform_admins)를 직접 읽지 않고 뿌리(is_ws_admin)로 판정한다.
--   ② can_read_project(pid)   — 같은 규칙의 한 건 판정. 보관 줄(0056)은 그대로 두고 `is_ws_member(…)` 뒤에 ②~④의 갈래를 더한다.
--   ③ can_edit_issue(iid)     — 작성자 갈래의 `is_ws_member(project_ws(…))` 를 `is_project_member(…)` 로 바꾼다. 명단에서 빠졌거나 조회 전용이 된 작성자가
--      이슈 첨부(issue-attachments 버킷의 insert·delete 정책이 이 함수만 본다)를 올리거나 지우지 못한다 — 이슈 수정 정책(member_update_issues)과 같은 등급이다.
--   ④ 읽기 정책 여섯 — 이름·대상 롤(authenticated)·명령(SELECT)은 그대로, USING 만 바꾼다:
--      projects_ws_read · teams_ws_read(프로젝트 전용 팀) · minute_folders_ws_read · ai_documents_read · read_notification_events ·
--      minutes_ws_read — 회의록의 귀속 프로젝트는 `project_id`, 없으면 연결된 회의의 프로젝트다(앱 mapMinute 와 같은 식). 프로젝트 칸이 빈 채
--        비공개 프로젝트의 회의에 묶인 회의록이 "워크스페이스 공용"으로 읽히지 않게 한다.
--      ai_documents_read 는 프로젝트 없는 행만 열고(프로젝트 행은 ai_documents_ws_read 가 맡는다), 회의록 문서는 그 회의록을 읽을 수 있을 때만 연다
--        (색인의 project_id 는 회의록 행의 값 그대로라 — guard_minute_ai_document_scope — 회의에만 묶인 회의록의 문서는 project_id 가 비어 있다).
--      read_notification_events 는 수신자 갈래에도 프로젝트 축을 건다 — 명단에서 빠진 뒤에는 그 프로젝트의 옛 알림(작업 이름·링크)이 알림함에서 사라진다.
--   ⑤ 저장소 minutes 버킷 읽기 — 경로의 프로젝트 칸은 올린 시점의 값이다(회의록을 다른 프로젝트로 옮기거나 회의에 묶어도 객체는 옮기지 않는다).
--      minute_object_visible(path) 를 더한다: 그 객체를 가리키는 회의록(본문 판·첨부)이 있는데 호출자가 그 회의록을 읽지 못하면 객체도 읽지 못한다.
--      가리키는 행이 없는 객체(올리는 중)는 예전 경로 판정 그대로다. 정책이 객체마다 부르므로 file_path 색인 둘을 만든다.
--   ⑥ 쓰기 정책 셋 — 읽기 권한만으로 쓰던 길을 닫는다(앱 액션은 이미 같은 등급을 요구한다 — DB 가 한 단계 느슨했다):
--      change_logs insert_own_log        `can_read_project` → `is_project_member`(조회 전용·공개 프로젝트 열람자가 남의 항목에 이력을 넣지 못한다)
--      minute_folders insert·update      프로젝트 폴더는 그 프로젝트의 멤버만(워크스페이스 안 "아무 프로젝트의 멤버"면 통과하던 것)
--   ⑦ projects.is_private 의 기본값 true, 기존 행 전환.
-- 데이터: 적용 시점에 공개(is_private = false)인 프로젝트를 전부 비공개로 바꾼다 — 그 수와 "원래 비공개였던 것"의 id 를 NOTICE 로 남긴다.
--   전환 뒤에 명단 없이 프로젝트를 보던 워크스페이스 멤버는 그 프로젝트를 보지 못한다(명단에 올리거나, 설정에서 "워크스페이스 공개"로 돌린다).
--   명단 행·권한 칸·워크스페이스 소속은 한 줄도 바꾸지 않는다.
-- 사후검사(같은 트랜잭션 — 어긋나면 전부 되돌린다):
--   A. 공개 프로젝트 0개·기본값 true·고친 정책이 프로젝트 축을 본다·프로젝트 축 없이 my_workspace_ids 만 보는 읽기 정책이 project_id 표에 없다·
--      새 헬퍼의 실행권(anon·PUBLIC 없음)·0056 관례(뿌리 토큰).
--   B. 실제 계정으로 두 함수를 돌려 독립 계산과 대조한다 — 워크스페이스 멤버·플랫폼 관리자 계정(최대 200)마다 accessible_project_ids() 가
--      "①~④로 직접 계산한 집합"과 같고, 프로젝트마다 can_read_project() 가 같은 답을 낸다. 계정이 없는 빈 DB 에서는 대상 0건으로 통과한다
--      (자료가 있는 DB 에서도 롤백 → 재적용으로 리허설한다 — 빈 DB 리허설은 이 검사를 지나치기만 한다).
-- 앱: buildActor 가 읽을 수 있는 프로젝트만 싣고(canReadProjectBy — 이 규칙의 TS 짝), service_role 로 읽는 경로는 그 Actor 로 거른다.
-- 적용 순서: **코드를 먼저 배포하고 이 파일을 적용한다**(평소와 반대 — 코드 push 에는 마이그레이션이 없으므로 "마이그레이션이 든 push 는
--   DB 먼저" 규칙과 부딪히지 않는다). 새 코드는 옛 DB(전부 공개)에서 지금과 똑같이 동작하고 새 스키마를 요구하지 않는다.
--   반대로 이 파일이 먼저 나가면 옛 앱의 canSeeProject 가 "비공개 + 권한 칸이 빈 명단 행"을 숨겨, 배포가 끝날 때까지 그 사람들이
--   자기 프로젝트에서 404 를 본다(닫히는 방향이라 누출은 없다). 적용 뒤에 배포를 옛 버전으로 되돌릴 때도 같다 — 그때는 롤백 파일도 함께 돌린다.
-- 롤백: supabase/rollbacks/*_project_read_scope_rollback.sql — 함수·정책·색인·기본값을 0070 시점으로 되돌리고 **프로젝트를 전부 공개로 돌린다**
--   (옛 규칙에서 비공개는 권한 칸이 빈 명단 행에게도 화면을 숨겼다 — 전부 비공개인 채 옛 코드로 돌아가면 그 사람들이 자기 프로젝트를 잃는다).
--   적용 전에 비공개였던 프로젝트는 위 NOTICE 의 목록으로 다시 잠근다(운영 dflow-prod 는 적용 전 9개 전부 공개였다).

begin;

-- 적용 전 상태를 남긴다 ------------------------------------------------------------------------------------------------
do $$
declare
  v_public bigint;
  v_private bigint;
  v_private_ids text;
begin
  select count(*) filter (where not is_private), count(*) filter (where is_private),
         coalesce(string_agg(id::text, ',' order by id) filter (where is_private), '(없음)')
    into v_public, v_private, v_private_ids
    from public.projects;
  raise notice 'project_read_scope: 적용 전 공개 %개(전부 비공개로 전환) · 원래 비공개 %개 — 원래 비공개 id: %', v_public, v_private, v_private_ids;
end $$;

-- ① accessible_project_ids ---------------------------------------------------------------------------------------------
-- my_workspace_ids() 가 보관을 거르고(0056) 플랫폼 관리자에게는 살아 있는 워크스페이스 전부를 준다 — 그 안에서 프로젝트 축을 더한다.
-- is_ws_admin 은 플랫폼 관리자에게도 참이다(①②를 한 갈래로). 프로젝트 행마다 부르지 않도록 "내가 관리자인 워크스페이스" 집합으로 한 번만 계산한다 —
-- 정책의 `project_id in (select accessible_project_ids())` 는 문장마다 한 번 도는 InitPlan 이다.
create or replace function public.accessible_project_ids()
returns setof uuid
language sql stable security definer set search_path = ''
as $$
  select p.id from public.projects p
   where p.workspace_id in (select public.my_workspace_ids())
     and (not p.is_private
       or p.workspace_id in (select w.wid from public.my_workspace_ids() as w(wid) where public.is_ws_admin(w.wid))
       or p.id in (select pm.project_id from public.project_members pm
                     join public.people pe on pe.id = pm.person_id
                    where pm.active and pe.active and pe.user_id = auth.uid()))
$$;

-- ② can_read_project ---------------------------------------------------------------------------------------------------
create or replace function public.can_read_project(pid uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select not public.workspace_archived(public.project_ws(pid)) and (public.is_superuser()
      or (pid is not null and public.is_ws_member(public.project_ws(pid)) and (
             public.is_ws_admin(public.project_ws(pid))
          or exists (select 1 from public.projects p where p.id = pid and not p.is_private)
          or exists (select 1 from public.project_members pm
                       join public.people pe on pe.id = pm.person_id
                      where pm.project_id = pid and pm.active and pe.active and pe.user_id = auth.uid()))))
$$;

-- ③ can_edit_issue — 작성자 갈래를 "지금도 그 프로젝트의 멤버인 작성자"로 ---------------------------------------------------
-- is_project_member 가 안에서 is_ws_member·보관을 본다(0056) — 워크스페이스를 떠난 작성자·보관된 워크스페이스는 여전히 닫힌다.
create or replace function public.can_edit_issue(iid uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.issues i
    where i.id = iid
      and ((i.created_by = auth.uid() and public.is_project_member(i.project_id))
           or public.is_project_admin(i.project_id))
  )
$$;

-- ④ 워크스페이스 축으로만 거르던 읽기 정책 ---------------------------------------------------------------------------------
drop policy projects_ws_read on public.projects;
create policy projects_ws_read on public.projects for select to authenticated
  using (id in (select public.accessible_project_ids()));

-- 공용 팀(project_id is null)은 워크스페이스 공용이다. 프로젝트 전용 팀은 그 프로젝트를 읽는 사람만.
drop policy teams_ws_read on public.teams;
create policy teams_ws_read on public.teams for select to authenticated
  using (workspace_id in (select public.my_workspace_ids())
         and (project_id is null or project_id in (select public.accessible_project_ids())));

-- 회의록의 귀속 프로젝트 = project_id, 없으면 연결된 회의의 프로젝트(앱 mapMinute 와 같은 식). 둘 다 없으면 워크스페이스 공용이다.
-- 회의 갈래의 서브쿼리는 meetings 의 RLS(meetings_ws_read — 같은 accessible_project_ids)도 탄다. 여기서도 프로젝트 축을 명시해 한 정책만 읽어도 규칙이 보이게 한다.
drop policy minutes_ws_read on public.minutes;
create policy minutes_ws_read on public.minutes for select to authenticated
  using (workspace_id in (select public.my_workspace_ids())
         and case
               when project_id is not null then project_id in (select public.accessible_project_ids())
               when meeting_id is not null then meeting_id in (select mt.id from public.meetings mt
                                                                where mt.project_id in (select public.accessible_project_ids()))
               else true
             end);

drop policy minute_folders_ws_read on public.minute_folders;
create policy minute_folders_ws_read on public.minute_folders for select to authenticated
  using (workspace_id in (select public.my_workspace_ids())
         and (project_id is null or project_id in (select public.accessible_project_ids())));

-- 문서 색인: 프로젝트 행은 ai_documents_ws_read(accessible_project_ids)가 맡는다 — 이 정책은 프로젝트 없는 행(워크스페이스 문서)만 연다.
-- 예전에는 워크스페이스 축 하나로 프로젝트 행까지 열어, 두 permissive 정책의 합이 "워크스페이스 전부"였다.
-- 회의록 문서는 그 회의록을 읽을 수 있을 때만(서브쿼리가 minutes_ws_read 를 탄다) — 회의에만 묶인 회의록의 문서는 project_id 가 비어 있다.
drop policy ai_documents_read on public.ai_documents;
create policy ai_documents_read on public.ai_documents for select to authenticated
  using (project_id is null and workspace_id in (select public.my_workspace_ids())
         and (domain <> 'minutes' or entity_type <> 'minute'
              or entity_id in (select m.id::text from public.minutes m)));

-- 알림 사건: 수신자 갈래(내 수신함)에도 프로젝트 축을 건다. 프로젝트 없는 사건(시스템 알림)은 그대로다.
drop policy read_notification_events on public.notification_events;
create policy read_notification_events on public.notification_events for select to authenticated
  using (workspace_id in (select public.my_workspace_ids())
         and (project_id is null or project_id in (select public.accessible_project_ids()))
         and (exists (select 1 from public.notification_recipients r
                       where r.event_id = notification_events.id and r.user_id = auth.uid())
              or (audience = 'project' and public.is_project_member(project_id))));

-- ⑤ 저장소 minutes 버킷 — 객체를 가리키는 회의록을 읽지 못하면 객체도 읽지 못한다 -------------------------------------------------
-- 경로(ws/<wid>/p/<pid|_>/…)의 프로젝트 칸은 올린 시점의 값이라, 회의록이 그 뒤에 다른 프로젝트로 옮겨지거나 비공개 프로젝트의 회의에 묶이면
-- 경로 판정만으로는 옛 범위의 사람이 본문·첨부를 계속 읽는다. 행 기준 판정을 겹친다(경로 판정은 그대로 남는다 — 위조 방지·올리는 중인 객체).
-- 가리키는 회의록의 판정은 minutes_ws_read 와 같은 식이다(tests/rls/project-read-scope.test.ts 가 회의록×계정으로 둘을 대조한다).
-- 호출자의 저장소 범위(경로의 워크스페이스 소속) 밖에서는 답하지 않는다 — rpc 로 직접 불러도 남의 워크스페이스 경로를 캐지 못한다.
create index minute_versions_file_path_idx on public.minute_versions (file_path) where file_path is not null;
create index minute_files_file_path_idx on public.minute_files (file_path);

create function public.minute_object_visible(p_path text)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select public.storage_ws(p_path) is not null
     and public.is_ws_member(public.storage_ws(p_path))
     and not exists (
       select 1 from public.minutes m
        where m.id in (select mv.minute_id from public.minute_versions mv where mv.file_path = p_path
                       union all
                       select mf.minute_id from public.minute_files mf where mf.file_path = p_path)
          and not (m.workspace_id in (select public.my_workspace_ids())
                   and case
                         when m.project_id is not null then public.can_read_project(m.project_id)
                         when m.meeting_id is not null then coalesce(
                           (select public.can_read_project(mt.project_id) from public.meetings mt where mt.id = m.meeting_id), true)
                         else true
                       end))
$$;
revoke all on function public.minute_object_visible(text) from public, anon;
grant execute on function public.minute_object_visible(text) to authenticated, service_role;

drop policy "minutes bucket read" on storage.objects;
create policy "minutes bucket read" on storage.objects for select to authenticated using (
  bucket_id = 'minutes' and public.storage_ws(name) is not null and public.is_ws_member(public.storage_ws(name))
  and (public.storage_project(name) is null or public.can_read_project(public.storage_project(name)))
  and (split_part(name, '/', 5) <> 'minute-files' or public.minute_attachment_path_active(name))
  and public.minute_object_visible(name));

-- ⑥ 읽기 권한만으로 쓰던 길 -----------------------------------------------------------------------------------------------
drop policy insert_own_log on public.change_logs;
create policy insert_own_log on public.change_logs for insert to authenticated
  with check (user_id = auth.uid()
              and exists (select 1 from public.wbs_items w
                           where w.id = change_logs.wbs_item_id and public.is_project_member(w.project_id)));

-- 프로젝트 폴더(project_id 가 있는 폴더)는 그 프로젝트의 멤버만 만들고 고친다. 앱(createMinuteFolder)은 이미 그렇게 막는다.
drop policy insert_own_minute_folders on public.minute_folders;
create policy insert_own_minute_folders on public.minute_folders for insert to authenticated
  with check (created_by = auth.uid()
              and (public.is_ws_admin(workspace_id)
                   or exists (select 1 from public.projects p
                               where p.workspace_id = minute_folders.workspace_id and public.is_project_member(p.id)))
              and (project_id is null or public.is_project_member(project_id)));

drop policy update_own_minute_folders on public.minute_folders;
create policy update_own_minute_folders on public.minute_folders for update to authenticated
  using (public.is_ws_member(workspace_id) and (created_by = auth.uid() or public.is_ws_admin(workspace_id)))
  with check (public.is_ws_member(workspace_id) and (created_by = auth.uid() or public.is_ws_admin(workspace_id))
              and (project_id is null or public.is_project_member(project_id)));

-- ⑦ 기본값과 기존 행 ------------------------------------------------------------------------------------------------------
alter table public.projects alter column is_private set default true;
update public.projects set is_private = true where not is_private;

comment on column public.projects.is_private is
  '읽기 범위. true(기본) = 명단에 오른 계정·워크스페이스 관리자·플랫폼 관리자만 읽는다. false = 그 워크스페이스 멤버가 명단 없이 조회 전용으로 읽는다. RLS 경계다(can_read_project·accessible_project_ids).';

-- 사후검사 ---------------------------------------------------------------------------------------------------------------
do $$
declare
  v_n bigint;
  v_default text;
  v_bad text;
  r record;
  v_expected uuid[];
  v_actual uuid[];
  v_checked integer := 0;
  v_src_list text;
  v_src_one text;
begin
  -- A-1. 공개로 남은 프로젝트가 없다
  select count(*) into v_n from public.projects where not is_private;
  if v_n <> 0 then
    raise exception using errcode = '23514', message = 'PROJECT_READ_SCOPE_POSTCHECK', detail = pg_catalog.format('공개 프로젝트가 %s개 남았다', v_n);
  end if;
  -- A-2. 기본값
  select pg_catalog.pg_get_expr(d.adbin, d.adrelid) into v_default
    from pg_catalog.pg_attrdef d join pg_catalog.pg_attribute a on a.attrelid = d.adrelid and a.attnum = d.adnum
   where d.adrelid = 'public.projects'::regclass and a.attname = 'is_private';
  if v_default is distinct from 'true' then
    raise exception using errcode = '23514', message = 'PROJECT_READ_SCOPE_POSTCHECK', detail = pg_catalog.format('is_private 기본값이 %s 다', coalesce(v_default, '(없음)'));
  end if;
  -- A-3. 고친 읽기 정책이 프로젝트 축을 본다
  select string_agg(want.t || '.' || want.p, ', ') into v_bad
    from (values ('projects','projects_ws_read'), ('teams','teams_ws_read'), ('minutes','minutes_ws_read'),
                 ('minute_folders','minute_folders_ws_read'), ('notification_events','read_notification_events')) as want(t, p)
   where not exists (select 1 from pg_catalog.pg_policies pol
                      where pol.schemaname = 'public' and pol.tablename = want.t and pol.policyname = want.p
                        and pol.cmd = 'SELECT' and pol.qual like '%accessible_project_ids()%');
  if v_bad is not null then
    raise exception using errcode = '23514', message = 'PROJECT_READ_SCOPE_POSTCHECK', detail = pg_catalog.format('프로젝트 축이 없는 정책: %s', v_bad);
  end if;
  -- A-4. project_id 열이 있는 표에, 프로젝트 축 없이 워크스페이스 축(my_workspace_ids)만 보는 읽기 정책이 남지 않았다.
  --      `project_id is null` 로 프로젝트 행을 스스로 빼는 정책(ai_documents_read)은 프로젝트 축이 따로 있다(ai_documents_ws_read).
  --      부모 minutes 를 서브쿼리로 읽는 정책(minute_versions 등)은 그 서브쿼리가 minutes_ws_read 를 탄다 — 부모가 A-3 을 통과했으므로 뺀다.
  select string_agg(pol.tablename || '.' || pol.policyname, ', ') into v_bad
    from pg_catalog.pg_policies pol
   where pol.schemaname = 'public' and pol.cmd in ('SELECT', 'ALL')
     and pol.qual like '%my_workspace_ids()%'
     and exists (select 1 from pg_catalog.pg_attribute a
                  where a.attrelid = pg_catalog.format('%I.%I', pol.schemaname, pol.tablename)::regclass
                    and a.attname = 'project_id' and not a.attisdropped)
     and pol.qual not like '%accessible_project_ids()%'
     and pol.qual not like '%can_read_project(%'
     and pol.qual not like '%project_id IS NULL%'
     and pol.qual not like '%FROM minutes m%';
  if v_bad is not null then
    raise exception using errcode = '23514', message = 'PROJECT_READ_SCOPE_POSTCHECK',
      detail = pg_catalog.format('워크스페이스 축만 보는 프로젝트 표 읽기 정책: %s', v_bad);
  end if;
  -- A-5. 저장소 읽기 정책이 행 기준 판정을 부르고, 새 헬퍼는 DEFINER·빈 search_path·세션 실행권(anon·PUBLIC 없음)이다
  if not exists (select 1 from pg_catalog.pg_policies pol
                  where pol.schemaname = 'storage' and pol.tablename = 'objects' and pol.policyname = 'minutes bucket read'
                    and pol.qual like '%minute_object_visible(name)%') then
    raise exception using errcode = '23514', message = 'PROJECT_READ_SCOPE_POSTCHECK', detail = 'minutes 버킷 읽기 정책이 minute_object_visible 을 부르지 않는다';
  end if;
  if not exists (select 1 from pg_catalog.pg_proc p
                  where p.oid = 'public.minute_object_visible(text)'::regprocedure and p.prosecdef
                    and p.proconfig @> array['search_path=""'])
     or pg_catalog.has_function_privilege('anon', 'public.minute_object_visible(text)', 'execute')
     or exists (select 1 from pg_catalog.pg_proc p, pg_catalog.aclexplode(p.proacl) a
                 where p.oid = 'public.minute_object_visible(text)'::regprocedure and a.grantee = 0 and a.privilege_type = 'EXECUTE')
     or not pg_catalog.has_function_privilege('authenticated', 'public.minute_object_visible(text)', 'execute') then
    raise exception using errcode = '23514', message = 'PROJECT_READ_SCOPE_POSTCHECK', detail = 'minute_object_visible 의 속성·실행권이 기대와 다르다';
  end if;
  -- A-6. 0056 의 관례 — 보관 판정이 뿌리에 남아 있고, 뿌리가 소속 표를 직접 읽지 않는다(본문 토큰)
  select p.prosrc into v_src_list from pg_catalog.pg_proc p where p.oid = 'public.accessible_project_ids()'::regprocedure;
  select p.prosrc into v_src_one  from pg_catalog.pg_proc p where p.oid = 'public.can_read_project(uuid)'::regprocedure;
  if pg_catalog.strpos(v_src_list, 'public.my_workspace_ids()') = 0
     or pg_catalog.strpos(v_src_one, 'public.workspace_archived(public.project_ws(pid))') = 0
     or pg_catalog.strpos(v_src_list, 'workspace_members') > 0
     or pg_catalog.strpos(v_src_list, 'platform_admins') > 0 then
    raise exception using errcode = '23514', message = 'PROJECT_READ_SCOPE_POSTCHECK', detail = '뿌리 함수가 보관 판정을 잃었거나 소속 표를 직접 읽는다';
  end if;

  -- B. 실제 계정으로 두 함수를 돌려 독립 계산과 대조한다(auth.uid() 는 요청 클레임을 읽는다 — 이 트랜잭션 안에서만 바꾼다).
  for r in
    select u.user_id from (
      select m.user_id from public.workspace_members m
      union
      select a.user_id from public.platform_admins a
    ) u order by u.user_id limit 200
  loop
    perform pg_catalog.set_config('request.jwt.claim.sub', r.user_id::text, true);
    perform pg_catalog.set_config('request.jwt.claims', pg_catalog.json_build_object('sub', r.user_id, 'role', 'authenticated')::text, true);

    select coalesce(array_agg(p.id order by p.id), '{}') into v_expected
      from public.projects p
      join public.workspaces w on w.id = p.workspace_id and w.archived_at is null
     where exists (select 1 from public.platform_admins a where a.user_id = r.user_id)
        or exists (select 1 from public.workspace_members m
                    where m.workspace_id = p.workspace_id and m.user_id = r.user_id
                      and (m.role = 'admin'
                        or not p.is_private
                        or exists (select 1 from public.project_members pm join public.people pe on pe.id = pm.person_id
                                    where pm.project_id = p.id and pm.active and pe.active and pe.user_id = r.user_id)));
    select coalesce(array_agg(x order by x), '{}') into v_actual from public.accessible_project_ids() x;
    if v_actual is distinct from v_expected then
      raise exception using errcode = '23514', message = 'PROJECT_READ_SCOPE_POSTCHECK',
        detail = pg_catalog.format('accessible_project_ids 가 기대와 다르다(계정 %s): 기대 %s개, 실제 %s개',
                                   r.user_id, cardinality(v_expected), cardinality(v_actual));
    end if;
    select count(*) into v_n from public.projects p
     where public.can_read_project(p.id) is distinct from (p.id = any(v_expected));
    if v_n <> 0 then
      raise exception using errcode = '23514', message = 'PROJECT_READ_SCOPE_POSTCHECK',
        detail = pg_catalog.format('can_read_project 가 accessible_project_ids 와 %s건 어긋난다(계정 %s)', v_n, r.user_id);
    end if;
    v_checked := v_checked + 1;
  end loop;
  perform pg_catalog.set_config('request.jwt.claim.sub', '', true);
  perform pg_catalog.set_config('request.jwt.claims', '', true);
  raise notice 'project_read_scope: 사후검사 통과 — 계정 %개로 두 함수를 대조했다', v_checked;
end $$;

commit;
