-- tests/rls 픽스처 — harness.ts 의 loadFixture 가 postgres 롤로 한 트랜잭션에 흘린다(RLS·실행 권한 우회).
-- 멱등: 전부 고정 uuid + on conflict do nothing(auth.users 만 NULL 토큰 열을 고치는 do update). 케이스는 asUser/asService 의 begin…rollback 안에서만 쓰므로
-- 이 행들은 바뀌지 않고 DB 에 남는다(개발 DB 의 부트스트랩 행과 공존 — 워크스페이스 slug·이메일이 겹치지 않게 rls- 접두).
-- 이메일에 rls- 접두를 붙인 이유: auth.users.email 과 profiles.email 은 전역 유일이고, supabase/rehearsal/0003_smoke.sql 이
-- alice@example.com 등을 자기 id 로 넣는다 — 같은 이메일을 여기 남기면 그 스모크가 이 DB 에서 유일 위반으로 멈춘다.
-- uuid 는 16진수만, 넷째 묶음 7e57 로 픽스처임을 표시한다:
--   워크스페이스 …aa0N · 계정 …a0N · 인물 …b0N · 프로젝트 …c0N · 팀 …d0N · 명단 행 …e0N · WBS 리프 …f0N
-- 이 id 들은 harness.ts 의 F 와 짝이다 — 한쪽을 바꾸면 다른 쪽도 바꾼다.

-- 워크스페이스: 본(rls-acme) + 케이스 ⑨ 의 이동 대상(rls-other)
insert into public.workspaces (id, slug, name) values
  ('00000000-0000-0000-7e57-00000000aa01', 'rls-acme', 'Acme RLS'),
  ('00000000-0000-0000-7e57-00000000aa02', 'rls-other', 'Other RLS')
on conflict do nothing;

-- 계정 3: 플랫폼 관리자 · 워크스페이스 관리자 · alice(프로젝트 A 관리자, B 멤버). 열 목록은 0003_smoke.sql 과 같다.
insert into auth.users (id, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, aud, role, instance_id, created_at, updated_at,
                        confirmation_token, recovery_token, email_change_token_new, email_change)
select v.id, v.email, '', now(), '{"provider":"email","providers":["email"]}', '{}', 'authenticated', 'authenticated',
       '00000000-0000-0000-0000-000000000000', now(), now(), '', '', '', ''
  from (values
    ('00000000-0000-0000-7e57-0000000000a1'::uuid, 'rls-platform@example.com'),
    ('00000000-0000-0000-7e57-0000000000a2'::uuid, 'rls-wsadmin@example.com'),
    ('00000000-0000-0000-7e57-0000000000a3'::uuid, 'rls-alice@example.com')) as v(id, email)
-- 같은 이메일이 다른 id 로 이미 있으면(누가 GoTrue 로 만든 경우 — 이메일 부분 유일 인덱스) 그 행만 건너뛴다. 예전 `on conflict do nothing` 이 모든 유일 위반을 건너뛰던 동작을 id 충돌 처리(do update)와 함께 잇는다.
  where not exists (select 1 from auth.users u where lower(u.email) = lower(v.email) and u.id <> v.id)
-- 기본값이 없는 GoTrue 문자열 열 넷은 '' 로 — NULL 이면 GoTrue admin/users 가 500 이다. 예전 픽스처가 NULL 로 남긴 행만 고친다.
on conflict (id) do update set
  confirmation_token = coalesce(auth.users.confirmation_token, ''), recovery_token = coalesce(auth.users.recovery_token, ''),
  email_change_token_new = coalesce(auth.users.email_change_token_new, ''), email_change = coalesce(auth.users.email_change, '')
  where auth.users.confirmation_token is null or auth.users.recovery_token is null
     or auth.users.email_change_token_new is null or auth.users.email_change is null;

insert into public.profiles (user_id, email, display_name) values
  ('00000000-0000-0000-7e57-0000000000a1', 'rls-platform@example.com', 'platform'),
  ('00000000-0000-0000-7e57-0000000000a2', 'rls-wsadmin@example.com', 'wsadmin'),
  ('00000000-0000-0000-7e57-0000000000a3', 'rls-alice@example.com', 'alice')
on conflict do nothing;

insert into public.platform_admins (user_id) values
  ('00000000-0000-0000-7e57-0000000000a1')
on conflict do nothing;

-- 워크스페이스 관리자는 이 워크스페이스의 유일한 admin 이다(케이스 ⑥ 의 전제)
insert into public.workspace_members (workspace_id, user_id, role) values
  ('00000000-0000-0000-7e57-00000000aa01', '00000000-0000-0000-7e57-0000000000a2', 'admin'),
  ('00000000-0000-0000-7e57-00000000aa01', '00000000-0000-0000-7e57-0000000000a3', 'member')
on conflict do nothing;

-- 인물 4: 계정 3 + 외부 인력 bob(user_id 없음)
insert into public.people (id, workspace_id, display_name, email, user_id) values
  ('00000000-0000-0000-7e57-0000000000b1', '00000000-0000-0000-7e57-00000000aa01', 'platform', 'rls-platform@example.com', '00000000-0000-0000-7e57-0000000000a1'),
  ('00000000-0000-0000-7e57-0000000000b2', '00000000-0000-0000-7e57-00000000aa01', 'wsadmin', 'rls-wsadmin@example.com', '00000000-0000-0000-7e57-0000000000a2'),
  ('00000000-0000-0000-7e57-0000000000b3', '00000000-0000-0000-7e57-00000000aa01', 'alice', 'rls-alice@example.com', '00000000-0000-0000-7e57-0000000000a3'),
  ('00000000-0000-0000-7e57-0000000000b4', '00000000-0000-0000-7e57-00000000aa01', 'bob', null, null)
