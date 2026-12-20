// 변화관리 읽기 로더 — 세션 클라이언트(RLS: can_read_project)로 읽고 project_id 로 다시 거른다. 권한·모듈 판정은 호출자(페이지·액션)가 먼저 한다.
// 목록은 created_at desc, id desc 로 한 쪽(20건)씩 — 커서는 PostgREST 가 준 created_at 원문(µs)과 id 다(JS Date 로 돌리면 ms 로 잘린다).
// 조회 실패는 빈 목록·첨부 없음으로 위장하지 않는다(에러 처리 3원칙 ①). 이름은 표시용이라 못 읽으면 로그하고 '' 로 둔다.
// 이름만은 service_role(adminFor)로 읽는다 — 세션 profiles_read 는 지금 워크스페이스를 함께 쓰는 계정만 보여 줘서, 빠진 구성원·비소속
// 플랫폼 관리자가 쓴 글의 작성자가 비어 보인다(설계 §2.2: 자리표시는 삭제된 계정만). 읽는 id 는 RLS 를 지난 이 쪽 글의 created_by·updated_by 뿐이고
// 열은 user_id·display_name 뿐이다. 보관된 워크스페이스는 글 조회(RLS)가 0건이라 이 조회까지 오지 않는다.
import { createServerClient } from '@/lib/supabase/server'
import { adminFor } from '@/lib/supabase/adminFor'
import { ilikeOrPattern } from '@/lib/domain/minutes'
import { UUID_RE } from '@/lib/domain/validate'
import { ERR_MISSING } from '@/lib/authz/errors'
import { serverTranslator } from '@/lib/i18n/server'
import {
  CHANGE_PAGE_SIZE, encodeChangeCursor, isChangePreviewMime, normalizeChangeQuery,
  type ChangeCursor, type ChangeFileView, type ChangeListResult, type ChangePostView,
} from '@/lib/domain/changePosts'

type ServerClient = Awaited<ReturnType<typeof createServerClient>>
interface PostRow {
  id: string; title: string; body: string; version: number
  created_at: string; created_by: string | null; updated_at: string | null; updated_by: string | null
}
interface FileRow { id: string; post_id: string; original_name: string; mime: string; byte_size: number; position: number }

const POST_COLUMNS = 'id, title, body, version, created_at, created_by, updated_at, updated_by'

/** 작성·수정자 표시 이름(읽기 전용). 실패는 로그하고 빈 표 — 호출부가 '' (모름)로 그린다. null(삭제된 계정)과 섞지 않는다. */
async function displayNames(workspaceId: string, userIds: string[]): Promise<Map<string, string>> {
  const names = new Map<string, string>()
  if (userIds.length === 0) return names
  try {
    const { admin } = adminFor({ workspaceId })
    const { data, error } = await admin.from('profiles').select('user_id, display_name').in('user_id', userIds)
    if (error) console.error('[changes] 작성자 이름 조회 실패(이름 없이 표시):', error.message)
    else for (const p of (data ?? []) as { user_id: string; display_name: string | null }[]) names.set(p.user_id, p.display_name ?? '')
  } catch (e) {
    console.error('[changes] 작성자 이름 조회 실패(이름 없이 표시):', e instanceof Error ? e.message : e)
  }
  return names
}

