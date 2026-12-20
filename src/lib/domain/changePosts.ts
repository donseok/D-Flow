// 변화관리(프로젝트별 공지 게시판) 순수 규칙 — 상수·입력 검증·커서·첨부 키·이미지 판정을 한 곳에 둔다.
// 서버 액션·화면·RPC 오류 매핑이 같은 값을 쓴다. DB(0065·0067)의 제약·저장소 정책과 짝이다.
import { withDownloadName } from './signedDownload'
import { makeStoragePath, parseStoragePath } from '@/lib/domain/storagePath'
import { sanitizeFileName, truncateFileName } from '@/lib/domain/minutes'

export const CHANGE_TITLE_MAX = 120
export const CHANGE_BODY_MAX = 3000
export const CHANGE_FILE_MAX_BYTES = 52_428_800
export const CHANGE_FILE_MAX_COUNT = 10
export const CHANGE_PAGE_SIZE = 20
export const CHANGE_SEARCH_MAX = 100
export const CHANGE_BUCKET = 'change-files'

export const CHANGE_PREVIEW_MIMES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'] as const
export type ChangePreviewMime = (typeof CHANGE_PREVIEW_MIMES)[number]

export type ChangeInputError = 'titleRequired' | 'titleTooLong' | 'titleNewline' | 'titleInvalid' | 'bodyRequired' | 'bodyTooLong' | 'bodyInvalid'

/** 짝 없는 서로게이트 — JSON·DB(UTF-8)로 못 간다. */
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/
/** DB char_length 는 코드 포인트 수 — JS length(UTF-16 단위)가 아니라 이것으로 센다. */
function cpLen(s: string): number {
  let n = 0
  for (const _ of s) n++ // eslint-disable-line @typescript-eslint/no-unused-vars
  return n
}
function hasInvalidChar(s: string): boolean {
  return s.includes('\u0000') || LONE_SURROGATE.test(s)
}

/** 저장·검색 전 정규화 — NFC(맥 NFD 한글 대응) 뒤 JS trim(). */
export function normalizeChangeText(s: string): string {
  return s.normalize('NFC').trim()
}

export function validateChangeInput(i: { title: unknown; body: unknown }):
  { ok: true; title: string; body: string } | { ok: false; error: ChangeInputError } {
  const title = typeof i.title === 'string' ? normalizeChangeText(i.title) : ''
  if (!title) return { ok: false, error: 'titleRequired' }
  if (hasInvalidChar(title)) return { ok: false, error: 'titleInvalid' }
  if (/[\r\n]/.test(title)) return { ok: false, error: 'titleNewline' }
  if (cpLen(title) > CHANGE_TITLE_MAX) return { ok: false, error: 'titleTooLong' }
  const body = typeof i.body === 'string' ? normalizeChangeText(i.body) : ''
  if (!body) return { ok: false, error: 'bodyRequired' }
  if (hasInvalidChar(body)) return { ok: false, error: 'bodyInvalid' }
  if (cpLen(body) > CHANGE_BODY_MAX) return { ok: false, error: 'bodyTooLong' }
  return { ok: true, title, body }
}

export function normalizeChangeQuery(q: unknown): string {
  if (typeof q !== 'string') return ''
  // NUL·짝 없는 서로게이트는 지우고(검색은 거부하지 않는다), 코드 포인트 경계에서 자른다.
  const clean = q.replace(/\u0000/g, '').replace(new RegExp(LONE_SURROGATE.source, 'g'), '')
  return [...normalizeChangeText(clean)].slice(0, CHANGE_SEARCH_MAX).join('')
}

/** 목록 커서 — createdAt 은 PostgREST 가 준 원문 문자열(µs 보존)을 그대로, id 는 타이브레이크. */
export interface ChangeCursor { createdAt: string; id: string }

const CURSOR_AT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}:\d{2})$/
const LOWER_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const CURSOR_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function encodeChangeCursor(c: ChangeCursor): string {
  return `${c.createdAt}|${c.id}`
}

/** 엄격한 정규식을 통과한 값만 돌려준다 — 통과분만 PostgREST `.or()` 에 넣는다(필터 주입 차단). */
export function parseChangeCursor(raw: unknown): ChangeCursor | null {
  if (typeof raw !== 'string') return null
  const parts = raw.split('|')
  if (parts.length !== 2) return null
  const [createdAt, id] = parts
  if (!CURSOR_AT.test(createdAt) || !CURSOR_ID.test(id)) return null
  return { createdAt, id }
}

/** 첨부 객체 키 — ws/<wid>/p/<pid>/change-files/<postId>/<fileId>-<정리한 이름>. DB 는 'ws/<wid>/p/<pid>/change-files/<postId>/<fileId>-' 접두를
 *  요구한다(RPC·저장소 정책, 0067). uuid 는 소문자로 낸다(DB 의 uuid::text 와 같게). */
