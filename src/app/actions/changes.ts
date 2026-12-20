'use server'
// 변화관리(프로젝트별 게시판) 서버 액션. 읽기는 세션 클라이언트로 — 표 RLS(can_read_project)와 저장소 읽기 정책(연결된 행 요구)을
// 그대로 다시 지난다. 순서는 소속·숨김 확인 → 모듈 관문(requireModule) → 입력 검증 → 조회(P17).
// 쓰기(업로드 준비·등록·수정·삭제)는 프로젝트 멤버 이상 가드(requireProjectMember) → 모듈 관문 → 입력 검증 뒤 service_role(adminFor)로 — 서명 업로드 URL 발급·올린 바이트 판정·
// DEFINER RPC(create_change_post·update_change_post·delete_change_post, 안에서 actor_is_project_member 재판정, 수정·삭제는 작성자 본인 created_by = p_actor 만). 표·저장소에 세션 쓰기 길은 없다(0065·0067).
import { revalidatePath } from 'next/cache'
import { createServerClient } from '@/lib/supabase/server'
import { adminFor, type AdminClient } from '@/lib/supabase/adminFor'
import { getActor, requireProjectMember } from '@/lib/authz'
import { getHiddenProjectIds } from '@/lib/authz/visibility'
import { ERR_ANON, ERR_DENIED, ERR_LOOKUP, ERR_MISSING } from '@/lib/authz/errors'
import { isHiddenProject, type Actor } from '@/lib/domain/authz'
import { SAFE_ID_RE, UUID_RE } from '@/lib/domain/validate'
import { requireModule } from '@/lib/modules/gate'
import { serverTranslator } from '@/lib/i18n/server'
import type { ServerTranslate } from '@/lib/i18n/serverDict'
import { fill } from '@/lib/i18n/translate'
import { SIGNED_URL_TTL_SEC } from '@/lib/domain/signedUrl'
import { getChangePost, listChangePosts } from '@/lib/data/changes'
import {
  CHANGE_BUCKET, CHANGE_FILE_MAX_COUNT, CHANGE_PREVIEW_MIMES, checkNewFiles, isChangeFileKeyFor, isChangePreviewMime,
  makeChangeFileKey, parseChangeCursor, sniffImageMime, storedChangeMime, validateChangeInput, withChangeDownload,
  type ChangeInputError, type ChangeListResult, type ChangePostView,
} from '@/lib/domain/changePosts'

const PREVIEW_IDS_MAX = 200

/**
 * 읽기 관문 — 세션 없음 ERR_ANON, 권한·비공개 판정 조회 실패 ERR_LOOKUP(없음으로 위장하지 않는다),
 * 타 워크스페이스·미존재·명단 밖 비공개 ERR_MISSING(존재 은닉), 그다음 모듈 관문.
 * 보관된 워크스페이스는 buildActor 와 RLS 뿌리 함수가 닫는다(세션 경로).
 */
async function changeReadGate(projectId: unknown): Promise<{ ok: true; projectId: string; workspaceId: string; actor: Actor } | { ok: false; error: string }> {
  let actor: Actor | null
  try { actor = await getActor() } catch (e) {
    console.error('[changes] 권한 조회 실패:', e instanceof Error ? e.message : e)
    return { ok: false, error: ERR_LOOKUP }
  }
  if (!actor) return { ok: false, error: ERR_ANON }
  if (typeof projectId !== 'string' || !projectId || (actor.isSuperuser && !SAFE_ID_RE.test(projectId))) {
    return { ok: false, error: ERR_MISSING }
  }
  let hidden
  try { hidden = await getHiddenProjectIds() } catch (e) {
    console.error('[changes] 비공개 프로젝트 판정 실패:', e instanceof Error ? e.message : e)
    return { ok: false, error: ERR_LOOKUP }
  }
  if (isHiddenProject(actor, projectId, hidden)) return { ok: false, error: ERR_MISSING }
  const workspaceId = actor.projectWorkspace.get(projectId)
  if (!workspaceId) return { ok: false, error: ERR_MISSING }
  const mod = await requireModule({ projectId }, 'changes')
  if (!mod.ok) return { ok: false, error: mod.error }
  return { ok: true, projectId, workspaceId, actor }
}

/** 목록 한 쪽(검색·「더 보기」). 잘못된 커서는 첫 쪽이나 빈 목록이 아니라 오류다. */
export async function fetchChangePosts(projectId: string, q: string, cursor: string | null): Promise<ChangeListResult> {
  const g = await changeReadGate(projectId)
  if (!g.ok) return g
  let parsed = null
  if (cursor !== null && cursor !== undefined && cursor !== '') {
    parsed = parseChangeCursor(cursor)
    if (!parsed) {
      const t = await serverTranslator()
      return { ok: false, error: t('changes.err.badCursor') }
    }
  }
  return listChangePosts(g.projectId, g.workspaceId, { q: typeof q === 'string' ? q : '', cursor: parsed })
}

