// 변화관리 첨부의 미연결 객체 정리 — 잡 `change-files-gc` 의 본체.
// 첨부는 저장 전에 change-files 버킷의 ws/<wid>/p/<pid>/change-files/<글>/<파일id>-<이름> 에 올라간다. 저장을 취소하거나 실패하면
// 어느 change_post_files 행도 가리키지 않는 객체가 남고, 수정에서 뺀 파일을 저장 뒤 지우다 실패해도 남는다. 그런 객체는 저장소
// 읽기 정책이 연결 행을 요구해 아무도 읽지 못한다 — 여기서 created_at 이 24시간을 넘은 것만 지운다(그보다 젊은 객체는 저장을
// 기다리는 중일 수 있다).
// 목록을 먼저 읽고 참조 키를 그 뒤에 읽는다 — 목록을 읽은 뒤에 연결된 객체도 참조로 보인다. 어느 한쪽이라도 끝까지 읽지 못하면
// 아무것도 지우지 않고 실패를 돌려준다(조회 실패를 "지울 것 없음"·"참조 없음"으로 위장하지 않는다).
// 참조는 id 키셋으로 읽는다(fetchAllByKeyset) — offset 쪽 나눔은 쪽 사이에 수정이 행 하나를 지우고 하나를 넣으면 행 수가 같은 채
// 이미 있던 행 하나를 건너뛰어, 살아 있는 첨부를 고아로 읽는다. 키셋도 커서 뒤쪽에 새로 들어온 행은 못 보므로, 지우기 직전에 후보마다
// object_key 로 다시 본다(회의록 청소 runSweep 과 같은 꼴). 다시 보기를 못 하면 그 후보는 지우지 않고 실패로 센다.
import { fetchAllByKeyset, type PageResult } from '@/lib/data/paging'
import { CHANGE_BUCKET } from '@/lib/domain/changePosts'

export const CHANGE_FILES_GRACE_MS = 24 * 60 * 60 * 1000
const PAGE = 1000
const REMOVE_BATCH = 100

type StorageEntry = { name: string; id: string | null; created_at?: string | null }
type StorageError = { message: string } | null
type RefRow = { id: string; object_key: string }
type RefsPage = PromiseLike<PageResult<RefRow>>
type Ordered = { order(column: 'id'): { limit(count: number): RefsPage } }
/** change_post_files 읽기 쿼리 중 이 잡이 쓰는 부분 — 키셋 쪽(gt → order → limit)과 후보 다시 보기(filter eq).
 *  supabase-js 빌더와 대조할 때 재귀 타입·제네릭 eq 는 TS2589 를 내서 단계별로 적고 eq 는 filter(…, 'eq', …) 로 쓴다 —
 *  filter 는 값을 `eq.<값>` 그대로 보내므로 키에 든 글자가 필터 문법으로 읽히지 않는다 */
export type ChangeRefsQuery = Ordered & {
  gt(column: 'id', value: string): Ordered
  filter(column: 'object_key', operator: 'eq', value: string): PromiseLike<{ count?: number | null; error: { message: string } | null }>
}
/** service_role 클라이언트에서 이 잡이 쓰는 부분만 — 버킷 목록·삭제와 change_post_files 읽기 */
export interface ChangeFilesGcClient {
  storage: {
    from(bucket: string): {
      list(path: string, options: { limit: number; offset: number; sortBy: { column: string; order: string } }):
        PromiseLike<{ data: StorageEntry[] | null; error: StorageError }>
      remove(paths: string[]): PromiseLike<{ data: unknown[] | null; error: StorageError }>
    }
  }
  from(table: 'change_post_files'): {
    select(columns: 'id, object_key' | 'id', options: { count: 'exact'; head?: boolean }): ChangeRefsQuery
  }
}

export type ChangeFilesGcResult =
  | { ok: false; stage: 'list' | 'refs'; error: string }
  | {
    ok: true; scanned: number; deleted: number; failed: number; skippedYoung: number; skippedNoTime: number; skippedReferenced: number
    /** remove 가 오류 없이 돌려주지 않은 객체 — 그 사이 다른 삭제가 먼저 지웠다. 실패로 세지 않는다(아직 남아 있다면 다음 실행이 다시 본다) */
    alreadyGone: number
  }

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

/** ws/<w>/p/<pid>/change-files/<글>/<파일> 만 내려간다 — 다른 엔티티는 나열하지 않는다.
 *  예전 '_' 경로에 미연결 객체가 남아 있을 수도 있어 p/ 아래 모든 폴더에서 change-files 를 찾는다. */
