-- 기존 프로필은 관리자가 명시적으로 허용할 때만 사용자 선택 목록에 표시한다.
alter table public.llm_profiles add column chat_enabled boolean not null default false;
comment on column public.llm_profiles.chat_enabled is '업무·회의록 대화에서 사용자가 선택할 수 있는 프로필. 전역 기본값과 별개.';

alter table public.llm_profiles drop constraint llm_profiles_provider_check,
  add constraint llm_profiles_provider_check check (provider in ('gemini', 'openai', 'anthropic'));