export function makeChangeFileKey(workspaceId: string, projectId: string, postId: string, fileId: string, name: string): string {
  const fid = fileId.toLowerCase()
  return makeStoragePath({
    workspaceId: workspaceId.toLowerCase(), projectId: projectId.toLowerCase(), entity: 'change-files', entityId: postId.toLowerCase(),
    fileName: `${fid}-${truncateFileName(sanitizeFileName(name), 120, 16)}`,
  })
}

/** 키가 그 워크스페이스·프로젝트·글·파일의 것인지(접두 `<fileId>-` 까지). 다른 프로젝트·id 를 끼운 키를 거른다. 인자·키 모두 소문자 정본 uuid 여야 한다(DB 의 uuid::text 접두와 같은 비교). */
export function isChangeFileKeyFor(key: string, workspaceId: string, projectId: string, postId: string, fileId: string): boolean {
  if (![workspaceId, projectId, postId, fileId].every(id => LOWER_UUID.test(id))) return false
  const p = parseStoragePath(key)
  if (!p || p.projectId === null || p.entity !== 'change-files') return false
  const seg = key.split('/') // 파서는 대소문자를 접으므로 원문 세그먼트가 소문자 정본인지 따로 본다
  return seg[1] === workspaceId && seg[3] === projectId && seg[5] === postId && seg[6].startsWith(`${fileId}-`)
}

export function checkNewFiles(existingCount: number, files: readonly { name: string; size: number }[]):
  { ok: true } | { ok: false; error: 'tooMany' } | { ok: false; error: 'tooLarge'; name: string } {
  if (!(existingCount + files.length <= CHANGE_FILE_MAX_COUNT)) return { ok: false, error: 'tooMany' }
  for (const f of files) {
    if (!(Number.isFinite(f.size) && f.size >= 0 && f.size <= CHANGE_FILE_MAX_BYTES)) return { ok: false, error: 'tooLarge', name: f.name }
  }
  return { ok: true }
}

function startsWith(head: Uint8Array, sig: readonly number[]): boolean {
  return head.length >= sig.length && sig.every((b, i) => head[i] === b)
}

/** 앞 바이트 서명으로 이미지 종류를 판정한다 — 주장된 mime 은 믿지 않는다. */
export function sniffImageMime(head: Uint8Array): ChangePreviewMime | null {
  if (startsWith(head, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png'
  if (startsWith(head, [0xff, 0xd8, 0xff])) return 'image/jpeg'
  if (startsWith(head, [0x47, 0x49, 0x46, 0x38]) && (head[4] === 0x37 || head[4] === 0x39) && head[5] === 0x61) return 'image/gif'
  if (head.length >= 12 && startsWith(head, [0x52, 0x49, 0x46, 0x46]) && startsWith(head.subarray(8), [0x57, 0x45, 0x42, 0x50])) return 'image/webp'
  return null
}

export function isChangePreviewMime(m: string | null | undefined): m is ChangePreviewMime {
  return typeof m === 'string' && (CHANGE_PREVIEW_MIMES as readonly string[]).includes(m)
}

/** 서명 URL 에 강제 내려받기를 붙인다 — 공용 withDownloadName(src/lib/domain/signedDownload.ts)과 같다. */
export function withChangeDownload(signedUrl: string, name: string): string {
  return withDownloadName(signedUrl, name)
}

/** 저장할 mime — 서버가 읽은 바이트 판정이 우선. 이미지라고 주장했지만 서명이 안 맞으면 내려받기 전용(octet-stream). */
export function storedChangeMime(claimed: string, sniffed: ChangePreviewMime | null): string {
  if (sniffed) return sniffed
  if (!claimed || claimed.length > 255 || isChangePreviewMime(claimed)) return 'application/octet-stream'
  return claimed
}

export interface ChangeFileView { id: string; name: string; size: number; mime: string; preview: boolean }

export interface ChangePostView {
  id: string; title: string; body: string; version: number
  createdAt: string; createdBy: string | null; createdByName: string | null          // null = 계정 삭제, '' = 이름을 모름(화면은 '—')
  updatedAt: string | null; updatedByName: string | null
  files: ChangeFileView[]
}

/**
 * 변화관리 글 수정·삭제 자격 — 프로젝트 멤버 이상(canWrite)이면서 작성자 본인일 때만.
 * 프로젝트·워크스페이스·플랫폼 관리자라도 남의 글은 고치거나 지우지 못한다(계정이 삭제돼 createdBy 가 null 인 글도 불가).
 */
export function canManageChangePost(
  post: { createdBy: string | null },
  actor: { userId: string; canWrite: boolean } | null,
): boolean {
  return Boolean(actor && actor.canWrite && actor.userId && post.createdBy !== null && post.createdBy === actor.userId)
}

export type ChangeListResult = { ok: true; posts: ChangePostView[]; nextCursor: string | null } | { ok: false; error: string }