/** 미리보기 이미지들의 서명 URL — 바이트 검사로 저장된 이미지 mime 행만. 없는(다른 프로젝트 포함) id 는 결과에서 빠진다. */
export async function getChangePreviewUrls(projectId: string, fileIds: string[]): Promise<{ ok: true; urls: Record<string, string> } | { ok: false; error: string }> {
  const g = await changeReadGate(projectId)
  if (!g.ok) return g
  if (!Array.isArray(fileIds) || fileIds.length > PREVIEW_IDS_MAX || !fileIds.every(id => typeof id === 'string' && UUID_RE.test(id))) {
    return { ok: false, error: ERR_MISSING }
  }
  if (fileIds.length === 0) return { ok: true, urls: {} }
  const t = await serverTranslator()
  const sb = await createServerClient()
  const { data, error } = await sb.from('change_post_files').select('id, object_key')
    .eq('project_id', g.projectId).in('id', [...new Set(fileIds)]).in('mime', [...CHANGE_PREVIEW_MIMES])
  if (error) {
    console.error('[changes] 미리보기 파일 조회 실패:', error.message)
    return { ok: false, error: t('changes.err.linkFailed') }
  }
  const rows = (data ?? []) as { id: string; object_key: string }[]
  if (rows.length === 0) return { ok: true, urls: {} }
  // 첨부로 서명한다 — <img> 는 그대로 그리고, 주소를 직접 열면 저장된 Content-Type 과 무관하게 내려받는다.
  // download 옵션 대신 빈 download= 를 직접 붙인다(withChangeDownload — storage-js 의 이중 인코딩을 피하는 내려받기와 같은 길).
  const { data: signed, error: signErr } = await sb.storage.from(CHANGE_BUCKET)
    .createSignedUrls(rows.map(r => r.object_key), SIGNED_URL_TTL_SEC)
  if (signErr || !signed) {
    console.error('[changes] 미리보기 서명 실패:', signErr?.message ?? 'no data')
    return { ok: false, error: t('changes.err.linkFailed') }
  }
  const idByKey = new Map(rows.map(r => [r.object_key, r.id]))
  const urls: Record<string, string> = {}
  for (const s of signed) {
    const id = s.path ? idByKey.get(s.path) : undefined
    if (id && s.signedUrl && !s.error) urls[id] = withChangeDownload(s.signedUrl, '')
    else if (s.error) console.error('[changes] 미리보기 서명 항목 실패:', s.error)
  }
  return { ok: true, urls }
}

/** 파일 하나의 서명 URL — 내려받기는 원본 이름 첨부로, 미리보기는 이미지 mime 행만(역시 첨부로 서명해 직접 열어도 화면에 그리지 않는다). */
export async function getChangeFileUrl(projectId: string, fileId: string, mode: 'download' | 'preview'): Promise<{ ok: true; url: string } | { ok: false; error: string }> {
  const g = await changeReadGate(projectId)
  if (!g.ok) return g
  if (typeof fileId !== 'string' || !UUID_RE.test(fileId) || (mode !== 'download' && mode !== 'preview')) return { ok: false, error: ERR_MISSING }
  const t = await serverTranslator()
  const sb = await createServerClient()
  const { data, error } = await sb.from('change_post_files').select('id, object_key, original_name, mime')
    .eq('project_id', g.projectId).eq('id', fileId).maybeSingle()
  if (error) {
    console.error('[changes] 파일 조회 실패:', error.message)
    return { ok: false, error: t('changes.err.linkFailed') }
  }
  const row = data as { object_key: string; original_name: string; mime: string } | null
  if (!row) return { ok: false, error: ERR_MISSING }
  if (mode === 'preview' && !isChangePreviewMime(row.mime)) return { ok: false, error: ERR_MISSING }
  // { download: 이름 } 옵션은 storage-js 가 이름을 두 번 인코딩해(%→%25) 한글 이름이 퍼센트 문자열로 저장된다 — 옵션 없이 서명하고
  // 원본 이름을 한 번만 인코딩해 직접 붙인다(withChangeDownload). 이름이 비면 빈 download= 로 이름 없는 첨부.
  const { data: signed, error: signErr } = await sb.storage.from(CHANGE_BUCKET)
    .createSignedUrl(row.object_key, SIGNED_URL_TTL_SEC)
  if (signErr || !signed?.signedUrl) {
    console.error('[changes] 파일 서명 실패:', signErr?.message ?? 'no url')
    return { ok: false, error: t('changes.err.linkFailed') }
  }
  return { ok: true, url: withChangeDownload(signed.signedUrl, row.original_name ?? '') }
}

// ───────────────────────────── 쓰기 ─────────────────────────────

/** 등록·수정에 실어 보내는 새 첨부 — prepareChangeUpload 가 준 fileId·objectKey 와 브라우저가 아는 원본 이름·주장 mime. */
export interface NewChangeFile { fileId: string; objectKey: string; name: string; mime: string }
export type ChangeSaveResult =
  | { ok: true; status: 'created' | 'replayed' | 'updated' | 'unchanged'; post: ChangePostView | null }
  | { ok: false; error: string; code?: 'conflict' | 'fileMissing' }
export type ChangeDeleteResult = { ok: true; postId: string } | { ok: false; error: string }
type SaveFail = Extract<ChangeSaveResult, { ok: false }>

