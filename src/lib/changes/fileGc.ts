// 변화관리 첨부의 미연결 객체 정리 — 잡 `change-files-gc` 의 본체.
// 첨부는 저장 전에 change-files 버킷의 ws/<wid>/p/_/change-files/<글>/<파일id>-<이름> 에 올라간다. 저장을 취소하거나 실패하면
// 어느 change_post_files 행도 가리키지 않는 객체가 남고, 수정에서 뺀 파일을 저장 뒤 지우다 실패해도 남는다. 그런 객체는 저장소
// 읽기 정책이 연결 행을 요구해 아무도 읽지 못한다 — 여기서 created_at 이 24시간을 넘은 것만 지운다(그보다 젊은 객체는 저장을
// 기다리는 중일 수 있다).
// 목록을 먼저 읽고 참조 키를 그 뒤에 읽는다 — 목록을 읽은 뒤에 연결된 객체도 참조로 보인다. 어느 한쪽이라도 끝까지 읽지 못하면
// 아무것도 지우지 않고 실패를 돌려준다(조회 실패를 "지울 것 없음"·"참조 없음"으로 위장하지 않는다).
import { fetchAllPages, type PageResult } from '@/lib/data/paging'
import { CHANGE_BUCKET } from '@/lib/domain/changePosts'

export const CHANGE_FILES_GRACE_MS = 24 * 60 * 60 * 1000
const PAGE = 1000
const REMOVE_BATCH = 100

type StorageEntry = { name: string; id: string | null; created_at?: string | null }
type StorageError = { message: string } | null
/** service_role 클라이언트에서 이 잡이 쓰는 부분만 — 버킷 목록·삭제와 change_post_files 의 object_key 범위 읽기 */
export interface ChangeFilesGcClient {
  storage: {
    from(bucket: string): {
      list(path: string, options: { limit: number; offset: number; sortBy: { column: string; order: string } }):
        PromiseLike<{ data: StorageEntry[] | null; error: StorageError }>
      remove(paths: string[]): PromiseLike<{ data: unknown[] | null; error: StorageError }>
    }
  }
  from(table: 'change_post_files'): {
    select(columns: 'object_key', options: { count: 'exact' }): {
      order(column: 'id'): { range(from: number, to: number): PromiseLike<PageResult<{ object_key: string }>> }
    }
  }
}

export type ChangeFilesGcResult =
  | { ok: false; stage: 'list' | 'refs'; error: string }
  | { ok: true; scanned: number; deleted: number; failed: number; skippedYoung: number; skippedNoTime: number; skippedReferenced: number }

/** 한 접두의 목록 전 페이지. 실패는 throw — 일부만 읽고 지우지 않는다. */
async function listAll(client: ChangeFilesGcClient, prefix: string): Promise<StorageEntry[]> {
  const out: StorageEntry[] = []
  for (let offset = 0; ; offset += PAGE) {
    const { data, error } = await client.storage.from(CHANGE_BUCKET).list(prefix, { limit: PAGE, offset, sortBy: { column: 'name', order: 'asc' } })
    if (error) throw new Error(error.message)
    out.push(...(data ?? []))
    if ((data ?? []).length < PAGE) return out
  }
}

const folders = (entries: StorageEntry[]) => entries.filter((e) => e.id === null).map((e) => e.name)

/** ws/<w>/p/_/change-files/<글>/<파일> 만 내려간다 — 프로젝트 폴더(p/<pid>)·다른 엔티티는 나열하지 않는다 */
async function listChangeFiles(client: ChangeFilesGcClient, skipWorkspaces: ReadonlySet<string>): Promise<{ name: string; createdAt: string | null }[]> {
  const objects: { name: string; createdAt: string | null }[] = []
  for (const w of folders(await listAll(client, 'ws'))) {
    if (skipWorkspaces.has(w)) continue   // 보관된 워크스페이스(0056) — 동결이라 그 아래 파일은 읽지도 지우지도 않는다
    if (!folders(await listAll(client, `ws/${w}`)).includes('p')) continue
    if (!folders(await listAll(client, `ws/${w}/p`)).includes('_')) continue
    if (!folders(await listAll(client, `ws/${w}/p/_`)).includes('change-files')) continue
    const root = `ws/${w}/p/_/change-files`
    for (const post of folders(await listAll(client, root))) {
      for (const f of await listAll(client, `${root}/${post}`)) {
        if (f.id === null) continue
        objects.push({ name: `${root}/${post}/${f.name}`, createdAt: f.created_at ?? null })
      }
    }
  }
  return objects
}

/** skipWorkspaces: 건너뛸 워크스페이스 id(보관된 것 — 라우트가 archivedWorkspaceIds 로 읽어 넘긴다). 그 접두 아래는 목록도 읽지 않는다. */
export async function runChangeFilesGc(
  client: ChangeFilesGcClient, now: number = Date.now(), skipWorkspaces: ReadonlySet<string> = new Set(),
): Promise<ChangeFilesGcResult> {
  let objects: { name: string; createdAt: string | null }[]
  try {
    objects = await listChangeFiles(client, skipWorkspaces)
  } catch (e) {
    return { ok: false, stage: 'list', error: e instanceof Error ? e.message : String(e) }
  }

  let referenced: Set<string>
  try {
    const rows = await fetchAllPages<{ object_key: string }>('변화관리 첨부 참조', (from, to) =>
      client.from('change_post_files').select('object_key', { count: 'exact' }).order('id').range(from, to))
    referenced = new Set(rows.map((r) => r.object_key))
  } catch (e) {
    return { ok: false, stage: 'refs', error: e instanceof Error ? e.message : String(e) }
  }

  const expired: string[] = []
  let skippedYoung = 0
  let skippedNoTime = 0
  let skippedReferenced = 0
  for (const o of objects) {
    if (referenced.has(o.name)) { skippedReferenced++; continue }
    const t = o.createdAt ? Date.parse(o.createdAt) : NaN
    // 시각을 읽을 수 없는 객체는 지우지 않는다(fail-closed). 미래 시각(시계 차이)은 젊은 것으로 본다.
    if (!Number.isFinite(t)) { skippedNoTime++; continue }
    if (now - t <= CHANGE_FILES_GRACE_MS) { skippedYoung++; continue }
    expired.push(o.name)
  }

  let deleted = 0
  let failed = 0
  for (let i = 0; i < expired.length; i += REMOVE_BATCH) {
    const batch = expired.slice(i, i + REMOVE_BATCH)
    const { data, error } = await client.storage.from(CHANGE_BUCKET).remove(batch)
    // remove 는 실제로 지운 객체를 돌려준다 — 그 수만 삭제로 센다. 남은 것은 다음 실행이 다시 시도한다.
    const removed = error ? 0 : Math.min((data ?? []).length, batch.length)
    deleted += removed
    failed += batch.length - removed
    if (error) console.error('[changes] 미연결 첨부 삭제 실패:', error.message)
  }
  return { ok: true, scanned: objects.length, deleted, failed, skippedYoung, skippedNoTime, skippedReferenced }
}