async function listChangeFiles(client: ChangeFilesGcClient, skipWorkspaces: ReadonlySet<string>): Promise<{ name: string; createdAt: string | null }[]> {
  const objects: { name: string; createdAt: string | null }[] = []
  for (const w of folders(await listAll(client, 'ws'))) {
    if (skipWorkspaces.has(w)) continue   // 보관된 워크스페이스(0056) — 동결이라 그 아래 파일은 읽지도 지우지도 않는다
    if (!folders(await listAll(client, `ws/${w}`)).includes('p')) continue
    for (const pid of folders(await listAll(client, `ws/${w}/p`))) {
      if (!folders(await listAll(client, `ws/${w}/p/${pid}`)).includes('change-files')) continue
      const root = `ws/${w}/p/${pid}/change-files`
      for (const post of folders(await listAll(client, root))) {
        for (const f of await listAll(client, `${root}/${post}`)) {
          if (f.id === null) continue
          objects.push({ name: `${root}/${post}/${f.name}`, createdAt: f.created_at ?? null })
        }
      }
    }
  }
  return objects
}

/** keys 중 아직 버킷에 있는 수 — 키가 든 글 폴더를 폴더마다 한 번 다시 나열한다. 실패는 throw */
async function stillPresent(client: ChangeFilesGcClient, keys: string[]): Promise<number> {
  const split = (k: string) => { const i = k.lastIndexOf('/'); return [k.slice(0, i), k.slice(i + 1)] as const }
  const names = new Map<string, Set<string>>()
  for (const [dir] of keys.map(split)) {
    if (!names.has(dir)) names.set(dir, new Set((await listAll(client, dir)).filter((e) => e.id !== null).map((e) => e.name)))
  }
  return keys.map(split).filter(([dir, name]) => names.get(dir)?.has(name)).length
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
    const rows = await fetchAllByKeyset<RefRow>('변화관리 첨부 참조', (r) => r.id, (after, limit) => {
      const q = client.from('change_post_files').select('id, object_key', { count: 'exact' })
      return (after ? q.gt('id', after.id) : q).order('id').limit(limit)
    })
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
  let alreadyGone = 0
  for (let i = 0; i < expired.length; i += REMOVE_BATCH) {
    // 지우기 직전 다시 보기 — 참조를 읽은 뒤 연결된 후보는 빼고, 다시 보지 못한 후보는 지우지 않는다(fail-closed)
    const batch: string[] = []
    for (const key of expired.slice(i, i + REMOVE_BATCH)) {
      const { count, error } = await client.from('change_post_files').select('id', { count: 'exact', head: true }).filter('object_key', 'eq', key)
      if (error || typeof count !== 'number') {
        failed++
        console.error('[changes] 미연결 첨부 다시 보기 실패 — 지우지 않는다:', error?.message ?? '행 수 없음')
        continue
      }
      if (count > 0) { skippedReferenced++; continue }
      batch.push(key)
    }
    if (batch.length === 0) continue
    const { data, error } = await client.storage.from(CHANGE_BUCKET).remove(batch)
    if (error) {
      failed += batch.length
      console.error('[changes] 미연결 첨부 삭제 실패:', error.message)
      continue
    }
    // remove 는 실제로 지운 객체만 돌려주고, 없는 키는 오류 없이 뺀다. 모자라면 그 글 폴더를 다시 나열해 아직 남은 객체만
    // 실패로 센다 — 사라진 것은 그 사이 다른 삭제가 먼저 지운 것이다. 다시 나열하지 못하면 모자란 수 전부를 실패로 센다.
    const removed = Math.min((data ?? []).length, batch.length)
    deleted += removed
    const short = batch.length - removed
    if (short === 0) continue
    try {
      const still = await stillPresent(client, batch)
      failed += Math.min(still, short)
      alreadyGone += short - Math.min(still, short)
      if (still > 0) console.error(`[changes] 미연결 첨부 ${still}개가 지워지지 않고 남았다`)
    } catch (e) {
      failed += short
      console.error('[changes] 미연결 첨부 삭제 뒤 확인 실패:', e instanceof Error ? e.message : e)
    }
  }
  return { ok: true, scanned: objects.length, deleted, failed, skippedYoung, skippedNoTime, skippedReferenced, alreadyGone }
}