/** 글 행에 첨부(position 순)와 작성·수정자 이름을 붙인다. 글이 없으면 아무것도 읽지 않는다. 첨부 조회 실패는 실패다. */
async function hydrate(sb: ServerClient, workspaceId: string, projectId: string, rows: PostRow[]): Promise<{ ok: true; posts: ChangePostView[] } | { ok: false }> {
  if (rows.length === 0) return { ok: true, posts: [] }
  const postIds = rows.map(r => r.id)
  const userIds = [...new Set(rows.flatMap(r => [r.created_by, r.updated_by]).filter((v): v is string => !!v))]

  const [files, names] = await Promise.all([
    sb.from('change_post_files').select('id, post_id, original_name, mime, byte_size, position')
      .eq('project_id', projectId).in('post_id', postIds).order('position', { ascending: true }),
    displayNames(workspaceId, userIds),
  ])
  if (files.error) {
    console.error('[changes] 첨부 조회 실패:', files.error.message)
    return { ok: false }
  }

  const byPost = new Map<string, ChangeFileView[]>()
  for (const f of (files.data ?? []) as FileRow[]) {
    const list = byPost.get(f.post_id) ?? []
    list.push({ id: f.id, name: f.original_name, size: Number(f.byte_size), mime: f.mime, preview: isChangePreviewMime(f.mime) })
    byPost.set(f.post_id, list)
  }
  const nameOf = (id: string | null): string | null => (id === null ? null : names.get(id) ?? '')
  return {
    ok: true,
    posts: rows.map(r => ({
      id: r.id, title: r.title, body: r.body, version: r.version,
      createdAt: r.created_at, createdBy: r.created_by, createdByName: nameOf(r.created_by),
      updatedAt: r.updated_at, updatedByName: nameOf(r.updated_by),
      files: byPost.get(r.id) ?? [],
    })),
  }
}

/** 프로젝트의 변화관리 글 한 쪽 — 검색어(제목·본문, 글자 그대로 ilike)와 커서(엄격히 해석된 값만)를 받는다. */
export async function listChangePosts(projectId: string, workspaceId: string, opts: { q: string; cursor: ChangeCursor | null }): Promise<ChangeListResult> {
  const t = await serverTranslator()
  const sb = await createServerClient()
  const q = normalizeChangeQuery(opts.q)
  let query = sb.from('change_posts').select(POST_COLUMNS).eq('project_id', projectId)
  if (q) {
    const pat = ilikeOrPattern(q)
    query = query.or(`title.ilike.${pat},body.ilike.${pat}`)
  }
  const c = opts.cursor
  if (c) query = query.or(`created_at.lt.${c.createdAt},and(created_at.eq.${c.createdAt},id.lt.${c.id})`)
  const { data, error } = await query
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(CHANGE_PAGE_SIZE + 1)
  if (error) {
    console.error('[changes] 목록 조회 실패:', error.message)
    return { ok: false, error: t('changes.loadFailed') }
  }
  const rows = (data ?? []) as PostRow[]
  const page = rows.slice(0, CHANGE_PAGE_SIZE)
  const last = page[page.length - 1]
  const nextCursor = rows.length > CHANGE_PAGE_SIZE && last ? encodeChangeCursor({ createdAt: last.created_at, id: last.id }) : null
  const h = await hydrate(sb, workspaceId, projectId, page)
  if (!h.ok) return { ok: false, error: t('changes.loadFailed') }
  return { ok: true, posts: h.posts, nextCursor }
}

/** 글 한 건(같은 모양) — 없거나 다른 프로젝트 글이면 ERR_MISSING. */
export async function getChangePost(projectId: string, workspaceId: string, postId: string): Promise<{ ok: true; post: ChangePostView } | { ok: false; error: string }> {
  if (typeof postId !== 'string' || !UUID_RE.test(postId)) return { ok: false, error: ERR_MISSING }
  const t = await serverTranslator()
  const sb = await createServerClient()
  const { data, error } = await sb.from('change_posts').select(POST_COLUMNS)
    .eq('project_id', projectId).eq('id', postId).limit(1)
  if (error) {
    console.error('[changes] 글 조회 실패:', error.message)
    return { ok: false, error: t('changes.loadFailed') }
  }
  const row = ((data ?? []) as PostRow[])[0]
  if (!row) return { ok: false, error: ERR_MISSING }
  const h = await hydrate(sb, workspaceId, projectId, [row])
  if (!h.ok) return { ok: false, error: t('changes.loadFailed') }
  return { ok: true, post: h.posts[0] }
}
