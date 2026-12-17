-- Claude 프로필이 남아 있으면 실패시켜 설정·인증 정보를 보존한다. 관리자가 정리한 뒤 다시 실행한다.
alter table public.llm_profiles drop constraint llm_profiles_provider_check,
  add constraint llm_profiles_provider_check check (provider in ('gemini', 'openai'));
alter table public.llm_profiles drop column if exists chat_enabled;
