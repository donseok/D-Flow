-- 0065 롤백 — 변화관리 글·첨부 표(change_posts·change_post_files), 저장 RPC 둘과 내부 함수 둘, change-files 저장소 정책 둘·버킷을 지우고
-- storage_ws 를 0007 원문(엔터티 넷)으로 되돌린다.
-- 앱을 먼저 되돌린다 — 앱이 이 표·RPC·버킷을 쓰는 동안 지우면 변화관리 화면이 조회 실패로 멈춘다(모듈 changes 를 먼저 끈다).
-- 멈춤 CHANGE_POSTS_ROLLBACK_NOT_EMPTY(23514): 글이 한 행이라도 있거나 change-files 버킷에 객체가 하나라도 있으면 아무것도 바꾸지 않는다 —
--   글·첨부는 이 표와 버킷에만 있어서, 지우면 다시 적용해도 돌아오지 않는다. 조치: 덤프·객체 백업을 떠 두고, 버려도 되는지 확인한 뒤
--   표와 버킷을 비우고 다시 돈다(객체 삭제는 storage API 또는 storage.allow_delete_query).
-- 순서: 검사 → 저장소 정책 → RPC → 내부 함수 → 표(첨부 먼저 — 정책·인덱스·제약은 표와 함께 사라진다) → storage_ws 원문 → 버킷.
begin;

do $$
declare
  v_posts bigint;
  v_objects bigint;
begin
  select count(*) into v_posts from public.change_posts;
  select count(*) into v_objects from storage.objects o where o.bucket_id = 'change-files';
  if v_posts > 0 or v_objects > 0 then
    raise exception using errcode = '23514', message = 'CHANGE_POSTS_ROLLBACK_NOT_EMPTY',
      detail = pg_catalog.format('변화관리 글 %s행·change-files 객체 %s개가 남아 있다 — 지우면 되돌릴 수 없다', v_posts, v_objects);
  end if;
end $$;

drop policy "change-files read" on storage.objects;
drop policy "change-files insert" on storage.objects;

drop function public.update_change_post(uuid, uuid, uuid, integer, text, text, uuid[], jsonb);
drop function public.create_change_post(uuid, uuid, uuid, uuid, text, text, jsonb);
drop function public.change_post_files_check(uuid, uuid, jsonb, integer);
drop function public.change_post_files_shape_ok(jsonb);

drop table public.change_post_files;
drop table public.change_posts;

-- 0007 원문 — 엔터티 넷(실행권은 create or replace 가 유지한다)
create or replace function public.storage_ws(p_name text) returns uuid
language sql immutable set search_path = '' as $$
  select case when array_length(string_to_array(p_name, '/'), 1) = 7
               and split_part(p_name, '/', 1) = 'ws' and split_part(p_name, '/', 3) = 'p'
               and (split_part(p_name, '/', 4) = '_' or public.uuid_or_null(split_part(p_name, '/', 4)) is not null)
               and split_part(p_name, '/', 5) in ('minutes', 'minute-files', 'deliverables', 'issue-attachments')
               and public.uuid_or_null(split_part(p_name, '/', 6)) is not null
               and char_length(split_part(p_name, '/', 7)) between 1 and 200
              then public.uuid_or_null(split_part(p_name, '/', 2)) end
$$;

-- 빈 버킷만 남았다(위 검사) — storage 의 직접 삭제 보호를 이 트랜잭션에서만 푼다(0031 롤백과 같은 꼴)
set local storage.allow_delete_query = 'true';
delete from storage.buckets where id = 'change-files';
reset storage.allow_delete_query;

commit;
