-- AI 도우미 답변 만족도 및 저점(1~3점) 개선용 대화 기록.
-- workspace_id/project_id 는 감사 기록(authz_events)과 동일하게 비-FK 메타데이터로 두어
-- 프로젝트/워크스페이스 삭제 흐름(0058 project_delete_unknown_references)과 충돌하지 않고 이력을 보존한다.
begin;

create table public.ai_chat_feedback (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  workspace_id uuid null,
  project_id uuid null,
  turn_id text not null,
  score smallint not null check (score between 1 and 5),
  source text not null check (source in ('ASKED', 'USER')),
  mode text not null default 'work' check (mode in ('work', 'doc', 'archive')),
  page_path text null,
  model_label text null,
  question text null,
  comment_txt text null,
  conv_json jsonb null,
  created_at timestamptz not null default now()
);

create index ai_chat_feedback_user_created_idx on public.ai_chat_feedback (user_id, created_at desc);
create index ai_chat_feedback_ws_created_idx on public.ai_chat_feedback (workspace_id, created_at desc) where workspace_id is not null;

-- 기본 권한(pg_default_acl)이 새 표에 준 anon·authenticated 전체 권한을 회수하고,
-- 정책이 있는 SELECT·INSERT 만 authenticated 에 부여한다(H2-b 정책 없는 DML 권한 0).
revoke all on table public.ai_chat_feedback from public, anon, authenticated;
grant all on table public.ai_chat_feedback to service_role;
grant select, insert on table public.ai_chat_feedback to authenticated;

alter table public.ai_chat_feedback enable row level security;

create policy ai_chat_feedback_select_own on public.ai_chat_feedback
  for select to authenticated
  using (user_id = auth.uid() and (workspace_id is null or public.is_ws_member(workspace_id)));

create policy ai_chat_feedback_insert_own on public.ai_chat_feedback
  for insert to authenticated
  with check (user_id = auth.uid() and (workspace_id is null or public.is_ws_member(workspace_id)));

commit;
