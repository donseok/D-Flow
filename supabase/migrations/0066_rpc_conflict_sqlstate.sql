-- 0066_rpc_conflict_sqlstate.sql
-- 충돌 신호의 SQLSTATE 를 40001(serialization_failure) → P0001 로 바꾼다. 메시지·detail 은 그대로다.
-- 왜:
--   · PostgREST(hasql-transaction)는 40001 을 재시도 대상으로 보고 같은 RPC 를 그 자리에서 다시 돌린다. 이 함수들의 충돌은 같은 입력이면
--     다시 나는 것(낡은 버전 토큰·사라진 lease·바뀐 원본)이라, 한 번의 호출이 게이트웨이 시간 초과(약 60초, 504)까지 응답하지 않는다.
--     로컬 실측(2026-12-20, PostgREST v14.3): finish_wiki_project_rebuild_step 의 lease 충돌이 60,060ms 뒤 504 로 끝났고, 클라이언트가 끊긴
--     뒤에도 PostgREST 는 같은 호출을 초당 수천 번 되풀이했다(상한 없음 — 연결 하나와 CPU 를 붙잡는다).
--   · 앱은 이미 메시지(토큰)로 충돌을 가른다(설정 오류 표·위키 문서 액션·위키 워커). 0012 SETTINGS_REVISION_CONFLICT·0065
--     CHANGE_POST_VERSION_CONFLICT 와 같은 꼴 — 정본 개정 §동시성: "동시성 충돌에 SQLSTATE 40001 을 쓰지 않는다. 대신 P0001 과 메시지 토큰".
-- 무엇: 아래 여덟 함수를 0065 적용 뒤의 현재 정의(pg_get_functiondef)에서 그대로 옮기고 errcode '40001' 만 'P0001' 로 바꿨다.
--   apply_wiki_extracted_item_atomic — WIKI_PROJECT_REBUILD_FENCE · WIKI_JOB_LEASE_LOST · WIKI_CURRENT_RACE(detail 셋)
--     (본문 주석 한 줄도 고쳤다 — 40001 을 재시도 신호라고 적은 줄)
--   claim_wiki_project_rebuild_step — WIKI_PROJECT_REBUILD_MINUTE_JOB_RACE(최신 정의 0056)
--   create_project_with_settings — FORM_TEMPLATE_COPY_CHANGED(최신 정의 0034)
--   finish_wiki_processing_job — WIKI_JOB_LEASE_LOST
--   finish_wiki_project_rebuild_step — WIKI_PROJECT_REBUILD_LEASE_LOST
--   restore_wiki_document_revision · save_wiki_document · verify_wiki_document — WIKI_DOCUMENT_EDIT_CONFLICT
--   (PROJECT_MEMBER_RETRY 의 update_project_member_with_identity 는 0003 에서 사라져 대상이 아니다.)
--   시그니처가 같아 create or replace 는 소유자·ACL·comment 를 유지한다. SECURITY DEFINER·search_path 는 정의에 그대로 있다.
--   내부에서 이 코드를 잡는 SQL 처리기(exception when serialization_failure / sqlstate '40001')는 없고, 이 함수들을 부르는 SQL 함수도 없다(적용 전 실측).
-- 사전검사 RPC_SQLSTATE_PRECHECK: 본문에 40001 이 든 public 함수가 정확히 이 여덟(시그니처까지)이 아니면 아무것도 바꾸지 않는다(대상 DB 가 다른 상태).
-- 사후검사 RPC_SQLSTATE_POSTCHECK: public 함수 본문에 40001 이 하나도 없다 + 여덟 함수의 소유자·ACL·DEFINER·설정(search_path)이 적용 전과 같다.
-- 데이터: 바뀌는 행이 없다.
-- 롤백: supabase/rollbacks/*_rpc_conflict_sqlstate_rollback.sql(적용 전 정의를 그대로 되돌린다 — 앱을 먼저 되돌릴 필요는 없다: 앱은 코드가 아니라 메시지로 가른다).

begin;

create temp table rpc_sqlstate_before on commit drop as
  select p.oid, p.proname::text || '(' || pg_catalog.oidvectortypes(p.proargtypes) || ')' as sig, p.proowner, p.proacl::text as proacl, p.prosecdef, p.proconfig
    from pg_catalog.pg_proc p
    join pg_catalog.pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.prosrc ~ '40001';

do $$
declare
  v_names text[];
begin
  select pg_catalog.array_agg(b.sig order by b.sig) into v_names from rpc_sqlstate_before b;
  if v_names is distinct from array[
    'apply_wiki_extracted_item_atomic(uuid, uuid, bigint, text, integer, uuid, uuid, integer, text, text, text, text, text, text, text, text, text, boolean, timestamp with time zone, timestamp with time zone, text, text, date, jsonb, uuid, text, timestamp with time zone, text)',
    'claim_wiki_project_rebuild_step(uuid, text, integer)',
    'create_project_with_settings(uuid, text, date, date, text, jsonb, uuid, uuid, uuid, integer, uuid, bigint, jsonb)',
    'finish_wiki_processing_job(bigint, text, boolean, jsonb, text, timestamp with time zone)',
    'finish_wiki_project_rebuild_step(uuid, text, text, timestamp with time zone)',
    'restore_wiki_document_revision(uuid, uuid, timestamp with time zone)',
    'save_wiki_document(uuid, text, text, text, timestamp with time zone)',
    'verify_wiki_document(uuid, integer, timestamp with time zone)'
  ]::text[] then
    raise exception 'RPC_SQLSTATE_PRECHECK: 본문에 40001 이 든 public 함수 목록이 예상과 다르다: %', v_names;
  end if;
end $$;

-- apply_wiki_extracted_item_atomic
CREATE OR REPLACE FUNCTION public."apply_wiki_extracted_item_atomic"(p_project_id uuid, p_topic_id uuid, p_wiki_job_id bigint, p_job_locked_by text, p_apply_generation integer, p_minute_id uuid, p_minute_version_id uuid, p_minute_version_no integer, p_body_hash text, p_kind text, p_statement text, p_statement_hash text, p_knowledge_key text, p_certainty text, p_decision_state text, p_source_relation text, p_requested_change text, p_can_auto_apply boolean, p_observed_at timestamp with time zone, p_valid_from timestamp with time zone, p_owner_team text, p_owner_name text, p_due_date date, p_sources jsonb, p_expected_current_id uuid, p_expected_current_hash text, p_expected_current_updated_at timestamp with time zone, p_idempotency_key text)
 RETURNS TABLE(outcome text, wiki_item_id uuid, source_id uuid, change_event_id uuid, applied_change_type text)
 LANGUAGE plpgsql
 SET search_path TO 'public', 'extensions'
AS $function$
declare
  v_now timestamptz := clock_timestamp();
  v_minute_project_id uuid;
  v_minute_archived_at timestamptz;
  v_version_body_hash text;
  v_latest_version_no integer;
  v_latest_body_hash text;
  v_rebuild public.wiki_project_rebuild_jobs%rowtype;
  v_job public.wiki_processing_jobs%rowtype;
  v_current public.wiki_items%rowtype;
  v_target public.wiki_items%rowtype;
  v_has_current boolean := false;
  v_can_auto boolean := coalesce(p_can_auto_apply, false);
  v_must_conflict boolean := false;
  v_is_replay boolean := false;
  v_close_at timestamptz := coalesce(p_valid_from, p_observed_at);
  v_before_snapshot jsonb;
  v_after_snapshot jsonb;
  v_applied_change text;
  v_outcome text;
  v_reason text;
  v_relation_to_current text;
  v_event public.wiki_change_events%rowtype;
  v_source_record record;
  v_source_id uuid;
  v_first_source_id uuid;
begin
  -- RPC 경계에서도 열거값, 길이, 원본 version을 검증한다. service key 유출이나 앱 버그가
  -- 있어도 다른 프로젝트/버전의 provenance를 연결할 수 없어야 한다.
  if p_project_id is null
     or p_topic_id is null
     or p_wiki_job_id is null
     or nullif(btrim(p_job_locked_by), '') is null
     or p_apply_generation is null
     or p_apply_generation < 0
     or p_minute_id is null
     or p_minute_version_id is null
     or p_minute_version_no is null
     or p_minute_version_no < 1 then
    raise exception 'WIKI_APPLY_SCOPE_INVALID' using errcode = '22023';
  end if;
  if p_kind is null
     or p_kind not in ('decision','fact','action','question','risk','constraint','rationale') then
    raise exception 'WIKI_APPLY_KIND_INVALID' using errcode = '22023';
  end if;
  if p_certainty is null or p_certainty not in ('explicit','tentative') then
    raise exception 'WIKI_APPLY_CERTAINTY_INVALID' using errcode = '22023';
  end if;
  if p_decision_state is not null
     and p_decision_state not in ('proposed','tentative','confirmed','reversed') then
    raise exception 'WIKI_APPLY_DECISION_STATE_INVALID' using errcode = '22023';
  end if;
  if p_kind <> 'decision' and p_decision_state is not null then
    raise exception 'WIKI_APPLY_DECISION_STATE_KIND_MISMATCH' using errcode = '22023';
  end if;
  if p_source_relation is null
     or p_source_relation not in ('supports','contradicts','resolves') then
    raise exception 'WIKI_APPLY_SOURCE_RELATION_INVALID' using errcode = '22023';
  end if;
  if p_requested_change is null or p_requested_change not in (
    'new','reaffirm','refine','supersede','reverse','conflict','resolve'
  ) then
    raise exception 'WIKI_APPLY_CHANGE_INVALID' using errcode = '22023';
  end if;
  if nullif(btrim(p_statement), '') is null
     or char_length(p_statement) > 1000
     or nullif(btrim(p_knowledge_key), '') is null
     or char_length(p_knowledge_key) > 160
     or nullif(btrim(p_body_hash), '') is null
     or nullif(btrim(p_statement_hash), '') is null
     or char_length(coalesce(p_owner_name, '')) > 100
     -- statement_hash는 앱의 NFKC/space/dash/문장부호/lower 정규화 결과 해시다.
     -- PostgreSQL에서 그 정규화를 어설프게 재현하지 않고 wire format만 검증한다.
     or p_statement_hash !~ '^[0-9a-f]{16}$' then
    raise exception 'WIKI_APPLY_CONTENT_INVALID' using errcode = '22023';
  end if;
  if nullif(btrim(p_idempotency_key), '') is null
     or char_length(p_idempotency_key) > 1000 then
    raise exception 'WIKI_APPLY_IDEMPOTENCY_KEY_INVALID' using errcode = '22023';
  end if;
  if p_sources is null
     or jsonb_typeof(p_sources) <> 'array'
     or jsonb_array_length(p_sources) < 1
     or jsonb_array_length(p_sources) > 8 then
    raise exception 'WIKI_APPLY_SOURCES_INVALID' using errcode = '22023';
  end if;
  if exists (
    select 1
    from jsonb_array_elements(p_sources) source(value)
    where jsonb_typeof(source.value) <> 'object'
       or jsonb_typeof(source.value -> 'block_index') is distinct from 'number'
       or (source.value ->> 'block_index') !~ '^[0-9]+$'
       or jsonb_typeof(source.value -> 'block_hash') is distinct from 'string'
       or nullif(source.value ->> 'block_hash', '') is null
       or jsonb_typeof(source.value -> 'evidence_excerpt') is distinct from 'string'
       or char_length(source.value ->> 'evidence_excerpt') > 1000
  ) then
    raise exception 'WIKI_APPLY_SOURCE_ENTRY_INVALID' using errcode = '22023';
  end if;
  if (
    select count(*) <> count(distinct (source.value ->> 'block_index')::integer)
    from jsonb_array_elements(p_sources) source(value)
  ) then
    raise exception 'WIKI_APPLY_SOURCE_DUPLICATE' using errcode = '22023';
  end if;

  if p_expected_current_id is not null
     and nullif(btrim(p_expected_current_hash), '') is null then
    raise exception 'WIKI_APPLY_EXPECTED_CURRENT_INVALID' using errcode = '22023';
  end if;

  select mi.project_id, mi.archived_at
  into v_minute_project_id, v_minute_archived_at
  from public.minutes mi
  where mi.id = p_minute_id
  for share;
  if not found then
    raise exception 'WIKI_APPLY_MINUTE_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_minute_archived_at is not null or v_minute_project_id is distinct from p_project_id then
    raise exception 'WIKI_APPLY_MINUTE_SCOPE_MISMATCH' using errcode = '23514';
  end if;

  -- minute → project rebuild → job 순서로 SHARE lock을 잡는다. rebuild generation이
  -- pending/running/dead-letter인 동안에는 그 generation의 exact bound step만 쓸 수
  -- 있다. reset 이전 구 worker와 순서 밖의 일반 job은 item mutation 전에 차단된다.
  select rebuild.* into v_rebuild
  from public.wiki_project_rebuild_jobs rebuild
  where rebuild.project_id = p_project_id
  for share;
  if found
     and v_rebuild.status <> 'done'
     and not (
       v_rebuild.status = 'running'
       and v_rebuild.generation = v_rebuild.step_rebuild_generation
       and v_rebuild.step_wiki_job_id = p_wiki_job_id
       and v_rebuild.step_wiki_apply_generation = p_apply_generation
     ) then
    raise exception 'WIKI_PROJECT_REBUILD_FENCE' using errcode = 'P0001';
  end if;

  -- lease 회수/force/새 worker 완료가 먼저였다면 stale worker는 mutation 없이 끝난다.
  select job.* into v_job
  from public.wiki_processing_jobs job
  where job.id = p_wiki_job_id
    and job.project_id = p_project_id
    and job.minute_id = p_minute_id
    and job.minute_version_id = p_minute_version_id
    and job.status = 'running'
    and job.locked_by = p_job_locked_by
    and job.apply_generation = p_apply_generation
  for share;
  if not found then
    raise exception 'WIKI_JOB_LEASE_LOST' using errcode = 'P0001';
  end if;

  select mv.body_hash
  into v_version_body_hash
  from public.minute_versions mv
  where mv.id = p_minute_version_id
    and mv.minute_id = p_minute_id
    and mv.version_no = p_minute_version_no;
  if not found then
    raise exception 'WIKI_APPLY_VERSION_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_version_body_hash is distinct from p_body_hash then
    raise exception 'WIKI_APPLY_VERSION_HASH_MISMATCH' using errcode = '23514';
  end if;
  select latest.version_no, latest.body_hash
  into v_latest_version_no, v_latest_body_hash
  from public.minute_versions latest
  where latest.minute_id = p_minute_id
  order by latest.version_no desc
  limit 1;
  if v_latest_version_no > p_minute_version_no
     and v_latest_body_hash is distinct from p_body_hash then
    -- minutes 행의 SHARE lock을 잡은 상태에서 검사하므로, 이 판정과 item commit 사이에
    -- 내용이 다른 새 version을 만드는 minute commit RPC가 끼어들 수 없다. 파일 연결
    -- 등 동일 body의 새 version은 기존 immutable source를 그대로 사용해도 의미가 같다.
    raise exception 'WIKI_STALE_MINUTE_VERSION' using errcode = '55000';
  end if;

  perform 1
  from public.wiki_topics topic
  where topic.id = p_topic_id
    and topic.project_id = p_project_id;
  if not found then
    raise exception 'WIKI_APPLY_TOPIC_SCOPE_MISMATCH' using errcode = '23514';
  end if;
  if p_owner_team is not null and not exists (
    select 1 from public.teams team
    where team.code = p_owner_team and team.active
  ) then
    raise exception 'WIKI_APPLY_OWNER_TEAM_INVALID' using errcode = '23503';
  end if;

  -- project/topic/kind/knowledge-key가 같은 모든 자동 반영을 커밋까지 직렬화한다.
  perform pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      p_project_id::text || ':' || p_topic_id::text || ':' || p_kind || ':' || p_knowledge_key,
      0
    )
  );

  -- 같은 추출 입력이 이미 커밋됐다면 item/event는 다시 만들지 않는다. 아래 공통 source
  -- upsert는 계속 실행하여 soft-retracted source도 안전하게 재활성화한다.
  select event.* into v_event
  from public.wiki_change_events event
  where event.idempotency_key = p_idempotency_key;
  if found then
    if v_event.project_id is distinct from p_project_id
       or v_event.minute_id is distinct from p_minute_id
       or v_event.minute_version_id is distinct from p_minute_version_id
       or coalesce(
         v_event.after_snapshot ->> 'knowledge_key',
         v_event.before_snapshot ->> 'knowledge_key'
       ) is distinct from p_knowledge_key then
      raise exception 'WIKI_APPLY_IDEMPOTENCY_COLLISION' using errcode = '23505';
    end if;
    if v_event.wiki_item_id is null then
      raise exception 'WIKI_APPLY_IDEMPOTENCY_TARGET_MISSING' using errcode = '55000';
    end if;

    select item.* into v_target
    from public.wiki_items item
    where item.id = v_event.wiki_item_id;
    if not found
       or v_target.project_id is distinct from p_project_id
       or v_target.topic_id is distinct from p_topic_id
       or v_target.kind is distinct from p_kind
       or v_target.knowledge_key is distinct from p_knowledge_key then
      raise exception 'WIKI_APPLY_IDEMPOTENCY_TARGET_MISMATCH' using errcode = '23514';
    end if;

    v_is_replay := true;
    v_applied_change := v_event.change_type;
    v_outcome := case
      when v_event.change_type = 'reaffirm' then 'reaffirmed'
      when v_event.change_type = 'conflict' then 'conflicted'
      when v_event.change_type = 'new'
        and v_event.after_snapshot ->> 'lifecycle_state' = 'conflicted' then 'conflicted'
      when v_event.change_type = 'new' then 'created'
      else 'changed'
    end;
  else
    select item.* into v_current
    from public.wiki_items item
    where item.project_id = p_project_id
      and item.topic_id = p_topic_id
      and item.kind = p_kind
      and item.knowledge_key = p_knowledge_key
      and item.lifecycle_state in ('active','open','conflicted')
    order by item.updated_at desc, item.id desc
    limit 1
    for update;
    v_has_current := found;

    -- 앱이 분류에 사용한 current와 잠금 안의 current가 다르면 stale 판정을 적용하지 않는다.
    -- 메시지 WIKI_CURRENT_RACE(SQLSTATE P0001)는 호출자가 전체 판정/RPC를 안전하게 재시도할 수 있는 명시적 신호다(0066 — 직렬화 실패 코드는 PostgREST 가 스스로 재시도해 쓰지 않는다).
    if p_expected_current_id is null and v_has_current then
      raise exception 'WIKI_CURRENT_RACE'
        using errcode = 'P0001', detail = 'expected no current item, but one now exists';
    elsif p_expected_current_id is not null and not v_has_current then
      raise exception 'WIKI_CURRENT_RACE'
        using errcode = 'P0001', detail = 'expected current item no longer exists';
    elsif p_expected_current_id is not null and (
      v_current.id is distinct from p_expected_current_id
      or v_current.statement_hash is distinct from p_expected_current_hash
      or (
        p_expected_current_updated_at is not null
        and v_current.updated_at is distinct from p_expected_current_updated_at
      )
    ) then
      raise exception 'WIKI_CURRENT_RACE'
        using errcode = 'P0001', detail = 'current item id/hash/version changed';
    end if;

    if v_has_current then
      v_before_snapshot := jsonb_build_object(
        'id', v_current.id,
        'project_id', v_current.project_id,
        'topic_id', v_current.topic_id,
        'kind', v_current.kind,
        'statement', v_current.statement,
        'statement_hash', v_current.statement_hash,
        'knowledge_key', v_current.knowledge_key,
        'lifecycle_state', v_current.lifecycle_state,
        'certainty', v_current.certainty,
        'decision_state', v_current.decision_state
      );

      -- 수동 항목은 잠금 플래그와 무관하게 AI가 변경하지 않는다. 동일 statement의
      -- reaffirm 근거만 아래 분기에서 추가할 수 있고, 다른 명시적 내용은 conflict로 보존한다.
      if v_current.origin = 'manual' then
        v_can_auto := false;
      end if;

      -- 앱의 결정형 gate 결과를 신뢰하되, 파괴적 변경의 핵심 조건은 DB에서도 다시
      -- 계산한다. manual/locked/tentative/과거 입력은 service 호출 버그가 있어도
      -- current를 못 바꾼다.
      if p_requested_change in ('refine','supersede','reverse','resolve')
         and (
           v_current.auto_update_locked
           or p_certainty <> 'explicit'
           or (
             coalesce(v_current.valid_from, v_current.observed_at) is not null
             and (
               v_close_at is null
               or v_close_at < coalesce(v_current.valid_from, v_current.observed_at)
             )
           )
         ) then
        v_can_auto := false;
      end if;

      -- 같은 회의록의 더 최신 immutable version이 이미 이 항목을 뒷받침하면, 오래된
      -- version의 파괴적 refine/supersede/reverse/resolve를 다시 허용하지 않는다.
      if exists (
        select 1
        from public.wiki_item_sources source
        join public.minute_versions version
          on version.id = source.minute_version_id
         and version.minute_id = source.minute_id
        where source.wiki_item_id = v_current.id
          and source.minute_id = p_minute_id
          and source.retracted_at is null
          and version.version_no > p_minute_version_no
      ) then
        v_can_auto := false;
      end if;
    end if;

    -- 동일 statement는 모델 분류보다 우선하여 항상 reaffirm으로 수렴한다.
    if v_has_current and (
      v_current.statement_hash = p_statement_hash
      or p_requested_change = 'reaffirm'
    ) then
      v_target := v_current;
      v_after_snapshot := v_before_snapshot;
      v_applied_change := 'reaffirm';
      v_outcome := 'reaffirmed';
      v_reason := '후속 회의록에서 동일한 명시적 근거를 확인했습니다.';

    elsif v_has_current
       and p_requested_change in ('resolve','reverse')
       and v_can_auto then
      update public.wiki_items item
      set lifecycle_state = case
            when p_requested_change = 'reverse' then 'superseded'
            else 'resolved'
          end,
          decision_state = case
            when p_requested_change = 'reverse' then 'reversed'
            else item.decision_state
          end,
          updated_at = v_now
      where item.id = v_current.id
      returning item.* into v_target;

      v_applied_change := p_requested_change;
      v_outcome := 'changed';
      v_reason := case
        when p_requested_change = 'reverse'
          then '회의록에 기존 결정의 철회가 명시되었습니다.'
        else '회의록에 완료 또는 해소가 명시되었습니다.'
      end;

    else
      v_must_conflict := v_has_current and (
        p_requested_change = 'conflict'
        or (not v_can_auto and p_certainty = 'explicit')
      );

      if v_has_current and (p_certainty = 'tentative' or v_must_conflict) then
        insert into public.wiki_items (
          project_id, topic_id, kind, statement, statement_hash, knowledge_key,
          lifecycle_state, certainty, decision_state, owner_team, due_date,
          observed_at, valid_from, origin, structured_data
        ) values (
          p_project_id, p_topic_id, p_kind, p_statement, p_statement_hash, p_knowledge_key,
          case when v_must_conflict then 'conflicted' else 'open' end,
          p_certainty, p_decision_state, p_owner_team, p_due_date,
          p_observed_at, p_valid_from, 'ai',
          case
            when nullif(btrim(p_owner_name), '') is null then '{}'::jsonb
            else jsonb_build_object('owner_name', p_owner_name)
          end
        )
        returning * into v_target;

        if v_must_conflict then
          v_relation_to_current := 'contradicts';
          v_applied_change := 'conflict';
          v_outcome := 'conflicted';
          v_reason := '기존 지식과 상충하거나 자동 갱신 잠금이 있어 별도 항목으로 보존했습니다.';
        else
          v_applied_change := 'new';
          v_outcome := 'created';
          v_reason := '잠정 표현이므로 현재 지식을 바꾸지 않고 열린 항목으로 추가했습니다.';
        end if;

      elsif v_has_current
         and p_requested_change = 'refine'
         and v_can_auto then
        update public.wiki_items item
        set statement = p_statement,
            statement_hash = p_statement_hash,
            certainty = p_certainty,
            decision_state = p_decision_state,
            owner_team = coalesce(p_owner_team, item.owner_team),
            due_date = p_due_date,
            observed_at = p_observed_at,
            valid_from = p_valid_from,
            updated_at = v_now
        where item.id = v_current.id
        returning item.* into v_target;

        v_applied_change := 'refine';
        v_outcome := 'changed';
        v_reason := '후속 회의록의 명시적 보완 내용으로 현재 지식을 정교화했습니다.';

      elsif v_has_current
         and p_requested_change = 'supersede'
         and v_can_auto then
        if v_close_at is null then
          raise exception 'WIKI_APPLY_SUPERSEDE_TIME_REQUIRED' using errcode = '22023';
        end if;
        if v_current.valid_from is not null and v_close_at < v_current.valid_from then
          raise exception 'WIKI_APPLY_SUPERSEDE_TIME_INVALID' using errcode = '22023';
        end if;

        insert into public.wiki_items (
          project_id, topic_id, kind, statement, statement_hash, knowledge_key,
          lifecycle_state, certainty, decision_state, owner_team, due_date,
          observed_at, valid_from, origin, structured_data
        ) values (
          p_project_id, p_topic_id, p_kind, p_statement, p_statement_hash, p_knowledge_key,
          case
            when p_source_relation = 'contradicts' then 'conflicted'
            when p_certainty = 'tentative' then 'open'
            when p_kind in ('action','question','risk') then 'open'
            else 'active'
          end,
          p_certainty, p_decision_state, p_owner_team, p_due_date,
          p_observed_at, p_valid_from, 'ai',
          case
            when nullif(btrim(p_owner_name), '') is null then '{}'::jsonb
            else jsonb_build_object('owner_name', p_owner_name)
          end
        )
        returning * into v_target;

        update public.wiki_items item
        set lifecycle_state = 'superseded',
            -- 처리 시각이 아니라 회의록이 명시한 효력 시점(없으면 관찰 시점)으로 닫는다.
            valid_to = v_close_at,
            updated_at = v_now
        where item.id = v_current.id;

        v_relation_to_current := 'supersedes';
        v_applied_change := 'supersede';
        v_outcome := 'changed';
        v_reason := '후속 회의록의 명시적 변경 내용으로 현재 지식을 교체했습니다.';

      else
        -- current가 없거나 semantic relation이 unrelated/new인 독립 지식이다.
        insert into public.wiki_items (
          project_id, topic_id, kind, statement, statement_hash, knowledge_key,
          lifecycle_state, certainty, decision_state, owner_team, due_date,
          observed_at, valid_from, origin, structured_data
        ) values (
          p_project_id, p_topic_id, p_kind, p_statement, p_statement_hash, p_knowledge_key,
          case
            when p_source_relation = 'contradicts' then 'conflicted'
            when p_certainty = 'tentative' then 'open'
            when p_kind in ('action','question','risk') then 'open'
            else 'active'
          end,
          p_certainty, p_decision_state, p_owner_team, p_due_date,
          p_observed_at, p_valid_from, 'ai',
          case
            when nullif(btrim(p_owner_name), '') is null then '{}'::jsonb
            else jsonb_build_object('owner_name', p_owner_name)
          end
        )
        returning * into v_target;

        -- 기존 코드의 unrelated/new 계약처럼 독립 항목 event에는 before를 싣지 않는다.
        v_before_snapshot := null;
        v_applied_change := 'new';
        v_outcome := case
          when v_target.lifecycle_state = 'conflicted' then 'conflicted'
          else 'created'
        end;
        v_reason := case
          when p_certainty = 'explicit'
            then '회의록에서 새로운 명시적 지식을 추출했습니다.'
          else '회의록에서 새로운 열린 논의 항목을 추출했습니다.'
        end;
      end if;
    end if;

    v_after_snapshot := coalesce(v_after_snapshot, jsonb_build_object(
      'id', v_target.id,
      'project_id', v_target.project_id,
      'topic_id', v_target.topic_id,
      'kind', v_target.kind,
      'statement', v_target.statement,
      'statement_hash', v_target.statement_hash,
      'knowledge_key', v_target.knowledge_key,
      'lifecycle_state', v_target.lifecycle_state,
      'certainty', v_target.certainty,
      'decision_state', v_target.decision_state
    ));

    if v_relation_to_current is not null and v_target.id <> v_current.id then
      insert into public.wiki_item_relations (
        from_item_id, to_item_id, relation
      ) values (
        v_target.id, v_current.id, v_relation_to_current
      )
      on conflict on constraint wiki_item_relations_edge_unique do nothing;
    end if;
  end if;

  -- target item에 모든 evidence source를 붙인다. unique source는 재사용하고, 철회된 동일
  -- source는 되살린다. 같은 키인데 immutable provenance가 다르면 조용히 덮지 않고 실패한다.
  for v_source_record in
    select source.value, source.ordinality
    from jsonb_array_elements(p_sources) with ordinality source(value, ordinality)
    order by source.ordinality
  loop
    v_source_id := null;
    insert into public.wiki_item_sources as existing_source (
      wiki_item_id, minute_id, minute_version_id, body_hash,
      block_index, block_hash, evidence_excerpt, relation
    ) values (
      v_target.id,
      p_minute_id,
      p_minute_version_id,
      p_body_hash,
      (v_source_record.value ->> 'block_index')::integer,
      v_source_record.value ->> 'block_hash',
      v_source_record.value ->> 'evidence_excerpt',
      p_source_relation
    )
    on conflict on constraint wiki_item_sources_source_unique
    do update set
      retracted_at = null,
      retraction_reason = null
    where existing_source.minute_id = excluded.minute_id
      and existing_source.body_hash = excluded.body_hash
      and existing_source.block_hash = excluded.block_hash
      and existing_source.evidence_excerpt = excluded.evidence_excerpt
    returning existing_source.id into v_source_id;

    if v_source_id is null then
      raise exception 'WIKI_APPLY_SOURCE_PROVENANCE_MISMATCH' using errcode = '23514';
    end if;
    v_first_source_id := coalesce(v_first_source_id, v_source_id);
  end loop;

  if not v_is_replay then
    insert into public.wiki_change_events (
      project_id, wiki_item_id, minute_id, source_id,
      change_type, before_snapshot, after_snapshot, reason, idempotency_key, created_at
    ) values (
      p_project_id, v_target.id, p_minute_id, v_first_source_id,
      v_applied_change, v_before_snapshot, v_after_snapshot, v_reason,
      p_idempotency_key, v_now
    )
    on conflict (idempotency_key) where idempotency_key is not null
    do nothing
    returning * into v_event;

    if not found then
      select event.* into v_event
      from public.wiki_change_events event
      where event.idempotency_key = p_idempotency_key;
      if not found
         or v_event.project_id is distinct from p_project_id
         or v_event.wiki_item_id is distinct from v_target.id then
        raise exception 'WIKI_APPLY_EVENT_IDEMPOTENCY_MISMATCH' using errcode = '23505';
      end if;
    end if;
  end if;

  update public.wiki_topics topic
  set last_changed_at = v_now,
      updated_at = v_now
  where topic.id = p_topic_id
    and topic.project_id = p_project_id;

  outcome := v_outcome;
  wiki_item_id := v_target.id;
  source_id := v_first_source_id;
  change_event_id := v_event.id;
  applied_change_type := v_applied_change;
  return next;
end
$function$;

-- claim_wiki_project_rebuild_step
CREATE OR REPLACE FUNCTION public.claim_wiki_project_rebuild_step(p_project_id uuid, p_locked_by text, p_lease_seconds integer)
 RETURNS TABLE(claimed_project_id uuid, rebuild_generation bigint, minute_id uuid, minute_version_id uuid, wiki_job_id bigint, wiki_apply_generation integer, body_md text, observed_sort timestamp without time zone, finished boolean)
 LANGUAGE plpgsql
 SET search_path TO 'public', 'extensions'
AS $function$
declare
  v_rebuild public.wiki_project_rebuild_jobs%rowtype;
  v_candidate record;
  v_wiki_job public.wiki_processing_jobs%rowtype;
  v_version_body text;
  v_lease_seconds integer := greatest(coalesce(p_lease_seconds, 120), 10);
  v_now timestamp with time zone := clock_timestamp();
  v_lease_expires timestamp with time zone := v_now + make_interval(secs => v_lease_seconds);
  v_existing_job boolean := false;
begin
  select rebuild.* into v_rebuild
  from public.wiki_project_rebuild_jobs rebuild
  where (p_project_id is null or rebuild.project_id = p_project_id)
    and not exists (select 1 from public.projects ap join public.workspaces aw on aw.id = ap.workspace_id
                     where ap.id = rebuild.project_id and aw.archived_at is not null)
    and rebuild.run_after <= v_now
    and (
      rebuild.status = 'pending'
      or (rebuild.status = 'running' and rebuild.locked_at < v_now - make_interval(secs => v_lease_seconds))
    )
  order by rebuild.run_after, rebuild.updated_at, rebuild.project_id
  limit 1
  for update skip locked;
  if not found then
    return;
  end if;

  if v_rebuild.rerun_requested then
    update public.wiki_project_rebuild_jobs rebuild
    set status = 'pending',
        rerun_requested = false,
        cursor_observed_sort = null,
        cursor_minute_id = null,
        step_observed_sort = null,
        step_minute_id = null,
        step_minute_version_id = null,
        step_rebuild_generation = null,
        step_wiki_job_id = null,
        step_wiki_apply_generation = null,
        attempts = 0,
        run_after = v_now,
        locked_at = null,
        locked_by = null,
        last_error = null,
        updated_at = v_now
    where rebuild.project_id = v_rebuild.project_id
    returning rebuild.* into v_rebuild;
  end if;

  if v_rebuild.reset_generation is distinct from v_rebuild.generation then
    insert into public.wiki_change_events (
      project_id, wiki_item_id, minute_id, source_id,
      change_type, before_snapshot, after_snapshot, reason,
      idempotency_key, created_at
    )
    select
      item.project_id,
      item.id,
      null,
      null,
      'retract',
      to_jsonb(item),
      to_jsonb(item) || jsonb_build_object(
        'lifecycle_state', 'archived',
        'updated_at', v_now
      ),
      '프로젝트 Wiki 시간순 재구성 전 자동 지식을 초기화했습니다.',
      'wiki-project-reset-v1:' || v_rebuild.project_id::text
        || ':' || v_rebuild.generation::text || ':' || item.id::text,
      v_now
    from public.wiki_items item
    where item.project_id = v_rebuild.project_id
      and item.origin = 'ai'
      and not item.auto_update_locked
      and item.lifecycle_state in ('active', 'open', 'conflicted')
    on conflict (idempotency_key) where idempotency_key is not null
    do nothing;

    update public.wiki_item_sources source
    set retracted_at = v_now,
        retraction_reason = '프로젝트 Wiki 시간순 재구성 전 자동 지식 초기화'
    where source.retracted_at is null
      and exists (
        select 1
        from public.wiki_items item
        where item.id = source.wiki_item_id
          and item.project_id = v_rebuild.project_id
          and item.origin = 'ai'
          and not item.auto_update_locked
          and item.lifecycle_state in ('active', 'open', 'conflicted')
      );

    update public.wiki_items item
    set lifecycle_state = 'archived',
        updated_at = v_now
    where item.project_id = v_rebuild.project_id
      and item.origin = 'ai'
      and not item.auto_update_locked
      and item.lifecycle_state in ('active', 'open', 'conflicted');

    update public.wiki_topics topic
    set last_changed_at = v_now,
        updated_at = v_now
    where topic.project_id = v_rebuild.project_id;

    update public.wiki_project_rebuild_jobs rebuild
    set status = 'pending',
        reset_generation = rebuild.generation,
        cursor_observed_sort = null,
        cursor_minute_id = null,
        step_observed_sort = null,
        step_minute_id = null,
        step_minute_version_id = null,
        step_rebuild_generation = null,
        step_wiki_job_id = null,
        step_wiki_apply_generation = null,
        attempts = 0,
        locked_at = null,
        locked_by = null,
        last_error = null,
        updated_at = v_now
    where rebuild.project_id = v_rebuild.project_id
    returning rebuild.* into v_rebuild;
  end if;

  if v_rebuild.step_wiki_job_id is not null then
    select version.body_md into v_version_body
    from public.minute_versions version
    where version.id = v_rebuild.step_minute_version_id
      and version.minute_id = v_rebuild.step_minute_id;
    if not found then
      raise exception 'WIKI_PROJECT_REBUILD_BOUND_VERSION_MISSING' using errcode = 'P0002';
    end if;

    update public.wiki_project_rebuild_jobs rebuild
    set status = 'running',
        locked_at = v_now,
        locked_by = p_locked_by,
        updated_at = v_now
    where rebuild.project_id = v_rebuild.project_id;

    claimed_project_id := v_rebuild.project_id;
    rebuild_generation := v_rebuild.step_rebuild_generation;
    minute_id := v_rebuild.step_minute_id;
    minute_version_id := v_rebuild.step_minute_version_id;
    wiki_job_id := v_rebuild.step_wiki_job_id;
    wiki_apply_generation := v_rebuild.step_wiki_apply_generation;
    body_md := v_version_body;
    observed_sort := v_rebuild.step_observed_sort;
    finished := false;
    return next;
    return;
  end if;

  select
    m.id as minute_id,
    mv.id as minute_version_id,
    mv.body_md,
    mv.body_hash,
    mv.version_no,
    mv.created_at as version_created_at,
    m.title,
    m.minute_date,
    m.meeting_occurrence_date,
    m.created_at as minute_created_at,
    (coalesce(m.meeting_occurrence_date, m.minute_date)::text || ' ' || to_char(m.created_at, 'HH24:MI:SS.US'))::timestamp as observed_sort
  into v_candidate
  from public.minutes m
  join lateral (
    select v.*
    from public.minute_versions v
    where v.minute_id = m.id
    order by v.version_no desc
    limit 1
  ) mv on true
  where m.project_id = v_rebuild.project_id
    and (
      v_rebuild.cursor_observed_sort is null
      or (
        (coalesce(m.meeting_occurrence_date, m.minute_date)::text || ' ' || to_char(m.created_at, 'HH24:MI:SS.US'))::timestamp,
        m.id
      ) > (v_rebuild.cursor_observed_sort, v_rebuild.cursor_minute_id)
    )
  order by (coalesce(m.meeting_occurrence_date, m.minute_date)::text || ' ' || to_char(m.created_at, 'HH24:MI:SS.US'))::timestamp, m.id
  limit 1;

  if not found then
    update public.wiki_project_rebuild_jobs rebuild
    set status = 'done',
        step_observed_sort = null,
        step_minute_id = null,
        step_minute_version_id = null,
        step_rebuild_generation = null,
        step_wiki_job_id = null,
        step_wiki_apply_generation = null,
        attempts = 0,
        locked_at = null,
        locked_by = null,
        last_error = null,
        updated_at = v_now
    where rebuild.project_id = v_rebuild.project_id;

    claimed_project_id := v_rebuild.project_id;
    rebuild_generation := v_rebuild.generation;
    minute_id := null;
    minute_version_id := null;
    wiki_job_id := null;
    wiki_apply_generation := null;
    body_md := null;
    observed_sort := null;
    finished := true;
    return next;
    return;
  end if;

  select job.* into v_wiki_job
  from public.wiki_processing_jobs job
  where job.project_id = v_rebuild.project_id
    and job.minute_version_id = v_candidate.minute_version_id
  for update;
  v_existing_job := found;

  if not v_existing_job then
    insert into public.wiki_processing_jobs as job (
      project_id, minute_id, minute_version_id, body_hash,
      status, attempts, run_after, locked_at, locked_by, last_error,
      prompt_version, apply_generation, rerun_requested, payload, updated_at
    ) values (
      v_rebuild.project_id,
      v_candidate.minute_id,
      v_candidate.minute_version_id,
      v_candidate.body_hash,
      'pending',
      0,
      v_now,
      null,
      null,
      null,
      'wiki-v2',
      0,
      false,
      jsonb_build_object(
        'applyGeneration', 0,
        'minute', jsonb_build_object(
          'projectId', v_rebuild.project_id,
          'title', v_candidate.title,
          'minuteDate', v_candidate.minute_date,
          'meetingOccurrenceDate', v_candidate.meeting_occurrence_date,
          'createdAt', v_candidate.minute_created_at
        ),
        'version', jsonb_build_object(
          'id', v_candidate.minute_version_id,
          'versionNo', v_candidate.version_no,
          'createdAt', v_candidate.version_created_at
        ),
        'projectRebuildGeneration', v_rebuild.generation
      ),
      v_now
    )
    on conflict on constraint wiki_processing_jobs_project_version_unique do nothing
    returning job.* into v_wiki_job;

    if not found then
      select job.* into v_wiki_job
      from public.wiki_processing_jobs job
      where job.project_id = v_rebuild.project_id
        and job.minute_version_id = v_candidate.minute_version_id
      for update;
      if not found then
        raise exception 'WIKI_PROJECT_REBUILD_MINUTE_JOB_RACE' using errcode = 'P0001';
      end if;
    end if;
  end if;

  update public.wiki_project_rebuild_jobs rebuild
  set status = 'running',
      step_observed_sort = v_candidate.observed_sort,
      step_minute_id = v_candidate.minute_id,
      step_minute_version_id = v_candidate.minute_version_id,
      step_rebuild_generation = v_rebuild.generation,
      step_wiki_job_id = v_wiki_job.id,
      step_wiki_apply_generation = v_wiki_job.apply_generation,
      attempts = 0,
      locked_at = v_now,
      locked_by = p_locked_by,
      last_error = null,
      updated_at = v_now
  where rebuild.project_id = v_rebuild.project_id;

  claimed_project_id := v_rebuild.project_id;
  rebuild_generation := v_rebuild.generation;
  minute_id := v_candidate.minute_id;
  minute_version_id := v_candidate.minute_version_id;
  wiki_job_id := v_wiki_job.id;
  wiki_apply_generation := v_wiki_job.apply_generation;
  body_md := v_candidate.body_md;
  observed_sort := v_candidate.observed_sort;
  finished := false;
  return next;
end;
$function$;

-- create_project_with_settings
CREATE OR REPLACE FUNCTION public.create_project_with_settings(p_workspace_id uuid, p_name text, p_start_date date, p_end_date date, p_description text, p_values jsonb, p_copy_from uuid, p_actor uuid, p_command_id uuid, p_schema_version integer, p_destination_id uuid, p_source_revision bigint, p_form_manifest jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_values jsonb := coalesce(p_values, '{}'::jsonb);
  v_digest text;
  v_dup_project uuid;
  v_dup_digest text;
  v_project uuid;
  k text;
  v_revision bigint;
  v_manifest jsonb;
  v_ft record;
  v_path text;
begin
  if not public.actor_is_workspace_admin(p_actor, p_workspace_id) then
    raise exception using errcode = '42501', message = 'COPY_SOURCE_FORBIDDEN';
  end if;
  -- 둘 다 잠금보다 먼저다 — null 키의 advisory 잠금은 잠그지 않고 중복 조회도 맞지 않아 멱등이 조용히 사라진다
  if p_actor is null then
    raise exception using errcode = '22023', message = 'SETTINGS_ACTOR_REQUIRED';
  end if;
  if p_command_id is null then
    raise exception using errcode = '22023', message = 'COMMAND_ID_REQUIRED';
  end if;
  if pg_catalog.jsonb_typeof(v_values) is distinct from 'object' then
    raise exception using errcode = '22023', message = 'CONFIG_INVALID:p_values';
  end if;
  -- 같은 명령의 동시 재전송을 줄 세운다. 키는 접두 문자열로 기존 advisory 키와 겹치지 않는다
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('settings-create:' || p_actor::text || ':' || p_command_id::text, 0));
  -- 격리 수준 규칙(0011 공통, 스펙 D1): 잠금 뒤 이력을 읽어 중복을 판정하므로 read committed 가 아니면 거절한다.
  -- 이 가드에서 놓치는 것: 잠금을 기다리는 사이 커밋된 같은 명령 — 프로젝트가 둘 생긴다.
  if pg_catalog.current_setting('transaction_isolation') is distinct from 'read committed' then
    raise exception using errcode = '25001', message = 'SETTINGS_ISOLATION';
  end if;
  v_digest := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object('name', p_name, 'start_date', p_start_date, 'end_date', p_end_date,
      'description', p_description, 'values', v_values, 'copy_from', p_copy_from)::text, 'UTF8')), 'hex');
  select h.project_id, h.command_digest into v_dup_project, v_dup_digest
    from public.project_settings_history h
    join public.projects p on p.id = h.project_id
   where p.workspace_id = p_workspace_id and h.command_id = p_command_id and h.changed_by = p_actor
     and h.source in ('create', 'copy')
   limit 1;
  if v_dup_project is not null then
    if v_dup_digest is distinct from v_digest then
      raise exception using errcode = '23505', message = 'COMMAND_REUSED';
    end if;
    return pg_catalog.jsonb_build_object('status', 'duplicate', 'project_id', v_dup_project, 'revision', 1);
  end if;
  if p_copy_from is null or p_destination_id is null or p_source_revision is null
     or p_source_revision < 0 or pg_catalog.jsonb_typeof(p_form_manifest) is distinct from 'array' then
    raise exception using errcode = '22023', message = 'FORM_TEMPLATE_COPY_INPUT';
  end if;
  if not exists (select 1 from public.projects p where p.id = p_copy_from and p.workspace_id = p_workspace_id) then
    raise exception using errcode = '42501', message = 'COPY_SOURCE_FORBIDDEN';
  end if;
  -- Same lock order as template activation: templates by id, then source settings.
  perform 1 from public.form_templates ft where ft.project_id = p_copy_from order by ft.id for update;
  select s.revision into v_revision from public.project_settings s where s.project_id = p_copy_from for update;
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(x) order by x.id), '[]'::jsonb) into v_manifest
    from (select ft.id, ft.form_kind, ft.storage_path, ft.size_bytes, ft.version, ft.placeholders, ft.file_name
            from public.form_templates ft where ft.project_id = p_copy_from and ft.active) x;
  if v_revision is distinct from p_source_revision or v_manifest is distinct from p_form_manifest then
    raise exception using errcode = 'P0001', message = 'FORM_TEMPLATE_COPY_CHANGED';
  end if;
  for v_ft in select * from public.form_templates ft where ft.project_id = p_copy_from and ft.active loop
    if public.form_template_path_project(v_ft.storage_path, false) is distinct from p_copy_from
       or pg_catalog.split_part(v_ft.storage_path, '/', 6) = 'incoming'
       or pg_catalog.split_part(v_ft.storage_path, '/', 5) <> v_ft.form_kind
       or pg_catalog.split_part(v_ft.storage_path, '/', 2) <> p_workspace_id::text then
      raise exception using errcode = '22023', message = 'FORM_TEMPLATE_COPY_INPUT';
    end if;
    v_path := 'ws/' || p_workspace_id::text || '/p/' || p_destination_id::text || '/' || v_ft.form_kind || '/v1.' ||
      case when v_ft.form_kind like '%_pptx' then 'pptx' else 'xlsx' end;
    if not exists (select 1 from storage.objects o where o.bucket_id = 'form-templates' and o.name = v_path
                    and (o.metadata ->> 'size')::bigint = v_ft.size_bytes) then
      raise exception using errcode = '22023', message = 'FORM_TEMPLATE_COPY_MISSING';
    end if;
    if (v_values -> ('forms.' || v_ft.form_kind) ->> 'template_id') is distinct from v_ft.id::text then
      raise exception using errcode = '22023', message = 'FORM_TEMPLATE_COPY_INPUT';
    end if;
  end loop;
  foreach k in array array['core.level_labels', 'modules.enabled'] loop
    if not (v_values ? k) then
      raise exception using errcode = '22023', message = 'CONFIG_INVALID:' || k;
    end if;
  end loop;
  insert into public.projects (id, name, start_date, end_date, description, workspace_id)
  values (p_destination_id, p_name, p_start_date, p_end_date, p_description, p_workspace_id)
  returning id into v_project;
  -- 행 생성 트리거(⑨-1)가 방금 빈 설정 행을 만들었다 — 그 행을 채운다
  update public.project_settings s
     set "values" = v_values, revision = 1, schema_version = p_schema_version,
         updated_at = pg_catalog.now(), updated_by = p_actor
   where s.project_id = v_project;
  if not found then
    raise exception using errcode = 'P0001', message = 'SETTINGS_ROW_MISSING';
  end if;
  insert into public.project_settings_history
    (project_id, revision, key, old_value, new_value, source, copied_from, command_id, command_digest, changed_by)
  select v_project, 1, e.key, null, e.value,
         case when p_copy_from is null then 'create' else 'copy' end, p_copy_from, p_command_id, v_digest, p_actor
    from pg_catalog.jsonb_each(v_values) as e(key, value)
   where e.key not like 'forms.%';
  if p_copy_from is not null then
    perform public.copy_project_config(p_copy_from, v_project);
    -- History is immutable. Insert form keys after their ids have been rewritten.
    insert into public.project_settings_history
      (project_id, revision, key, old_value, new_value, source, copied_from, command_id, command_digest, changed_by)
    select v_project, 1, e.key, null, e.value, 'copy', p_copy_from, p_command_id, v_digest, p_actor
      from public.project_settings s cross join lateral pg_catalog.jsonb_each(s."values") e
     where s.project_id = v_project and e.key like 'forms.%';
  end if;
  return pg_catalog.jsonb_build_object('status', 'applied', 'project_id', v_project, 'revision', 1);
end $function$;

-- finish_wiki_processing_job
CREATE OR REPLACE FUNCTION public.finish_wiki_processing_job(p_job_id bigint, p_locked_by text, p_succeeded boolean, p_payload jsonb, p_last_error text, p_retry_at timestamp with time zone)
 RETURNS TABLE(job_id bigint, status text, apply_generation integer, rerun_requested boolean)
 LANGUAGE plpgsql
 SET search_path TO 'public', 'extensions'
AS $function$
declare
  v_job public.wiki_processing_jobs%rowtype;
  v_payload jsonb := coalesce(p_payload, '{}'::jsonb);
  v_now timestamptz := clock_timestamp();
  v_dead boolean;
begin
  if jsonb_typeof(v_payload) <> 'object' then
    raise exception 'WIKI_JOB_FINISH_PAYLOAD_INVALID' using errcode = '22023';
  end if;

  select job.* into v_job
  from public.wiki_processing_jobs job
  where job.id = p_job_id
    and job.status = 'running'
    and job.locked_by = p_locked_by
  for update;
  if not found then
    raise exception 'WIKI_JOB_LEASE_LOST' using errcode = 'P0001';
  end if;

  if v_job.rerun_requested then
    update public.wiki_processing_jobs job
    set status = 'pending',
        attempts = 0,
        run_after = v_now,
        locked_at = null,
        locked_by = null,
        last_error = null,
        rerun_requested = false,
        payload = (
          v_job.payload - 'summary' - 'skipped'
        ) || jsonb_build_object(
          'applyGeneration', v_job.apply_generation,
          'previousRun', v_payload
        ),
        updated_at = v_now
    where job.id = v_job.id
    returning job.* into v_job;

  elsif coalesce(p_succeeded, false) then
    update public.wiki_processing_jobs job
    set status = 'done',
        locked_at = null,
        locked_by = null,
        last_error = null,
        rerun_requested = false,
        payload = (v_job.payload || v_payload)
          || jsonb_build_object('applyGeneration', v_job.apply_generation),
        updated_at = v_now
    where job.id = v_job.id
    returning job.* into v_job;

  else
    v_dead := v_job.attempts >= v_job.max_attempts;
    update public.wiki_processing_jobs job
    set status = case when v_dead then 'dead_letter' else 'pending' end,
        run_after = case when v_dead then job.run_after else coalesce(p_retry_at, v_now) end,
        locked_at = null,
        locked_by = null,
        last_error = coalesce(nullif(btrim(p_last_error), ''), 'UNKNOWN'),
        rerun_requested = false,
        updated_at = v_now
    where job.id = v_job.id
    returning job.* into v_job;
  end if;

  job_id := v_job.id;
  status := v_job.status;
  apply_generation := v_job.apply_generation;
  rerun_requested := v_job.rerun_requested;
  return next;
end
$function$;

-- finish_wiki_project_rebuild_step
CREATE OR REPLACE FUNCTION public.finish_wiki_project_rebuild_step(p_project_id uuid, p_locked_by text, p_last_error text, p_retry_at timestamp with time zone)
 RETURNS TABLE(rebuilt_project_id uuid, rebuild_status text, rebuild_generation bigint, cursor_advanced boolean)
 LANGUAGE plpgsql
 SET search_path TO 'public', 'extensions'
AS $function$
declare
  v_rebuild public.wiki_project_rebuild_jobs%rowtype;
  v_wiki_job public.wiki_processing_jobs%rowtype;
  v_now timestamptz := clock_timestamp();
  v_attempts integer;
  v_error text := coalesce(nullif(btrim(p_last_error), ''), 'MINUTE_JOB_NOT_DONE');
begin
  select rebuild.* into v_rebuild
  from public.wiki_project_rebuild_jobs rebuild
  where rebuild.project_id = p_project_id
    and rebuild.status = 'running'
    and rebuild.locked_by = p_locked_by
  for update;
  if not found then
    raise exception 'WIKI_PROJECT_REBUILD_LEASE_LOST' using errcode = 'P0001';
  end if;

  if v_rebuild.rerun_requested
     or v_rebuild.generation is distinct from v_rebuild.step_rebuild_generation then
    update public.wiki_project_rebuild_jobs rebuild
    set status = 'pending',
        rerun_requested = false,
        cursor_observed_sort = null,
        cursor_minute_id = null,
        step_observed_sort = null,
        step_minute_id = null,
        step_minute_version_id = null,
        step_rebuild_generation = null,
        step_wiki_job_id = null,
        step_wiki_apply_generation = null,
        attempts = 0,
        run_after = v_now,
        locked_at = null,
        locked_by = null,
        last_error = null,
        updated_at = v_now
    where rebuild.project_id = v_rebuild.project_id
    returning rebuild.* into v_rebuild;
    cursor_advanced := false;

  else
    select job.* into v_wiki_job
    from public.wiki_processing_jobs job
    where job.id = v_rebuild.step_wiki_job_id;

    if found
       and v_wiki_job.status = 'done'
       and v_wiki_job.apply_generation >= v_rebuild.step_wiki_apply_generation then
      update public.wiki_project_rebuild_jobs rebuild
      set status = 'pending',
          cursor_observed_sort = v_rebuild.step_observed_sort,
          cursor_minute_id = v_rebuild.step_minute_id,
          step_observed_sort = null,
          step_minute_id = null,
          step_minute_version_id = null,
          step_rebuild_generation = null,
          step_wiki_job_id = null,
          step_wiki_apply_generation = null,
          attempts = 0,
          run_after = v_now + interval '1 millisecond',
          locked_at = null,
          locked_by = null,
          last_error = null,
          updated_at = v_now
      where rebuild.project_id = v_rebuild.project_id
      returning rebuild.* into v_rebuild;
      cursor_advanced := true;

    elsif found and v_wiki_job.status in ('pending', 'running') then
      update public.wiki_project_rebuild_jobs rebuild
      set status = 'pending',
          step_wiki_apply_generation = greatest(
            rebuild.step_wiki_apply_generation,
            v_wiki_job.apply_generation
          ),
          run_after = coalesce(p_retry_at, v_now + interval '5 seconds'),
          locked_at = null,
          locked_by = null,
          last_error = v_error,
          updated_at = v_now
      where rebuild.project_id = v_rebuild.project_id
      returning rebuild.* into v_rebuild;
      cursor_advanced := false;

    else
      v_attempts := v_rebuild.attempts + 1;
      update public.wiki_project_rebuild_jobs rebuild
      set status = case
            when v_attempts >= rebuild.max_attempts then 'dead_letter'
            else 'pending'
          end,
          attempts = v_attempts,
          run_after = case
            when v_attempts >= rebuild.max_attempts then rebuild.run_after
            else coalesce(p_retry_at, v_now + interval '1 minute')
          end,
          locked_at = null,
          locked_by = null,
          last_error = v_error,
          updated_at = v_now
      where rebuild.project_id = v_rebuild.project_id
      returning rebuild.* into v_rebuild;
      cursor_advanced := false;
    end if;
  end if;

  rebuilt_project_id := v_rebuild.project_id;
  rebuild_status := v_rebuild.status;
  rebuild_generation := v_rebuild.generation;
  return next;
end
$function$;

-- restore_wiki_document_revision
CREATE OR REPLACE FUNCTION public.restore_wiki_document_revision(p_topic_id uuid, p_revision_id uuid, p_expected_updated_at timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS TABLE(topic_id uuid, body_updated_at timestamp with time zone, version_no integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_actor uuid := auth.uid();
  v_actor_name text;
  v_topic public.wiki_topics%rowtype;
  v_revision public.wiki_topic_revisions%rowtype;
  v_version integer;
  v_now timestamptz := clock_timestamp();
begin
  if v_actor is null then
    raise exception 'WIKI_DOCUMENT_FORBIDDEN' using errcode = '42501';
  end if;

  select topic.* into v_topic
  from public.wiki_topics topic
  where topic.id = p_topic_id
  for update;
  if not found then
    raise exception 'WIKI_DOCUMENT_NOT_FOUND' using errcode = 'P0002';
  end if;
  if not public.is_project_member(v_topic.project_id) then
    raise exception 'WIKI_DOCUMENT_FORBIDDEN' using errcode = '42501';
  end if;
  if v_topic.body_updated_at is distinct from p_expected_updated_at then
    raise exception 'WIKI_DOCUMENT_EDIT_CONFLICT' using errcode = 'P0001';
  end if;

  select revision.* into v_revision
  from public.wiki_topic_revisions revision
  where revision.id = p_revision_id
    and revision.topic_id = p_topic_id
    and revision.project_id = v_topic.project_id;
  if not found then
    raise exception 'WIKI_REVISION_NOT_FOUND' using errcode = 'P0002';
  end if;
  if nullif(btrim(coalesce(v_topic.body_md, '')), '') is not null
     and nullif(btrim(v_revision.body_md), '') is null
     and not public.is_project_admin(v_topic.project_id) then
    raise exception 'WIKI_DOCUMENT_DELETE_FORBIDDEN' using errcode = '42501';
  end if;

  select coalesce(
    nullif(btrim(user_row.raw_user_meta_data ->> 'full_name'), ''),
    user_row.email
  ) into v_actor_name
  from auth.users user_row
  where user_row.id = v_actor;

  select coalesce(max(revision.version_no), 0) + 1 into v_version
  from public.wiki_topic_revisions revision
  where revision.topic_id = p_topic_id;

  if v_topic.body_updated_at is not null and v_now <= v_topic.body_updated_at then
    v_now := v_topic.body_updated_at + interval '1 microsecond';
  end if;

  begin
    -- 과거 행은 수정하지 않는다. 복원 결과도 새 revision으로 append한다.
    insert into public.wiki_topic_revisions (
      topic_id, project_id, version_no, title, body_md, body_hash,
      document_kind, edited_by, edited_by_name, created_at
    ) values (
      p_topic_id, v_topic.project_id, v_version,
      v_revision.title, v_revision.body_md, v_revision.body_hash,
      v_revision.document_kind, v_actor, v_actor_name, v_now
    );

    update public.wiki_topics topic
    set title = v_revision.title,
        normalized_title = public.wiki_normalize_document_title(v_revision.title),
        type = case v_revision.document_kind
          when 'glossary' then 'glossary'
          when 'how_to' then 'process'
          when 'runbook' then 'process'
          when 'decision' then 'policy'
          else topic.type
        end,
        body_md = v_revision.body_md,
        body_updated_at = v_now,
        body_updated_by = v_actor,
        origin = 'manual',
        document_kind = v_revision.document_kind,
        verified_at = null,
        verified_by = null,
        review_due_at = null,
        last_changed_at = v_now,
        updated_at = v_now
    where topic.id = p_topic_id;
  exception when unique_violation then
    raise exception 'WIKI_DOCUMENT_TITLE_TAKEN' using errcode = '23505';
  end;

  return query select p_topic_id, v_now, v_version;
end
$function$;

-- save_wiki_document
CREATE OR REPLACE FUNCTION public.save_wiki_document(p_topic_id uuid, p_title text, p_body_md text, p_document_kind text, p_expected_updated_at timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS TABLE(topic_id uuid, body_updated_at timestamp with time zone, version_no integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_actor uuid := auth.uid();
  v_actor_name text;
  v_topic public.wiki_topics%rowtype;
  v_title text := btrim(coalesce(p_title, ''));
  v_body text := coalesce(p_body_md, '');
  v_version integer;
  v_now timestamptz := clock_timestamp();
begin
  if v_actor is null then
    raise exception 'WIKI_DOCUMENT_FORBIDDEN' using errcode = '42501';
  end if;

  select topic.* into v_topic
  from public.wiki_topics topic
  where topic.id = p_topic_id
  for update;
  if not found then
    raise exception 'WIKI_DOCUMENT_NOT_FOUND' using errcode = 'P0002';
  end if;
  if not public.is_project_member(v_topic.project_id) then
    raise exception 'WIKI_DOCUMENT_FORBIDDEN' using errcode = '42501';
  end if;
  if v_topic.body_updated_at is distinct from p_expected_updated_at then
    raise exception 'WIKI_DOCUMENT_EDIT_CONFLICT' using errcode = 'P0001';
  end if;
  if v_title = '' or char_length(v_title) > 160 then
    raise exception 'WIKI_DOCUMENT_TITLE_INVALID' using errcode = '22023';
  end if;
  if p_document_kind is null or p_document_kind not in (
    'overview','decision','how_to','runbook','faq','glossary','reference'
  ) then
    raise exception 'WIKI_DOCUMENT_KIND_INVALID' using errcode = '22023';
  end if;
  if char_length(v_body) > 100000 then
    raise exception 'WIKI_DOCUMENT_BODY_TOO_LARGE' using errcode = '22023';
  end if;
  if nullif(btrim(coalesce(v_topic.body_md, '')), '') is not null
     and nullif(btrim(v_body), '') is null
     and not public.is_project_admin(v_topic.project_id) then
    raise exception 'WIKI_DOCUMENT_DELETE_FORBIDDEN' using errcode = '42501';
  end if;

  select coalesce(
    nullif(btrim(user_row.raw_user_meta_data ->> 'full_name'), ''),
    user_row.email
  ) into v_actor_name
  from auth.users user_row
  where user_row.id = v_actor;

  select coalesce(max(revision.version_no), 0) + 1 into v_version
  from public.wiki_topic_revisions revision
  where revision.topic_id = p_topic_id;

  -- clock_timestamp가 이전 토큰과 같아도 다음 저장 토큰은 반드시 달라야 한다.
  if v_topic.body_updated_at is not null and v_now <= v_topic.body_updated_at then
    v_now := v_topic.body_updated_at + interval '1 microsecond';
  end if;

  begin
    insert into public.wiki_topic_revisions (
      topic_id, project_id, version_no, title, body_md, body_hash,
      document_kind, edited_by, edited_by_name, created_at
    ) values (
      p_topic_id, v_topic.project_id, v_version, v_title, v_body,
      public.wiki_fnv1a64(v_body),
      p_document_kind, v_actor, v_actor_name, v_now
    );

    update public.wiki_topics topic
    set title = v_title,
        normalized_title = public.wiki_normalize_document_title(v_title),
        type = case p_document_kind
          when 'glossary' then 'glossary'
          when 'how_to' then 'process'
          when 'runbook' then 'process'
          when 'decision' then 'policy'
          else topic.type
        end,
        body_md = v_body,
        body_updated_at = v_now,
        body_updated_by = v_actor,
        origin = 'manual',
        document_kind = p_document_kind,
        verified_at = null,
        verified_by = null,
        review_due_at = null,
        last_changed_at = v_now,
        updated_at = v_now
    where topic.id = p_topic_id;
  exception when unique_violation then
    raise exception 'WIKI_DOCUMENT_TITLE_TAKEN' using errcode = '23505';
  end;

  return query select p_topic_id, v_now, v_version;
end
$function$;

-- verify_wiki_document
CREATE OR REPLACE FUNCTION public.verify_wiki_document(p_topic_id uuid, p_review_days integer DEFAULT 90, p_expected_updated_at timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS TABLE(topic_id uuid, verified_at timestamp with time zone, review_due_at timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_actor uuid := auth.uid();
  v_topic public.wiki_topics%rowtype;
  v_now timestamptz := clock_timestamp();
  v_due timestamptz;
begin
  if v_actor is null then
    raise exception 'WIKI_DOCUMENT_FORBIDDEN' using errcode = '42501';
  end if;

  select topic.* into v_topic
  from public.wiki_topics topic
  where topic.id = p_topic_id
  for update;
  if not found then
    raise exception 'WIKI_DOCUMENT_NOT_FOUND' using errcode = 'P0002';
  end if;
  if not public.is_project_member(v_topic.project_id) then
    raise exception 'WIKI_DOCUMENT_FORBIDDEN' using errcode = '42501';
  end if;
  if v_topic.body_updated_at is distinct from p_expected_updated_at then
    raise exception 'WIKI_DOCUMENT_EDIT_CONFLICT' using errcode = 'P0001';
  end if;
  if nullif(btrim(coalesce(v_topic.body_md, '')), '') is null then
    raise exception 'WIKI_DOCUMENT_EMPTY' using errcode = '22023';
  end if;
  if p_review_days is null or p_review_days < 1 or p_review_days > 365 then
    raise exception 'WIKI_DOCUMENT_REVIEW_DAYS_INVALID' using errcode = '22023';
  end if;

  v_due := v_now + make_interval(days => p_review_days);
  update public.wiki_topics topic
  set verified_at = v_now,
      verified_by = v_actor,
      review_due_at = v_due,
      updated_at = v_now
  where topic.id = p_topic_id;

  -- "오래됨" 신고는 이 검증이 대체한 유지관리 작업이다. 문서 검증과 같은 트랜잭션에서
  -- 열린 신고를 닫아 verified 배지와 피드백 큐가 서로 다른 상태가 되지 않게 한다.
  --
  -- 단, **남의 신고**를 닫는 것은 관리자만 할 수 있다. 검증은 멤버 권한인데(위 가드)
  -- 남의 이의제기까지 함께 지울 수 있으면, 멤버 한 명이 ① 문서를 자기 내용으로 덮어쓰고
  -- ② 곧바로 스스로 '검증됨' 배지와 최대 1년 유예를 찍고 ③ 다른 멤버들이 올려둔 '오래됨'
  -- 신고를 전부 닫는 자기검증 루프가 성립한다. 관리자 큐는 resolved_at is null 만 보므로
  -- (wiki_feedback_project_open_idx) 큐가 비어 아무도 알아채지 못한다. 본인 신고는 스스로
  -- 철회하는 것과 같으므로 멤버도 닫을 수 있다.
  update public.wiki_feedback feedback
  set resolution = 'verified',
      resolved_by = v_actor,
      resolved_at = v_now,
      updated_at = v_now
  where feedback.topic_id = p_topic_id
    and feedback.project_id = v_topic.project_id
    and feedback.feedback_type = 'outdated'
    and feedback.resolved_at is null
    and (feedback.user_id = v_actor or public.is_project_admin(v_topic.project_id));

  return query select p_topic_id, v_now, v_due;
end
$function$;

-- 사후검사 RPC_SQLSTATE_POSTCHECK — 카탈로그만 본다 -----------------------------------------------------------------------
do $$
declare
  v_left text;
  v_changed text;
begin
  select pg_catalog.string_agg(p.oid::regprocedure::text, ', ') into v_left
    from pg_catalog.pg_proc p
    join pg_catalog.pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.prosrc ~ '40001';
  if v_left is not null then
    raise exception 'RPC_SQLSTATE_POSTCHECK: 본문에 40001 이 남은 public 함수: %', v_left;
  end if;
  select pg_catalog.string_agg(b.sig, ', ') into v_changed
    from rpc_sqlstate_before b
    left join pg_catalog.pg_proc p on p.oid = b.oid
   where p.oid is null
      or p.proowner is distinct from b.proowner
      or p.proacl::text is distinct from b.proacl
      or p.prosecdef is distinct from b.prosecdef
      or p.proconfig is distinct from b.proconfig;
  if v_changed is not null then
    raise exception 'RPC_SQLSTATE_POSTCHECK: 소유자·ACL·DEFINER·설정이 바뀐 함수: %', v_changed;
  end if;
end $$;

commit;