const CHANGES_PAGE = '/p/[projectId]/changes'
const HEAD_BYTES = 16
const SNIFF_URL_TTL_SEC = 60
const HEAD_TIMEOUT_MS = 10_000
const OCTET = 'application/octet-stream'
/** 주장 mime 의 모양(type/subtype, RFC 6838 문자) — 안 맞으면 버리고 octet-stream 으로 둔다(헤더 주입·잡문자열 저장 방지). */
const MIME_RE = /^[a-z0-9][a-z0-9!#$&^_.+-]{0,126}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,126}$/i
/** 원본 이름에서 지울 문자 — 제어 문자(C0·C1)·줄/문단 구분자(DB [[:cntrl:]] 검사에 걸릴 수 있다)·짝 없는 서로게이트. */
const NAME_STRIP = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g

/** 쓰기 가드 앞 모양 검사 — 빈 값·로그 오염(회의록·계정 관문과 같은 이유). 가드는 각 액션이 직접 부른다(p_actor 출처 불변식 — 가드 결과의 actor.userId). */
function isProjectArg(projectId: unknown): projectId is string {
  return typeof projectId === 'string' && SAFE_ID_RE.test(projectId)
}

/** 가드 다음 — 모듈 관문 → 프로젝트·워크스페이스 id 모양(플랫폼 관리자는 없는 id 도 통과하지 않도록 workspaceId 존재 확인 포함). */
async function changeWriteModule(projectId: string, actor: Actor): Promise<{ ok: true; projectId: string; workspaceId: string } | { ok: false; error: string }> {
  const mod = await requireModule({ projectId }, 'changes')
  if (!mod.ok) return { ok: false, error: mod.error }
  const workspaceId = actor.projectWorkspace.get(projectId)
  if (!UUID_RE.test(projectId) || !workspaceId || !UUID_RE.test(workspaceId)) return { ok: false, error: ERR_MISSING }
  return { ok: true, projectId: projectId.toLowerCase(), workspaceId: workspaceId.toLowerCase() }
}

function cleanFileName(name: string): string {
  const s = [...name.normalize('NFC').replace(NAME_STRIP, '').trim()].slice(0, 255).join('')
  return s || 'file'
}
function claimedMime(m: unknown): string {
  return typeof m === 'string' && MIME_RE.test(m) ? m.toLowerCase() : ''
}
const inputError = (t: ServerTranslate, e: ChangeInputError): SaveFail => ({ ok: false, error: t(`changes.err.${e}`) })

/** 새 첨부 목록 — 각 키가 정확히 이 워크스페이스·프로젝트·글·파일 id 의 것이어야 한다(다른 프로젝트·글의 키를 끼운 요청은 「없음」). */
function parseNewFiles(raw: unknown, workspaceId: string, projectId: string, postId: string, t: ServerTranslate):
  { ok: true; files: NewChangeFile[] } | SaveFail {
  if (!Array.isArray(raw)) return { ok: false, error: ERR_MISSING }
  if (raw.length > CHANGE_FILE_MAX_COUNT) return { ok: false, error: t('changes.err.tooMany') }
  const files: NewChangeFile[] = []
  const ids = new Set<string>()
  const keys = new Set<string>()
  for (const f of raw as unknown[]) {
    if (!f || typeof f !== 'object') return { ok: false, error: ERR_MISSING }
    const { fileId, objectKey, name, mime } = f as Record<string, unknown>
    if (typeof fileId !== 'string' || typeof objectKey !== 'string' || typeof name !== 'string') return { ok: false, error: ERR_MISSING }
    if (!isChangeFileKeyFor(objectKey, workspaceId, projectId, postId, fileId)) return { ok: false, error: ERR_MISSING }
    // 한 요청 안에서 같은 파일 id·키가 두 번이면 RPC 앞에서 거부한다(같은 객체를 두 첨부로 연결하지 않게)
    if (ids.has(fileId) || keys.has(objectKey)) return { ok: false, error: t('changes.err.fileDuplicate') }
    ids.add(fileId)
    keys.add(objectKey)
    files.push({ fileId, objectKey, name: cleanFileName(name), mime: claimedMime(mime) })
  }
  return { ok: true, files }
}

async function readHead(res: Response, n: number): Promise<Uint8Array> {
  const reader = res.body?.getReader()
  if (!reader) return new Uint8Array(await res.arrayBuffer()).subarray(0, n)
  const out = new Uint8Array(n)
  let len = 0
  try {
    while (len < n) {
      const { done, value } = await reader.read()
      if (done) break
      const take = Math.min(value.length, n - len)
      out.set(value.subarray(0, take), len)
      len += take
    }
  } finally {
    reader.cancel().catch(() => {})   // Range 를 무시하고 전체를 보내도 앞부분만 읽고 끊는다
  }
  return out.subarray(0, len)
}

/** 정보 조회 실패는 닫는다(fail-closed) — 객체 없음은 다시 올리기(fileMissing), 그 밖(네트워크 등)은 다시 시도. 앞부분 읽기 실패만 미리보기를 뺀다. */
type Inspected =
  | { ok: true; contentType: string | null; head: Uint8Array | null }
  | { ok: false; reason: 'missing' | 'unavailable' }

function isNotFound(error: unknown): boolean {
  const e = error as { status?: unknown; statusCode?: unknown; message?: unknown } | null
  return !!e && (e.status === 404 || e.statusCode === '404' || e.statusCode === 404 || /not found/i.test(String(e.message ?? '')))
}

/**
 * 올린 객체의 저장된 Content-Type(info)과 앞 16바이트(이미지 판정). Range 끝은 객체 크기 안으로 자른다 — storage-api 는 끝이 크기를 넘는 Range 에
 * 응답하지 않고 멈춘다(로컬 v1.35.3 실측: 10바이트 객체에 bytes=0-15). 정보 조회 실패는 저장하지 않는다(Content-Type 을 모르면 닫는다),
 * 앞부분 읽기 실패는 로그하고 head null — 미리보기만 빠진다.
 */
async function inspectUploaded(admin: AdminClient, key: string): Promise<Inspected> {
  const bucket = admin.storage.from(CHANGE_BUCKET)
  let contentType: string | null = null
  let size: number
  try {
    const { data, error } = await bucket.info(key)
    if (error || !data) {
      console.error('[changes] 첨부 정보 조회 실패:', error?.message ?? 'no data')
      return { ok: false, reason: error && isNotFound(error) ? 'missing' : 'unavailable' }
    }
    contentType = (data.contentType ?? '').split(';')[0].trim().toLowerCase() || null
    size = Number(data.size)
  } catch (e) {
    console.error('[changes] 첨부 정보 조회 실패:', e instanceof Error ? e.message : e)
    return { ok: false, reason: isNotFound(e) ? 'missing' : 'unavailable' }
  }
  if (!Number.isSafeInteger(size) || size < 1) return { ok: true, contentType, head: Number.isSafeInteger(size) && size === 0 ? new Uint8Array(0) : null }
  const n = Math.min(size, HEAD_BYTES)
  try {
    const { data, error } = await bucket.createSignedUrl(key, SNIFF_URL_TTL_SEC)
    if (error || !data?.signedUrl) {
      console.error('[changes] 첨부 판정용 서명 실패:', error?.message ?? 'no url')
      return { ok: true, contentType, head: null }
    }
    const res = await fetch(data.signedUrl, { headers: { Range: `bytes=0-${n - 1}` }, cache: 'no-store', signal: AbortSignal.timeout(HEAD_TIMEOUT_MS) })
    if (res.status !== 200 && res.status !== 206) {
      console.error('[changes] 첨부 앞부분 읽기 실패:', res.status)
      res.body?.cancel().catch(() => {})
      return { ok: true, contentType, head: null }
    }
    return { ok: true, contentType, head: await readHead(res, n) }
  } catch (e) {
    console.error('[changes] 첨부 앞부분 읽기 실패:', e instanceof Error ? e.message : e)
    return { ok: true, contentType, head: null }
  }
}

/**
 * RPC 에 넘길 첨부 원소 — mime 은 서버가 읽은 바이트 판정이 우선이고, 미리보기 mime 은 저장된 Content-Type 도 같은 이미지일 때만 준다
 * (업로드 루프는 바이트 판정 이미지 mime 아니면 octet-stream 으로 올린다 — uploadChangeFiles). 저장된 Content-Type 이 octet-stream·미리보기 이미지 밖
 * (text/html 등)이거나 비었거나, 바이트를 읽었는데 이미지 Content-Type 이 바이트와 다르면 — 우리 업로드 루프를 거치지 않은 객체 — 저장하지 않는다.
 * 정보 조회가 실패하면 판정할 수 없으므로 저장하지 않는다(객체 없음 → fileMissing, 그 밖 → 다시 시도).
 */
async function rpcFiles(admin: AdminClient, files: NewChangeFile[], t: ServerTranslate):
  Promise<{ ok: true; files: { id: string; object_key: string; original_name: string; mime: string }[] } | SaveFail> {
  const seen = await Promise.all(files.map(f => inspectUploaded(admin, f.objectKey)))
  const out: { id: string; object_key: string; original_name: string; mime: string }[] = []
  for (const [i, f] of files.entries()) {
    const got = seen[i]
    if (!got.ok) {
      return got.reason === 'missing'
        ? { ok: false, error: t('changes.err.fileMissing'), code: 'fileMissing' }
        : { ok: false, error: t('changes.err.saveFailed') }
    }
    const { contentType, head } = got
    const sniffed = head ? sniffImageMime(head) : null
    const typeOk = contentType === OCTET || (isChangePreviewMime(contentType) && (head === null || contentType === sniffed))
    if (!typeOk) {
      console.error('[changes] 저장된 Content-Type 이 업로드 규칙과 다르다:', f.objectKey, contentType, sniffed)
      return { ok: false, error: t('changes.err.fileMissing'), code: 'fileMissing' }
    }
    const preview = sniffed !== null && contentType === sniffed ? sniffed : null
    out.push({ id: f.fileId, object_key: f.objectKey, original_name: f.name, mime: storedChangeMime(f.mime, preview) })
  }
  return { ok: true, files: out }
}

function mapRpcError(
  error: { message?: string; code?: string },
  t: ServerTranslate,
  fallbackKey: 'changes.err.saveFailed' | 'changes.err.deleteFailed' = 'changes.err.saveFailed',
): SaveFail {
  const reason = /CHANGE_[A-Z_]+/.exec(error.message ?? '')?.[0]
  switch (reason) {
    case 'CHANGE_POST_VERSION_CONFLICT': return { ok: false, error: t('changes.err.conflict'), code: 'conflict' }
    case 'CHANGE_FILE_NOT_UPLOADED':
    case 'CHANGE_FILE_PATH_INVALID': return { ok: false, error: t('changes.err.fileMissing'), code: 'fileMissing' }
    case 'CHANGE_FILES_TOO_MANY': return { ok: false, error: t('changes.err.tooMany') }
    // RPC 는 어느 파일인지 알리지 않는다 — 이름 없는 문구로 상한만 알린다
    case 'CHANGE_FILE_TOO_LARGE': return { ok: false, error: t('changes.err.tooLargeAny') }
    case 'CHANGE_FILE_DUPLICATE': return { ok: false, error: t('changes.err.fileDuplicate') }
    case 'CHANGE_REQUEST_REUSED': return { ok: false, error: t('changes.err.requestReused') }
    case 'CHANGE_ACTOR_FORBIDDEN': return { ok: false, error: ERR_DENIED }
    case 'CHANGE_POST_NOT_FOUND':
    case 'CHANGE_FILE_NOT_FOUND': return { ok: false, error: ERR_MISSING }
    default:
      console.error('[changes] RPC 실패:', error.code ?? '', error.message ?? '')
      return { ok: false, error: t(fallbackKey) }
  }
}

type RpcOutcome = { status: string; removed_keys?: unknown }
const CREATE_STATUSES = new Set(['created', 'replayed'])
const UPDATE_STATUSES = new Set(['updated', 'unchanged', 'replayed'])

/** 저장 뒤 — 화면 갱신 표시 후 그 글을 세션으로 다시 읽는다(읽기 실패는 post: null — 저장은 이미 끝났다). */
async function savedResult(projectId: string, workspaceId: string, postId: string, status: 'created' | 'replayed' | 'updated' | 'unchanged'): Promise<ChangeSaveResult> {
  revalidatePath(CHANGES_PAGE, 'page')
  try {
    const r = await getChangePost(projectId, workspaceId, postId)
    return { ok: true, status, post: r.ok ? r.post : null }
  } catch (e) {
    console.error('[changes] 저장 뒤 글 다시 읽기 실패:', e instanceof Error ? e.message : e)
    return { ok: true, status, post: null }
  }
}

/**
 * 첨부 업로드 준비 — 글 id(새 글이면 서버가 만든다)·파일 id·객체 키를 서버가 정하고 service_role 로 서명 업로드 URL 을 발급한다.
 * 토큰은 이 요청자의 응답에만 싣는다(토큰만 있으면 누구 세션이든 그 키 하나를 올릴 수 있다 — 저장소 INSERT 정책은 심층 방어로 남는다).
 * 기존 글에 대한 업로드 준비는 작성자 본인만 허용한다(다른 관리자 포함 타인은 서명 URL 발급 전에 거부).
 * 개수 상한의 기존 파일 수는 DB 값을 넘지 않는 화면 값(수정 화면에서 뺀 파일을 빼고 센다)이다 — 최종 판정은 저장 RPC 가 남길 파일 + 새 파일로 다시 한다.
 * 실패·취소로 남은 객체는 아무도 읽지 못하고(읽기 정책이 연결 행을 요구) 정리 잡이 지운다.
 * isNew: 앞서 이 액션이 내준 새 글 id 로 다시 준비한다(새 글 등록의 실패한 파일만 다시 올리기) — 그 id 의 글이 어느 프로젝트에도 없을 때만.
 * 글이 이미 있으면(응답을 못 받은 등록이 실제로는 저장됐거나 남의 글 id) 거부한다 — 이 길로 기존 글에 첨부를 붙이지 않는다. 개수는 화면이 센 값(올려 둔 새 파일 수)만.
 */
export async function prepareChangeUpload(projectId: string, input: { postId: string | null; isNew?: boolean; existingCount: number; files: { name: string; size: number }[] }):
  Promise<{ ok: true; postId: string; uploads: { fileId: string; objectKey: string; token: string }[] } | { ok: false; error: string }> {
  if (!isProjectArg(projectId)) return { ok: false, error: ERR_MISSING }
  const g = await requireProjectMember(projectId)
  if (!g.ok) return { ok: false, error: g.error }
  const m = await changeWriteModule(projectId, g.actor)
  if (!m.ok) return m
  const pid = m.projectId
  const wid = m.workspaceId
  if (!input || typeof input !== 'object' || !Array.isArray(input.files)) return { ok: false, error: ERR_MISSING }
  const { postId: rawPost, files } = input
  const isNew = input.isNew === true
  if (input.isNew !== undefined && typeof input.isNew !== 'boolean') return { ok: false, error: ERR_MISSING }
  if (rawPost !== null && (typeof rawPost !== 'string' || !UUID_RE.test(rawPost))) return { ok: false, error: ERR_MISSING }
  if (isNew && rawPost === null) return { ok: false, error: ERR_MISSING }
  if (!files.every(f => f && typeof f === 'object' && typeof f.name === 'string' && typeof f.size === 'number')) return { ok: false, error: ERR_MISSING }
  const t = await serverTranslator()

  let existing = 0
  if (isNew) {
    // 전역으로 본다(세션 RLS 는 이 프로젝트 글만 보여 준다) — 다른 프로젝트의 글 id 도 거부한다. 읽기 전용, id 열만
    try {
      const { admin } = adminFor({ workspaceId: wid })
      const found = await admin.from('change_posts').select('id').eq('id', (rawPost as string).toLowerCase()).limit(1)
      if (found.error) {
        console.error('[changes] 업로드 준비 — 새 글 id 확인 실패:', found.error.message)
        return { ok: false, error: t('changes.err.uploadPrepare') }
      }
      if ((found.data ?? []).length > 0) return { ok: false, error: t('changes.err.requestReused') }
    } catch (e) {
      console.error('[changes] 업로드 준비 — 새 글 id 확인 실패:', e instanceof Error ? e.message : e)
      return { ok: false, error: t('changes.err.uploadPrepare') }
    }
    existing = Number.isInteger(input.existingCount) && input.existingCount >= 0 ? input.existingCount : 0
  } else if (rawPost !== null) {
    const targetPostId = rawPost.toLowerCase()
    const sb = await createServerClient()
    const post = await sb.from('change_posts').select('id, created_by').eq('project_id', pid).eq('id', targetPostId).limit(1)
    if (post.error) {
      console.error('[changes] 업로드 준비 — 글 조회 실패:', post.error.message)
      return { ok: false, error: t('changes.err.uploadPrepare') }
    }
    const postRow = ((post.data ?? []) as { id: string; created_by: string | null }[])[0]
    if (!postRow) return { ok: false, error: ERR_MISSING }
    if (postRow.created_by !== g.actor.userId) return { ok: false, error: ERR_DENIED }
    const cnt = await sb.from('change_post_files').select('id', { count: 'exact', head: true }).eq('project_id', pid).eq('post_id', targetPostId)
    if (cnt.error || typeof cnt.count !== 'number') {
      console.error('[changes] 업로드 준비 — 첨부 수 조회 실패:', cnt.error?.message ?? 'no count')
      return { ok: false, error: t('changes.err.uploadPrepare') }
    }
    const shown = Number.isInteger(input.existingCount) && input.existingCount >= 0 ? input.existingCount : cnt.count
    existing = Math.min(shown, cnt.count)
  }
  const check = checkNewFiles(existing, files)
  if (!check.ok) {
    return { ok: false, error: check.error === 'tooMany' ? t('changes.err.tooMany') : fill(t('changes.err.tooLarge'), { name: check.name }) }
  }

  const postId = rawPost === null ? crypto.randomUUID() : rawPost.toLowerCase()
  if (files.length === 0) return { ok: true, postId, uploads: [] }
  try {
    const { admin } = adminFor({ workspaceId: wid })
    const bucket = admin.storage.from(CHANGE_BUCKET)
    const uploads: { fileId: string; objectKey: string; token: string }[] = []
    for (const f of files) {
      const fileId = crypto.randomUUID()
      const objectKey = makeChangeFileKey(wid, pid, postId, fileId, f.name)
      const { data, error } = await bucket.createSignedUploadUrl(objectKey)
      if (error || !data?.token) {
        console.error('[changes] 서명 업로드 URL 발급 실패:', error?.message ?? 'no token')
        return { ok: false, error: t('changes.err.uploadPrepare') }
      }
      uploads.push({ fileId, objectKey, token: data.token })
    }
    return { ok: true, postId, uploads }
  } catch (e) {
    console.error('[changes] 서명 업로드 URL 발급 실패:', e instanceof Error ? e.message : e)
    return { ok: false, error: t('changes.err.uploadPrepare') }
  }
}

/**
 * 등록 — 제목·내용 필수, 첨부는 prepareChangeUpload 로 올린 것만. 요청 키(requestId)는 제출 한 번에 하나이고, 같은 제출의 재시도는 같은 키를 다시 보낸다
 * (RPC 가 같은 키·같은 글·같은 내용이면 replayed). postId 가 null 이면 첨부가 없어야 하고, 같은 요청 키의 글이 이미 있으면 그 id 로 다시 부른다
 * (응답을 못 받은 재시도가 새 id 로 「다른 요청」이 되지 않게) — 없으면 새 uuid.
 */
export async function createChangePost(projectId: string, input: { requestId: string; postId: string | null; title: string; body: string; newFiles: NewChangeFile[] }): Promise<ChangeSaveResult> {
  if (!isProjectArg(projectId)) return { ok: false, error: ERR_MISSING }
  const g = await requireProjectMember(projectId)
  if (!g.ok) return { ok: false, error: g.error }
  const m = await changeWriteModule(projectId, g.actor)
  if (!m.ok) return m
  const pid = m.projectId
  const wid = m.workspaceId
  if (!input || typeof input !== 'object') return { ok: false, error: ERR_MISSING }
  const t = await serverTranslator()
  const v = validateChangeInput(input)
  if (!v.ok) return inputError(t, v.error)
  const { requestId, postId: rawPost } = input
  if (typeof requestId !== 'string' || !UUID_RE.test(requestId)) return { ok: false, error: ERR_MISSING }
  if (rawPost !== null && (typeof rawPost !== 'string' || !UUID_RE.test(rawPost))) return { ok: false, error: ERR_MISSING }

  let postId: string
  let newFiles: NewChangeFile[] = []
  if (rawPost === null) {
    if (!Array.isArray(input.newFiles) || input.newFiles.length > 0) return { ok: false, error: ERR_MISSING }
    const sb = await createServerClient()
    const prior = await sb.from('change_posts').select('id').eq('project_id', pid).eq('request_id', requestId.toLowerCase()).limit(1)
    if (prior.error) {
      console.error('[changes] 등록 — 요청 키 조회 실패:', prior.error.message)
      return { ok: false, error: t('changes.err.saveFailed') }
    }
    postId = ((prior.data ?? []) as { id: string }[])[0]?.id ?? crypto.randomUUID()
  } else {
    postId = rawPost.toLowerCase()
    const parsed = parseNewFiles(input.newFiles, wid, pid, postId, t)
    if (!parsed.ok) return parsed
    newFiles = parsed.files
  }

  try {
    const { admin } = adminFor({ workspaceId: wid })
    const prepared = await rpcFiles(admin, newFiles, t)
    if (!prepared.ok) return prepared
    const { data, error } = await admin.rpc('create_change_post', {
      p_actor: g.actor.userId, p_project_id: pid, p_post_id: postId, p_request_id: requestId.toLowerCase(),
      p_title: v.title, p_body: v.body, p_files: prepared.files,
    })
    if (error) return mapRpcError(error, t)
    const out = data as RpcOutcome | null
    if (!out || !CREATE_STATUSES.has(out.status)) {
      console.error('[changes] 등록 RPC 응답 모양이 다르다:', JSON.stringify(out))
      return { ok: false, error: t('changes.err.saveFailed') }
    }
    return savedResult(pid, wid, postId, out.status as 'created' | 'replayed')
  } catch (e) {
    console.error('[changes] 등록 실패:', e instanceof Error ? e.message : e)
    return { ok: false, error: t('changes.err.saveFailed') }
  }
}

/**
 * 수정 — 제목·내용·남길 기존 첨부·새 첨부를 한 RPC 로(버전이 다르면 덮어쓰지 않는다). 프로젝트 멤버 이상이면서 작성자 본인일 때만
 * (다른 관리자 포함 타인 불가, RPC 도 FOR UPDATE 뒤 작성자 본인을 다시 검증한다). 작성자·작성일시는 그대로, 수정자·수정일시는 RPC 가 정한다.
 * 뺀 첨부의 객체는 RPC 가 성공해 removed_keys 를 돌려준 뒤에만 지운다 — RPC 가 실패하면 저장소를 건드리지 않는다(지우기 실패는 로그만, 고아는 정리 잡).
 */
export async function updateChangePost(projectId: string, postId: string, input: { expectedVersion: number; title: string; body: string; keepFileIds: string[]; newFiles: NewChangeFile[] }): Promise<ChangeSaveResult> {
  if (!isProjectArg(projectId)) return { ok: false, error: ERR_MISSING }
  const g = await requireProjectMember(projectId)
  if (!g.ok) return { ok: false, error: g.error }
  const m = await changeWriteModule(projectId, g.actor)
  if (!m.ok) return m
  const pid = m.projectId
  const wid = m.workspaceId
  if (typeof postId !== 'string' || !UUID_RE.test(postId) || !input || typeof input !== 'object') return { ok: false, error: ERR_MISSING }
  const targetPostId = postId.toLowerCase()
  const t = await serverTranslator()
  const v = validateChangeInput(input)
  if (!v.ok) return inputError(t, v.error)
  const { expectedVersion, keepFileIds } = input
  if (!Number.isInteger(expectedVersion) || expectedVersion < 1 || expectedVersion > 2_147_483_647) return { ok: false, error: ERR_MISSING }
  if (!Array.isArray(keepFileIds) || keepFileIds.length > CHANGE_FILE_MAX_COUNT
    || !keepFileIds.every(id => typeof id === 'string' && UUID_RE.test(id))) return { ok: false, error: ERR_MISSING }
  const keep = [...new Set(keepFileIds.map(id => id.toLowerCase()))]
  const parsed = parseNewFiles(input.newFiles, wid, pid, targetPostId, t)
  if (!parsed.ok) return parsed

  const sb = await createServerClient()
  const existing = await sb.from('change_posts').select('id, created_by').eq('project_id', pid).eq('id', targetPostId).limit(1)
  if (existing.error) {
    console.error('[changes] 수정 — 글 조회 실패:', existing.error.message)
    return { ok: false, error: t('changes.err.saveFailed') }
  }
  const existingRow = ((existing.data ?? []) as { id: string; created_by: string | null }[])[0]
  if (!existingRow) return { ok: false, error: ERR_MISSING }
  if (existingRow.created_by !== g.actor.userId) return { ok: false, error: ERR_DENIED }

  let removedKeys: string[] = []
  let status: 'updated' | 'unchanged' | 'replayed'
  let admin: AdminClient
  try {
    admin = adminFor({ workspaceId: wid }).admin
    const prepared = await rpcFiles(admin, parsed.files, t)
    if (!prepared.ok) return prepared
    const { data, error } = await admin.rpc('update_change_post', {
      p_actor: g.actor.userId, p_project_id: pid, p_post_id: targetPostId, p_expected_version: expectedVersion,
      p_title: v.title, p_body: v.body, p_keep_file_ids: keep, p_new_files: prepared.files,
    })
    if (error) return mapRpcError(error, t)
    const out = data as RpcOutcome | null
    if (!out || !UPDATE_STATUSES.has(out.status)) {
      console.error('[changes] 수정 RPC 응답 모양이 다르다:', JSON.stringify(out))
      return { ok: false, error: t('changes.err.saveFailed') }
    }
    status = out.status as typeof status
    // 이 글 아래 키만 지운다(service_role 의 지우기가 다른 글·프로젝트·워크스페이스로 새지 않게)
    const prefix = `ws/${wid}/p/${pid}/change-files/${targetPostId}/`
    removedKeys = Array.isArray(out.removed_keys)
      ? (out.removed_keys as unknown[]).filter((k): k is string => typeof k === 'string' && k.startsWith(prefix) && !k.includes('..'))
      : []
  } catch (e) {
    console.error('[changes] 수정 실패:', e instanceof Error ? e.message : e)
    return { ok: false, error: t('changes.err.saveFailed') }
  }

  if (removedKeys.length > 0) {
    try {
      const { error } = await admin.storage.from(CHANGE_BUCKET).remove(removedKeys)
      if (error) console.error('[changes] 뺀 첨부 객체 지우기 실패(정리 잡이 치운다):', error.message)
    } catch (e) {
      console.error('[changes] 뺀 첨부 객체 지우기 실패(정리 잡이 치운다):', e instanceof Error ? e.message : e)
    }
  }
  return savedResult(pid, wid, targetPostId, status)
}

/**
 * 삭제 — 프로젝트 멤버 이상이면서 작성자 본인일 때만(다른 관리자 포함 타인 불가, RPC 도 FOR UPDATE 뒤 작성자 본인을 다시 검증한다).
 * 첨부 객체는 RPC 가 성공해 removed_keys 를 돌려준 뒤에만 지운다 — RPC 가 실패하면 저장소를 건드리지 않는다(지우기 실패는 로그만, 고아는 정리 잡).
 */
export async function deleteChangePost(projectId: string, postId: string): Promise<ChangeDeleteResult> {
  if (!isProjectArg(projectId)) return { ok: false, error: ERR_MISSING }
  const g = await requireProjectMember(projectId)
  if (!g.ok) return { ok: false, error: g.error }
  const m = await changeWriteModule(projectId, g.actor)
  if (!m.ok) return m
  const pid = m.projectId
  const wid = m.workspaceId
  if (typeof postId !== 'string' || !UUID_RE.test(postId)) return { ok: false, error: ERR_MISSING }
  const targetPostId = postId.toLowerCase()
  const t = await serverTranslator()

  const sb = await createServerClient()
  const existing = await sb.from('change_posts').select('id, created_by').eq('project_id', pid).eq('id', targetPostId).limit(1)
  if (existing.error) {
    console.error('[changes] 삭제 — 글 조회 실패:', existing.error.message)
    return { ok: false, error: t('changes.err.deleteFailed') }
  }
  const existingRow = ((existing.data ?? []) as { id: string; created_by: string | null }[])[0]
  if (!existingRow) return { ok: false, error: ERR_MISSING }
  if (existingRow.created_by !== g.actor.userId) return { ok: false, error: ERR_DENIED }

  let removedKeys: string[] = []
  let admin: AdminClient
  try {
    admin = adminFor({ workspaceId: wid }).admin
    const { data, error } = await admin.rpc('delete_change_post', {
      p_actor: g.actor.userId, p_project_id: pid, p_post_id: targetPostId,
    })
    if (error) return { ok: false, error: mapRpcError(error, t, 'changes.err.deleteFailed').error }
    const out = data as RpcOutcome | null
    if (!out || out.status !== 'deleted') {
      console.error('[changes] 삭제 RPC 응답 모양이 다르다:', JSON.stringify(out))
      return { ok: false, error: t('changes.err.deleteFailed') }
    }
    // 이 글 아래 키만 지운다(service_role 의 지우기가 다른 글·프로젝트·워크스페이스로 새지 않게)
    const prefix = `ws/${wid}/p/${pid}/change-files/${targetPostId}/`
    removedKeys = Array.isArray(out.removed_keys)
      ? (out.removed_keys as unknown[]).filter((k): k is string => typeof k === 'string' && k.startsWith(prefix) && !k.includes('..'))
      : []
  } catch (e) {
    console.error('[changes] 삭제 실패:', e instanceof Error ? e.message : e)
    return { ok: false, error: t('changes.err.deleteFailed') }
  }

  if (removedKeys.length > 0) {
    try {
      const { error } = await admin.storage.from(CHANGE_BUCKET).remove(removedKeys)
      if (error) console.error('[changes] 삭제한 글 첨부 객체 지우기 실패(정리 잡이 치운다):', error.message)
    } catch (e) {
      console.error('[changes] 삭제한 글 첨부 객체 지우기 실패(정리 잡이 치운다):', e instanceof Error ? e.message : e)
    }
  }
  revalidatePath(CHANGES_PAGE, 'page')
  return { ok: true, postId: targetPostId }
}
