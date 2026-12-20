'use server'
// 변화관리(워크스페이스 공통 게시판) 서버 액션. 읽기는 세션 클라이언트로 — 표 RLS(is_ws_member)와 저장소 읽기 정책(연결된 행 요구)을
// 그대로 다시 지난다. 순서는 소속 확인 → 모듈 관문(requireModule) → 입력 검증 → 조회(P17).
import { createServerClient } from '@/lib/supabase/server'
import { getActor } from '@/lib/authz'
import { ERR_ANON, ERR_LOOKUP, ERR_MISSING } from '@/lib/authz/errors'
import { isWorkspaceMember, type Actor } from '@/lib/domain/authz'
import { SAFE_ID_RE, UUID_RE } from '@/lib/domain/validate'
import { requireModule } from '@/lib/modules/gate'
import { serverTranslator } from '@/lib/i18n/server'
import { SIGNED_URL_TTL_SEC } from '@/lib/domain/signedUrl'
import { listChangePosts } from '@/lib/data/changes'
import {
  CHANGE_BUCKET, CHANGE_PREVIEW_MIMES, isChangePreviewMime, parseChangeCursor, type ChangeListResult,
} from '@/lib/domain/changePosts'

const PREVIEW_IDS_MAX = 200

/**
 * 읽기 관문 — 세션 없음 ERR_ANON, 권한 조회 실패 ERR_LOOKUP(없음으로 위장하지 않는다), 소속 아님 ERR_MISSING(존재 은닉), 그다음 모듈 관문.
 * 플랫폼 관리자는 어느 워크스페이스에나 소속으로 판정되므로 그 입력만은 모양(SAFE_ID_RE)을 먼저 본다(회의록 관문과 같은 이유 — 로그 오염 방지).
 * 보관된 워크스페이스는 buildActor 와 RLS 뿌리 함수가 닫는다(세션 경로).
 */
async function changeReadGate(workspaceId: unknown): Promise<{ ok: true; workspaceId: string; actor: Actor } | { ok: false; error: string }> {
  let actor: Actor | null
  try { actor = await getActor() } catch (e) {
    console.error('[changes] 권한 조회 실패:', e instanceof Error ? e.message : e)
    return { ok: false, error: ERR_LOOKUP }
  }
  if (!actor) return { ok: false, error: ERR_ANON }
  if (typeof workspaceId !== 'string' || !workspaceId || (actor.isSuperuser && !SAFE_ID_RE.test(workspaceId))
    || !isWorkspaceMember(actor, workspaceId)) return { ok: false, error: ERR_MISSING }
  const mod = await requireModule({ workspaceId }, 'changes')
  if (!mod.ok) return { ok: false, error: mod.error }
  return { ok: true, workspaceId, actor }
}

/** 목록 한 쪽(검색·「더 보기」). 잘못된 커서는 첫 쪽이나 빈 목록이 아니라 오류다. */
export async function fetchChangePosts(workspaceId: string, q: string, cursor: string | null): Promise<ChangeListResult> {
  const g = await changeReadGate(workspaceId)
  if (!g.ok) return g
  let parsed = null
  if (cursor !== null && cursor !== undefined && cursor !== '') {
    parsed = parseChangeCursor(cursor)
    if (!parsed) {
      const t = await serverTranslator()
      return { ok: false, error: t('changes.err.badCursor') }
    }
  }
  return listChangePosts(g.workspaceId, { q: typeof q === 'string' ? q : '', cursor: parsed })
}

/** 미리보기 이미지들의 서명 URL — 바이트 검사로 저장된 이미지 mime 행만. 없는(다른 워크스페이스 포함) id 는 결과에서 빠진다. */
export async function getChangePreviewUrls(workspaceId: string, fileIds: string[]): Promise<{ ok: true; urls: Record<string, string> } | { ok: false; error: string }> {
  const g = await changeReadGate(workspaceId)
  if (!g.ok) return g
  if (!Array.isArray(fileIds) || fileIds.length > PREVIEW_IDS_MAX || !fileIds.every(id => typeof id === 'string' && UUID_RE.test(id))) {
    return { ok: false, error: ERR_MISSING }
  }
  if (fileIds.length === 0) return { ok: true, urls: {} }
  const t = await serverTranslator()
  const sb = await createServerClient()
  const { data, error } = await sb.from('change_post_files').select('id, object_key')
    .eq('workspace_id', g.workspaceId).in('id', [...new Set(fileIds)]).in('mime', [...CHANGE_PREVIEW_MIMES])
  if (error) {
    console.error('[changes] 미리보기 파일 조회 실패:', error.message)
    return { ok: false, error: t('changes.err.linkFailed') }
  }
  const rows = (data ?? []) as { id: string; object_key: string }[]
  if (rows.length === 0) return { ok: true, urls: {} }
  // 첨부(download)로 서명한다 — <img> 는 그대로 그리고, 주소를 직접 열면 저장된 Content-Type 과 무관하게 내려받는다.
  const { data: signed, error: signErr } = await sb.storage.from(CHANGE_BUCKET)
    .createSignedUrls(rows.map(r => r.object_key), SIGNED_URL_TTL_SEC, { download: true })
  if (signErr || !signed) {
    console.error('[changes] 미리보기 서명 실패:', signErr?.message ?? 'no data')
    return { ok: false, error: t('changes.err.linkFailed') }
  }
  const idByKey = new Map(rows.map(r => [r.object_key, r.id]))
  const urls: Record<string, string> = {}
  for (const s of signed) {
    const id = s.path ? idByKey.get(s.path) : undefined
    if (id && s.signedUrl && !s.error) urls[id] = s.signedUrl
    else if (s.error) console.error('[changes] 미리보기 서명 항목 실패:', s.error)
  }
  return { ok: true, urls }
}

/** 파일 하나의 서명 URL — 내려받기는 원본 이름 첨부로, 미리보기는 이미지 mime 행만(역시 첨부로 서명해 직접 열어도 화면에 그리지 않는다). */
export async function getChangeFileUrl(workspaceId: string, fileId: string, mode: 'download' | 'preview'): Promise<{ ok: true; url: string } | { ok: false; error: string }> {
  const g = await changeReadGate(workspaceId)
  if (!g.ok) return g
  if (typeof fileId !== 'string' || !UUID_RE.test(fileId) || (mode !== 'download' && mode !== 'preview')) return { ok: false, error: ERR_MISSING }
  const t = await serverTranslator()
  const sb = await createServerClient()
  const { data, error } = await sb.from('change_post_files').select('id, object_key, original_name, mime')
    .eq('workspace_id', g.workspaceId).eq('id', fileId).maybeSingle()
  if (error) {
    console.error('[changes] 파일 조회 실패:', error.message)
    return { ok: false, error: t('changes.err.linkFailed') }
  }
  const row = data as { object_key: string; original_name: string; mime: string } | null
  if (!row) return { ok: false, error: ERR_MISSING }
  if (mode === 'preview' && !isChangePreviewMime(row.mime)) return { ok: false, error: ERR_MISSING }
  const { data: signed, error: signErr } = await sb.storage.from(CHANGE_BUCKET)
    .createSignedUrl(row.object_key, SIGNED_URL_TTL_SEC, { download: row.original_name || true })
  if (signErr || !signed?.signedUrl) {
    console.error('[changes] 파일 서명 실패:', signErr?.message ?? 'no url')
    return { ok: false, error: t('changes.err.linkFailed') }
  }
  return { ok: true, url: signed.signedUrl }
}
