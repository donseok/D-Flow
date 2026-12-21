-- 0069_agent_pc_windows.sql
-- PC 점검의 OS 값에 windows 를 더한다.
-- 왜:
--   · 실행기(kit/agent.mjs)가 Windows 에 직접 설치한 PC 에서도 돌게 됐다(Git for Windows 의 셸로 킷을 돌린다).
--     그 PC 는 점검 본문의 os 로 windows 를 보낸다(API 계약 2.7) — wsl(WSL 안의 Linux)과 구분해 관리자 화면에 보여 준다.
--   · 0068 의 인라인 check 는 macos·wsl·linux 만 받아, 이 값의 upsert 가 23514 로 거부된다.
-- 무엇:
--   · agent_pc_checks_os_check 를 네 값으로 넓힌다. 앱의 PC_OS(src/lib/domain/agentPc.ts)와 같은 목록이다.
-- 순서: 제약을 넓히는 변경이라 옛 코드(세 값만 보낸다)와 함께 있어도 안전하다. 운영에는 코드보다 먼저 적용한다.
begin;

alter table public.agent_pc_checks
  drop constraint agent_pc_checks_os_check,
  add constraint agent_pc_checks_os_check check (os in ('macos','wsl','linux','windows'));

-- 사후 검사 — 제약이 네 값 모두를 받는 꼴인지(이름만 맞고 정의가 다른 경우를 잡는다)
do $$
declare
  def text;
  want text;
begin
  select pg_get_constraintdef(oid) into def from pg_constraint
    where conrelid = 'public.agent_pc_checks'::regclass and conname = 'agent_pc_checks_os_check';
  if def is null then raise exception 'AGENT_PC_OS_CHECK_MISSING'; end if;
  foreach want in array array['macos','wsl','linux','windows'] loop
    if position(quote_literal(want) in def) = 0 then raise exception 'AGENT_PC_OS_CHECK_INCOMPLETE: %', want; end if;
  end loop;
end $$;

commit;
