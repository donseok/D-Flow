-- 0069 롤백 — PC 점검의 OS 값을 0068 의 세 값(macos·wsl·linux)으로 되돌린다.
-- 앱을 먼저 되돌린다(계약 2.7 실행기가 windows 를 보내면 되돌린 제약에 23514 로 걸린다).
-- windows 행은 지운다 — 점검 행은 PC 가 다시 보내면 생기는 자료라(연결 키·작업·보고는 이 표에 없다) 남길 값으로 바꾸지 않는다.
begin;

delete from public.agent_pc_checks where os = 'windows';

alter table public.agent_pc_checks
  drop constraint agent_pc_checks_os_check,
  add constraint agent_pc_checks_os_check check (os in ('macos','wsl','linux'));

commit;