on conflict do nothing;

-- 두 프로젝트는 "워크스페이스 공개"(is_private = false)다 — 명단 밖 워크스페이스 멤버(cy)가 조회 전용으로 읽는 기존 스위트의 전제다.
-- 기본값은 비공개(true)라(*_project_read_scope) 명시한다. 비공개 쪽 규칙은 project-read-scope.test.ts 가 트랜잭션 안에서 돌려 놓고 본다.
-- 픽스처는 커밋되어 남으므로 이미 있는 행도 같은 값이 되게 update 한다.
insert into public.projects (id, name, workspace_id, is_private) values
  ('00000000-0000-0000-7e57-0000000000c1', 'RLS A', '00000000-0000-0000-7e57-00000000aa01', false),
  ('00000000-0000-0000-7e57-0000000000c2', 'RLS B', '00000000-0000-0000-7e57-00000000aa01', false)
on conflict do nothing;
update public.projects set is_private = false
 where id in ('00000000-0000-0000-7e57-0000000000c1', '00000000-0000-0000-7e57-0000000000c2') and is_private;

-- 설정 행(0012) — 값은 values 문서에 있다. 픽스처는 커밋되어 DB 에 남으므로 두 번 적재해도 같은 값이어야 한다(update).
update public.project_settings
   set "values" = '{"core.level_labels": ["Phase", "Task", "Activity"], "core.milestone_keywords": [],
                    "modules.enabled": ["kanban", "meetings", "weekly", "issues", "announcements", "attendance", "agents", "wiki", "chatbot"]}'::jsonb,
       revision = 1
 where project_id = '00000000-0000-0000-7e57-0000000000c1';
update public.project_settings
   set "values" = '{"core.level_labels": ["Phase", "Task", "Activity"], "core.milestone_keywords": [],
                    "modules.enabled": ["kanban", "meetings", "weekly", "issues", "announcements", "attendance", "wiki", "chatbot"]}'::jsonb,
       revision = 1
 where project_id = '00000000-0000-0000-7e57-0000000000c2';

-- 팀: ERP·MES 는 A 전용, QA·QA2 는 B 전용
insert into public.teams (id, workspace_id, project_id, code, name) values
  ('00000000-0000-0000-7e57-0000000000d1', '00000000-0000-0000-7e57-00000000aa01', '00000000-0000-0000-7e57-0000000000c1', 'ERP', 'ERP'),
  ('00000000-0000-0000-7e57-0000000000d2', '00000000-0000-0000-7e57-00000000aa01', '00000000-0000-0000-7e57-0000000000c1', 'MES', 'MES'),
  ('00000000-0000-0000-7e57-0000000000d3', '00000000-0000-0000-7e57-00000000aa01', '00000000-0000-0000-7e57-0000000000c2', 'QA', 'QA'),
  ('00000000-0000-0000-7e57-0000000000d4', '00000000-0000-0000-7e57-00000000aa01', '00000000-0000-0000-7e57-0000000000c2', 'QA2', 'QA2')
on conflict do nothing;

-- 명단: alice@A admin, alice@B member, bob@A 권한 없음(외부 인력)
insert into public.project_members (id, project_id, person_id, access_role) values
  ('00000000-0000-0000-7e57-0000000000e1', '00000000-0000-0000-7e57-0000000000c1', '00000000-0000-0000-7e57-0000000000b3', 'admin'),
  ('00000000-0000-0000-7e57-0000000000e2', '00000000-0000-0000-7e57-0000000000c2', '00000000-0000-0000-7e57-0000000000b3', 'member'),
  ('00000000-0000-0000-7e57-0000000000e3', '00000000-0000-0000-7e57-0000000000c1', '00000000-0000-0000-7e57-0000000000b4', null)
on conflict do nothing;

-- alice 의 팀: A 에서 ERP(대표)·MES, B 에서 QA(대표)
insert into public.project_member_teams (member_id, team_id, is_primary) values
  ('00000000-0000-0000-7e57-0000000000e1', '00000000-0000-0000-7e57-0000000000d1', true),
  ('00000000-0000-0000-7e57-0000000000e1', '00000000-0000-0000-7e57-0000000000d2', false),
  ('00000000-0000-0000-7e57-0000000000e2', '00000000-0000-0000-7e57-0000000000d3', true)
on conflict do nothing;

-- WBS 리프(자식 없음 — wbs_is_leaf): A 의 ERP 리프, B 의 QA2 리프(alice 의 팀 아님), B 의 QA 리프(alice 의 팀)
insert into public.wbs_items (id, project_id, code, name) values
  ('00000000-0000-0000-7e57-0000000000f1', '00000000-0000-0000-7e57-0000000000c1', '1', 'ERP 리프'),
  ('00000000-0000-0000-7e57-0000000000f2', '00000000-0000-0000-7e57-0000000000c2', '1', 'QA2 리프'),
  ('00000000-0000-0000-7e57-0000000000f3', '00000000-0000-0000-7e57-0000000000c2', '2', 'QA 리프')
on conflict do nothing;

insert into public.item_owners (wbs_item_id, team_id, kind) values
  ('00000000-0000-0000-7e57-0000000000f1', '00000000-0000-0000-7e57-0000000000d1', 'primary'),
  ('00000000-0000-0000-7e57-0000000000f2', '00000000-0000-0000-7e57-0000000000d4', 'primary'),
  ('00000000-0000-0000-7e57-0000000000f3', '00000000-0000-0000-7e57-0000000000d3', 'primary')
on conflict do nothing;
