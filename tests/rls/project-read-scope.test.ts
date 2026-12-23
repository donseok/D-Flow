// 프로젝트 읽기 범위(*_project_read_scope) — "명단에 오른 프로젝트만 본다".
// 예전 규칙은 "워크스페이스 소속이면 그 워크스페이스의 모든 프로젝트를 읽는다"였고 비공개(is_private)는 화면 숨김일 뿐 RLS 가 보지 않았다
// (2026-12-23 운영 보고: 한 프로젝트의 멤버가 같은 워크스페이스의 다른 프로젝트를 전부 봤다).
// 새 규칙 — 프로젝트를 읽는 사람: ① 플랫폼 관리자 ② 그 워크스페이스 관리자 ③ 그 프로젝트 명단에 활성 행이 있는 계정(권한 칸이 비어도)
// ④ 프로젝트가 "워크스페이스 공개"(is_private=false)일 때의 워크스페이스 멤버. 기본값은 비공개다.
//
// 전수 검사: 픽스처 프로젝트 A(c1)는 스코프 표마다 행이 하나 이상 있다(fixture-ws.sql). 그 프로젝트를 비공개로 돌린 뒤
//   · 명단 밖 워크스페이스 멤버(cy)가 그 프로젝트에서 나온 행을 **어느 표에서도** 읽지 못하고
//   · 명단에 있는 사람·관리자는 공개일 때와 **같은 행**을 읽는지
// 를 표 목록(카탈로그) 전체에 대해 본다. 판별식은 isolation-map 의 워크스페이스 판별식에서 유도한다 — 새 표가 생기면 여기서도 분류를 강제한다.
// 행 키는 postgres 롤에서 먼저 뽑는다: 사용자 세션에서 서브쿼리로 고르면 부모 표의 RLS 가 먼저 걸러 자식 표의 누설을 가린다.
import { DatabaseError, type Pool, type PoolClient } from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { F, asService, loadFixture, openPool, pgError } from './harness'
import { A_ROW_FILTER } from './isolation-map'
import { makeStoragePath } from '@/lib/domain/storagePath'

let pool: Pool
beforeAll(async () => { pool = openPool(); await loadFixture(pool) })
afterAll(async () => { await pool?.end() })

const U = F.users
const P: string = F.projects.a
const PID = `'${P}'::uuid`
/** isolation-map 이 "A 워크스페이스의 프로젝트들"을 가리키는 원문 — 이것을 프로젝트 하나로 바꿔 프로젝트 판별식을 만든다 */
const AP = `(select id from public.projects where workspace_id = '${F.ws}'::uuid)`
const P_MINUTES = `(select id from public.minutes where project_id = ${PID})`

/** 워크스페이스 축 판별식을 쓰지만 프로젝트 자료를 싣는 표 — 프로젝트 판별식을 직접 적는다 */
const OVERRIDE: Record<string, string> = {
  projects: `t.id = ${PID}`,
  teams: `t.project_id = ${PID}`,
  ai_documents: `t.project_id = ${PID}`,
  ai_index_jobs: `t.project_id = ${PID}`,
  minutes: `t.project_id = ${PID}`,
  minute_folders: `t.project_id = ${PID}`,
  minute_embeddings: `t.minute_id in ${P_MINUTES}`, minute_favorites: `t.minute_id in ${P_MINUTES}`, minute_files: `t.minute_id in ${P_MINUTES}`,
  minute_highlights: `t.minute_id in ${P_MINUTES}`, minute_insights: `t.minute_id in ${P_MINUTES}`, minute_versions: `t.minute_id in ${P_MINUTES}`,
  notification_events: `t.project_id = ${PID}`,
  agent_watchers: `t.project_id = ${PID}`,
  usage_events: `t.project_id = ${PID}`,
}
/** 프로젝트에서 나온 자료가 아닌 표 → 사유. 이 표들은 프로젝트를 못 봐도 읽을 수 있다(워크스페이스 공용·본인 자료·플랫폼 설정) */
const NOT_PROJECT_DATA: Record<string, string> = {
  authz_commands: '워크스페이스 권한 명령 원장', authz_events: '워크스페이스 권한 이력(관리자 전용)',
  ai_chat_feedback: '본인 피드백', command_receipts: '본인 명령 영수증', integration_credentials: '워크스페이스 자격증명(세션 읽기 없음)',
  llm_config: '플랫폼 설정', llm_profiles: '플랫폼 설정', platform_admins: '플랫폼 관리자 명단',
  people: '워크스페이스 인물 명부(공용)', profiles: '계정 프로필', account_preferences: '본인 설정', user_preferences: '본인 설정',
  workspace_mail_settings: '워크스페이스 설정', workspace_members: '워크스페이스 소속', workspace_settings: '워크스페이스 설정',
  workspace_settings_history: '워크스페이스 설정 이력', workspaces: '워크스페이스',
}

type Tbl = { name: string; pk: string[] }
const TABLES_SQL = `
  select c.relname::text as name,
         array(select a.attname::text from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey)
                where i.indrelid = c.oid and i.indisprimary order by array_position(i.indkey::int2[], a.attnum)) as pk
    from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') order by 1`
const q = (id: string) => `"${id}"`
const keyOf = (t: Tbl) => `row(${t.pk.map((c) => `t.${q(c)}`).join(', ')})::text`

/** 그 표에서 "프로젝트 P 에서 나온 행"을 고르는 판별식. 프로젝트 자료가 아니면 null. 분류가 없으면 던진다(새 표는 분류를 정해야 한다) */
function projectFilter(table: string): string | null {
  if (table in OVERRIDE) return OVERRIDE[table]
  if (table in NOT_PROJECT_DATA) return null
  const ws = A_ROW_FILTER[table]
  if (ws === undefined) throw new Error(`${table}: isolation-map 에 판별식이 없다`)
  if (!ws.includes(AP)) throw new Error(`${table}: 프로젝트 판별식을 유도할 수 없다 — OVERRIDE 나 NOT_PROJECT_DATA 에 분류를 적는다`)
  return ws.split(AP).join(`(select ${PID})`)
}

async function toSession(c: PoolClient, userId: string) {
  await c.query('set local role authenticated')
  await c.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: userId, role: 'authenticated' })])
  const { rows } = await c.query<{ uid: string | null; role: string }>('select auth.uid()::text as uid, current_user::text as role')
  if (rows[0]?.uid !== userId || rows[0]?.role !== 'authenticated') throw new Error('세션 흉내 실패')
}
async function toServer(c: PoolClient) {
  await c.query('reset role')
  await c.query(`select set_config('request.jwt.claims', '', true)`)
}
const setPrivate = (c: PoolClient, on: boolean) => c.query('update public.projects set is_private = $2 where id = $1', [P, on])

/** postgres 롤에서 뽑은 "프로젝트 P 의 행 키" — 표 이름 → 키 목록. 프로젝트 자료가 아닌 표는 빠진다 */
async function projectRowKeys(c: PoolClient, tables: Tbl[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>()
  for (const t of tables) {
    const f = projectFilter(t.name)
    if (f === null) continue
    const { rows } = await c.query<{ k: string }>(`select ${keyOf(t)} as k from public.${q(t.name)} t where ${f}`)
    out.set(t.name, rows.map((r) => r.k))
  }
  return out
}
/** 그 계정의 세션이 읽는 "프로젝트 P 의 행 키" — 표 이름 → 키 목록(정렬). 표 권한이 없으면(42501) 빈 목록이다 */
async function seenBy(c: PoolClient, userId: string, tables: Tbl[], rowKeys: Map<string, string[]>): Promise<Record<string, string[]>> {
  const out: Record<string, string[]> = {}
  await toSession(c, userId)
  try {
    for (const t of tables) {
      const keys = rowKeys.get(t.name)
      if (!keys) continue
      await c.query('savepoint seen')
      try {
        const { rows } = await c.query<{ k: string }>(`select ${keyOf(t)} as k from public.${q(t.name)} t`)
        await c.query('release savepoint seen')
        const mine = new Set(rows.map((r) => r.k))
        out[t.name] = keys.filter((k) => mine.has(k)).sort()
      } catch (e) {
        await c.query('rollback to savepoint seen')
        if (!(e instanceof DatabaseError) || e.code !== '42501') throw e
        out[t.name] = []
      }
    }
  } finally {
    await toServer(c)
  }
  return out
}
const leaked = (seen: Record<string, string[]>) => Object.entries(seen).filter(([, keys]) => keys.length > 0).map(([name]) => name).sort()
const canRead = async (c: PoolClient, userId: string): Promise<{ fn: boolean; listed: boolean }> => {
  await toSession(c, userId)
  try {
    const { rows } = await c.query<{ fn: boolean; listed: boolean }>(
      `select public.can_read_project($1) as fn, $1 in (select public.accessible_project_ids()) as listed`, [P])
    return rows[0]
  } finally { await toServer(c) }
}
const loadTables = async (c: PoolClient) => (await c.query<Tbl>(TABLES_SQL)).rows

describe('분류 — 모든 표가 프로젝트 자료인지 아닌지 정해져 있다', () => {
  it('public 의 표마다 프로젝트 판별식이 있거나 "프로젝트 자료 아님" 사유가 있고, 픽스처는 프로젝트 자료 표마다 행을 둔다', async () => {
    await asService(pool, async (c) => {
      const tables = await loadTables(c)
      const keys = await projectRowKeys(c, tables)   // 분류가 없으면 여기서 던진다
      const stale = [...Object.keys(OVERRIDE), ...Object.keys(NOT_PROJECT_DATA)].filter((n) => !tables.some((t) => t.name === n))
      expect(stale).toEqual([])
      // 세션이 읽을 길이 있는 표가 비어 있으면 "0행이라 통과"가 된다 — 픽스처가 채워야 한다
      const { rows: readable } = await c.query<{ name: string }>(
        `select distinct tablename::text as name from pg_policies where schemaname = 'public' and cmd in ('SELECT', 'ALL')`)
      const empty = readable.map((r) => r.name).filter((n) => keys.has(n) && keys.get(n)!.length === 0).sort()
      // 지금은 프로젝트 자료 표마다 픽스처에 프로젝트 A 의 행이 있다 — 새 표가 행 없이 들어오면 여기서 실패한다(픽스처에 행을 더한다)
      expect(empty).toEqual([])
    })
  })
})

describe('비공개 프로젝트 — 명단 밖은 어느 표에서도 읽지 못한다', () => {
  it('명단 밖 워크스페이스 멤버(cy)에게 비공개 프로젝트의 행이 한 표에서도 보이지 않는다', async () => {
    await asService(pool, async (c) => {
      const tables = await loadTables(c)
      await setPrivate(c, true)
      const keys = await projectRowKeys(c, tables)
      expect(leaked(await seenBy(c, U.aLoose, tables, keys))).toEqual([])
      expect(await canRead(c, U.aLoose)).toEqual({ fn: false, listed: false })
    })
  })

  it('다른 워크스페이스의 멤버·관리자에게도 보이지 않는다(공개든 비공개든)', async () => {
    await asService(pool, async (c) => {
      const tables = await loadTables(c)
      for (const priv of [false, true]) {
        await setPrivate(c, priv)
        const keys = await projectRowKeys(c, tables)
        for (const u of [U.bMember, U.bAdmin]) {
          expect(leaked(await seenBy(c, u, tables, keys))).toEqual([])
          expect(await canRead(c, u)).toEqual({ fn: false, listed: false })
        }
      }
    })
  })

  it('명단에 있는 사람·워크스페이스 관리자·플랫폼 관리자는 공개일 때와 같은 행을 읽는다', async () => {
    await asService(pool, async (c) => {
      const tables = await loadTables(c)
      const keys = await projectRowKeys(c, tables)
      for (const u of [U.dual /* dana — 명단 member */, U.member /* alice — 명단 admin */, U.wsAdmin, U.platform]) {
        await setPrivate(c, false)
        const open = await seenBy(c, u, tables, keys)
        expect(open.wbs_items.length).toBeGreaterThan(0)   // 대조군이 비어 있으면 아래 비교가 공허하다
        await setPrivate(c, true)
        expect(await seenBy(c, u, tables, keys)).toEqual(open)
        expect(await canRead(c, u)).toEqual({ fn: true, listed: true })
      }
    })
  })

  it('권한 칸이 빈 명단 행(조회 전용)도 그 프로젝트를 읽는다 — 공개 프로젝트의 조회 전용과 같은 행', async () => {
    await asService(pool, async (c) => {
      const tables = await loadTables(c)
      await c.query('insert into public.project_members (project_id, person_id, access_role) values ($1, $2, null)', [P, F.people.aLoose])
      const keys = await projectRowKeys(c, tables)
      await setPrivate(c, false)
      const open = await seenBy(c, U.aLoose, tables, keys)
      expect(open.wbs_items.length).toBeGreaterThan(0)
      await setPrivate(c, true)
      expect(await seenBy(c, U.aLoose, tables, keys)).toEqual(open)
      expect(await canRead(c, U.aLoose)).toEqual({ fn: true, listed: true })
    })
  })

  it('명단 행이 비활성이거나, 인물이 비활성이거나, 워크스페이스 소속을 잃으면 읽지 못한다', async () => {
    const cases: Array<{ name: string; sql: string; params: unknown[] }> = [
      { name: '명단 행 비활성', sql: 'update public.project_members set active = false where project_id = $1 and person_id = $2', params: [P, F.people.aLoose] },
      { name: '인물 비활성', sql: 'update public.people set active = false where id = $1', params: [F.people.aLoose] },
      { name: '워크스페이스 소속 없음', sql: 'delete from public.workspace_members where workspace_id = $1 and user_id = $2', params: [F.ws, U.aLoose] },
    ]
    for (const k of cases) {
      await asService(pool, async (c) => {
        const tables = await loadTables(c)
        await c.query('insert into public.project_members (project_id, person_id, access_role) values ($1, $2, $3)', [P, F.people.aLoose, 'member'])
        await setPrivate(c, true)
        expect(await canRead(c, U.aLoose), `${k.name} 전`).toEqual({ fn: true, listed: true })
        await c.query(k.sql, k.params)
        const keys = await projectRowKeys(c, tables)
        expect(leaked(await seenBy(c, U.aLoose, tables, keys)), k.name).toEqual([])
        expect(await canRead(c, U.aLoose), k.name).toEqual({ fn: false, listed: false })
      })
    }
  })
})

describe('공개 프로젝트 — 워크스페이스 멤버는 조회 전용으로 읽는다(관리자가 고른 경우)', () => {
  it('명단 밖 워크스페이스 멤버(cy)도 공개 프로젝트의 작업·명단·팀을 읽는다', async () => {
    await asService(pool, async (c) => {
      const tables = await loadTables(c)
      await setPrivate(c, false)
      const keys = await projectRowKeys(c, tables)
      const seen = await seenBy(c, U.aLoose, tables, keys)
      for (const t of ['projects', 'wbs_items', 'project_members', 'teams', 'minutes', 'issues', 'meetings']) expect(seen[t].length, t).toBeGreaterThan(0)
      expect(await canRead(c, U.aLoose)).toEqual({ fn: true, listed: true })
    })
  })
})

describe('워크스페이스 공용 자료 — 프로젝트를 못 봐도 그대로 읽는다', () => {
  it('공용 팀·프로젝트 없는 회의록·프로젝트 없는 폴더는 비공개 전환과 무관하게 워크스페이스 멤버에게 보인다', async () => {
    await asService(pool, async (c) => {
      await setPrivate(c, true)
      await toSession(c, U.aLoose)
      try {
        const { rows } = await c.query<{ team: number; minute: number; folder: number }>(
          `select (select count(*)::int from public.teams where id = $1) as team,
                  (select count(*)::int from public.minutes where id = $2) as minute,
                  (select count(*)::int from public.minute_folders where id = $3) as folder`,
          [F.teams.aShared, F.rows.nullMinute, F.rows.nullFolder])
        expect(rows[0]).toEqual({ team: 1, minute: 1, folder: 1 })
      } finally { await toServer(c) }
    })
  })
})

// 회의록의 귀속 프로젝트 = project_id, 없으면 연결된 회의의 프로젝트(앱 mapMinute 와 같은 식). 프로젝트 칸이 빈 채 비공개 프로젝트의 회의에
// 묶인 회의록이 "프로젝트 없는 회의록(워크스페이스 공용)"으로 읽히면 안 된다 — 본문·판·색인·저장소 객체까지.
describe('회의에만 묶인 회의록 — 그 회의의 프로젝트를 따른다', () => {
  const M = '00000000-0000-4000-8000-0000000021a1'   // 색인 트리거(guard_minute_ai_document_scope)가 entity_id 를 v1~5 UUID 꼴로 요구한다
  const V = '00000000-0000-0000-7e57-0000000021a2'
  const D = '00000000-0000-0000-7e57-0000000021a3'
  const bodyPath = makeStoragePath({ workspaceId: F.ws, projectId: null, entity: 'minutes', entityId: M, fileName: 'm.md' })
  /** 프로젝트 칸이 빈 회의록을 프로젝트 A 의 회의에 묶고, 본문 판(파일 경로는 프로젝트 없는 '_' 범위)·색인 문서·저장소 객체를 둔다 */
  async function seed(c: PoolClient) {
    await c.query(
      `insert into public.minutes (id, project_id, meeting_id, workspace_id, minute_date, team_code, title, body_md, created_by)
       values ($1, null, $2, $3, '2026-09-03', 'ERP', 'RLS 회의 귀속 회의록', '# 비공개 회의', $4)`, [M, F.rows.meeting, F.ws, U.member])
    await c.query(
      `insert into public.minute_versions (id, minute_id, version_no, body_md, body_hash, title, minute_date, team_code, project_id, file_path)
       values ($1, $2, 1, '# 비공개 회의', 'rls-mh', 'RLS 회의 귀속 회의록', '2026-09-03', 'ERP', null, $3)`, [V, M, bodyPath])
    await c.query(
      `insert into public.ai_documents (id, workspace_id, project_id, domain, entity_type, entity_id, chunk_no, title, content, content_hash, href,
                                        embedding_model, chunker_version)
       values ($1, $2, null, 'minutes', 'minute', $3, 0, 'RLS 회의 귀속 회의록', '비공개 회의 본문', 'rls-dh', '/m', 'rls', 'rls')`, [D, F.ws, M])
    await c.query(`insert into storage.objects (bucket_id, name, owner, metadata) values ('minutes', $1, $2, '{"size": 1, "mimetype": "text/plain"}'::jsonb)`,
      [bodyPath, U.member])
  }
  const sees = async (c: PoolClient, userId: string) => {
    await toSession(c, userId)
    try {
      const { rows } = await c.query<{ minute: number; version: number; doc: number; object: number; fn: boolean }>(
        `select (select count(*)::int from public.minutes where id = $1) as minute,
                (select count(*)::int from public.minute_versions where id = $2) as version,
                (select count(*)::int from public.ai_documents where id = $3) as doc,
                (select count(*)::int from storage.objects where bucket_id = 'minutes' and name = $4) as object,
                public.minute_object_visible($4) as fn`, [M, V, D, bodyPath])
      return rows[0]
    } finally { await toServer(c) }
  }
  const ALL = { minute: 1, version: 1, doc: 1, object: 1, fn: true }
  const NONE = { minute: 0, version: 0, doc: 0, object: 0, fn: false }

  it('회의의 프로젝트가 비공개면 명단 밖 멤버는 회의록·판·색인 문서·저장소 객체를 읽지 못하고, 명단·관리자는 읽는다', async () => {
    await asService(pool, async (c) => {
      await seed(c)
      await setPrivate(c, true)
      expect(await sees(c, U.aLoose)).toEqual(NONE)
      for (const u of [U.dual, U.member, U.wsAdmin, U.platform]) expect(await sees(c, u), u).toEqual(ALL)
      expect(await sees(c, U.bMember)).toEqual(NONE)
    })
  })
  it('회의의 프로젝트가 워크스페이스 공개면 명단 밖 멤버도 읽는다', async () => {
    await asService(pool, async (c) => {
      await seed(c)
      await setPrivate(c, false)
      expect(await sees(c, U.aLoose)).toEqual(ALL)
    })
  })
  it('회의록의 프로젝트 칸이 있으면 그 칸이 경계다 — 회의의 프로젝트는 보지 않는다', async () => {
    await asService(pool, async (c) => {
      await seed(c)
      // 회의록을 공개 프로젝트 B 로 지정하고 회의(프로젝트 A)는 비공개로 — 귀속은 B 다
      await c.query('update public.minutes set project_id = $2 where id = $1', [M, F.projects.b])
      await c.query('update public.ai_documents set project_id = $2 where id = $1', [D, F.projects.b])
      await setPrivate(c, true)
      expect(await sees(c, U.aLoose)).toEqual(ALL)
    })
  })
})

// 저장소 경로(ws/<wid>/p/<pid|_>/…)의 프로젝트 칸은 올린 시점의 값이다 — 회의록을 옮겨도 객체는 옮기지 않는다.
// 경로 판정만으로는 옛 범위의 사람이 계속 읽는다. 객체를 가리키는 회의록을 읽지 못하면 객체도 읽지 못해야 한다(minute_object_visible).
describe('옮긴 회의록의 저장소 객체 — 지금의 귀속 프로젝트를 따른다', () => {
  const noProjectBody = makeStoragePath({ workspaceId: F.ws, projectId: null, entity: 'minutes', entityId: F.rows.nullMinute, fileName: 'body.md' })
  const noProjectFile = makeStoragePath({ workspaceId: F.ws, projectId: null, entity: 'minute-files', entityId: F.rows.nullMinute, fileName: 'a.pdf' })
  const loose = makeStoragePath({ workspaceId: F.ws, projectId: null, entity: 'minutes', entityId: F.rows.nullMinute, fileName: 'uploading.md' })
  const put = (c: PoolClient, name: string) =>
    c.query(`insert into storage.objects (bucket_id, name, owner, metadata) values ('minutes', $1, $2, '{"size": 1, "mimetype": "text/plain"}'::jsonb)`,
      [name, U.member])
  const objects = async (c: PoolClient, userId: string) => {
    await toSession(c, userId)
    try {
      const { rows } = await c.query<{ name: string }>(
        `select name from storage.objects where bucket_id = 'minutes' and name = any($1::text[]) order by name`, [[noProjectBody, noProjectFile, loose]])
      return rows.map((r) => r.name)
    } finally { await toServer(c) }
  }
  it('프로젝트 없이 올린 본문·첨부는 회의록이 비공개 프로젝트로 옮겨지면 명단 밖 멤버에게 닫힌다 — 가리키는 행이 없는 객체는 경로 판정 그대로', async () => {
    await asService(pool, async (c) => {
      await c.query(
        `insert into public.minute_versions (id, minute_id, version_no, body_md, body_hash, title, minute_date, team_code, project_id, file_path)
         values ('00000000-0000-0000-7e57-0000000021b1', $1, 1, '# RLS', 'rls-nb', 'RLS 전역 회의록', '2026-09-02', 'ERP', null, $2)`, [F.rows.nullMinute, noProjectBody])
      await c.query(
        `insert into public.minute_files (id, minute_id, role, file_name, file_path, size, mime, uploaded_by)
         values ('00000000-0000-0000-7e57-0000000021b2', $1, 'attachment', 'a.pdf', $2, 1, 'application/pdf', $3)`, [F.rows.nullMinute, noProjectFile, U.member])
      for (const n of [noProjectBody, noProjectFile, loose]) await put(c, n)
      await setPrivate(c, true)
      // 옮기기 전: 프로젝트 없는 회의록 — 워크스페이스 공용이라 명단 밖 멤버도 셋 다 읽는다
      expect(await objects(c, U.aLoose)).toEqual([noProjectBody, noProjectFile, loose].sort())
      // 비공개 프로젝트 A 로 옮긴다(객체 경로는 그대로 '_')
      await c.query('update public.minutes set project_id = $2 where id = $1', [F.rows.nullMinute, P])
      expect(await objects(c, U.aLoose)).toEqual([loose])
      expect(await objects(c, U.dual)).toEqual([noProjectBody, noProjectFile, loose].sort())
      expect(await objects(c, U.wsAdmin)).toEqual([noProjectBody, noProjectFile, loose].sort())
      expect(await objects(c, U.bMember)).toEqual([])
    })
  })
  it('minute_object_visible 은 회의록 읽기 정책과 같은 답을 낸다 — 회의록×계정 대조', async () => {
    await asService(pool, async (c) => {
      await setPrivate(c, true)
      // 회의록마다 본문 판 경로를 하나씩 둔다(프로젝트 회의록·프로젝트 없는 회의록·다른 워크스페이스는 경로의 워크스페이스로 갈린다)
      const { rows: minutes } = await c.query<{ id: string; workspace_id: string; project_id: string | null }>(
        'select id, workspace_id, project_id from public.minutes order by id')
      expect(minutes.length).toBeGreaterThanOrEqual(2)
      const pathOf = new Map<string, string>()
      for (const [i, m] of minutes.entries()) {
        const path = makeStoragePath({ workspaceId: m.workspace_id, projectId: m.project_id, entity: 'minutes', entityId: m.id, fileName: 'parity.md' })
        pathOf.set(m.id, path)
        await c.query(
          `insert into public.minute_versions (id, minute_id, version_no, body_md, body_hash, title, minute_date, team_code, project_id, file_path)
           select gen_random_uuid(), m.id, 900 + $3::int, '# p', 'rls-p', m.title, m.minute_date, m.team_code, m.project_id, $2 from public.minutes m where m.id = $1`,
          [m.id, path, i])
      }
      for (const u of [U.aLoose, U.dual, U.member, U.wsAdmin, U.platform, U.bMember, U.bAdmin]) {
        await toSession(c, u)
        try {
          const { rows: seen } = await c.query<{ id: string }>('select id from public.minutes')
          const readable = new Set(seen.map((r) => r.id))
          for (const m of minutes) {
            const { rows } = await c.query<{ ok: boolean }>('select public.minute_object_visible($1) as ok', [pathOf.get(m.id)])
            // 읽을 수 있는 회의록의 객체는 보이고, 읽을 수 없는 회의록의 객체는 안 보인다
            expect(rows[0].ok, `${u} ${m.id}`).toBe(readable.has(m.id))
          }
        } finally { await toServer(c) }
      }
    })
  })
})

describe('알림함 — 읽지 못하는 프로젝트의 알림 사건은 수신자에게도 보이지 않는다', () => {
  it('수신 행이 있어도 프로젝트를 읽지 못하면 사건을 읽지 못한다. 수신 행 자체(본인 자료)는 남는다', async () => {
    await asService(pool, async (c) => {
      await c.query('insert into public.notification_recipients (event_id, user_id) values ($1, $2)', [F.rows.globalEvent, U.aLoose])
      const sees = async () => {
        await toSession(c, U.aLoose)
        try {
          const { rows } = await c.query<{ event: number; recipient: number }>(
            `select (select count(*)::int from public.notification_events where id = $1) as event,
                    (select count(*)::int from public.notification_recipients where event_id = $1 and user_id = $2) as recipient`,
            [F.rows.globalEvent, U.aLoose])
          return rows[0]
        } finally { await toServer(c) }
      }
      await setPrivate(c, false)
      expect(await sees()).toEqual({ event: 1, recipient: 1 })
      await setPrivate(c, true)
      expect(await sees()).toEqual({ event: 0, recipient: 1 })
    })
  })
})

// 읽기 권한만으로 쓰던 길 — 조회 전용(공개 프로젝트의 워크스페이스 멤버·권한 칸이 빈 명단 행)은 읽기만 한다
describe('쓰기 — 읽기 권한만으로는 쓰지 못한다', () => {
  const asSession = async <T>(c: PoolClient, userId: string, fn: () => Promise<T>): Promise<T> => {
    await toSession(c, userId)
    try { return await fn() } finally { await toServer(c) }
  }
  it('변경 이력: 조회 전용은 남의 프로젝트 항목에 이력을 넣지 못하고, 멤버는 넣는다', async () => {
    await asService(pool, async (c) => {
      await setPrivate(c, false)   // cy 는 공개 프로젝트 A 를 읽는다
      const insert = `insert into public.change_logs (user_id, wbs_item_id, field, old_value, new_value) values ($1, $2, 'name', 'a', 'b')`
      expect(await asSession(c, U.aLoose, () => pgError(c, insert, [U.aLoose, F.leaf.aErp]))).toMatchObject({ code: '42501' })
      expect(await asSession(c, U.dual, () => pgError(c, insert, [U.dual, F.leaf.aErp]))).toBeNull()
    })
  })
  it('회의록 폴더: 다른 프로젝트의 멤버라도 자기 프로젝트가 아닌 프로젝트의 폴더를 만들거나 그리로 옮기지 못한다', async () => {
    await asService(pool, async (c) => {
      await setPrivate(c, false)
      // dana 는 A 의 멤버다 — B(프로젝트 c2)에는 명단이 없다
      const { rows: root } = await c.query<{ id: string; project_id: string | null }>(
        'select id, project_id from public.minute_folders where workspace_id = $1 and project_id = $2 limit 1', [F.ws, P])
      expect(root.length, '프로젝트 A 의 폴더 픽스처').toBe(1)
      const insert = `insert into public.minute_folders (name, parent_id, created_by, project_id, workspace_id) values ($1, $2, $3, $4, $5)`
      // 자기 프로젝트(A)의 폴더 밑에는 만든다
      expect(await asSession(c, U.dual, () => pgError(c, insert, ['RLS 하위 폴더', root[0].id, U.dual, P, F.ws]))).toBeNull()
      // 명단이 없는 프로젝트(B)의 폴더는 만들지 못한다 — 예전에는 "워크스페이스 안 아무 프로젝트의 멤버"면 통과했다
      const err = await asSession(c, U.dual, () => pgError(c, insert, ['RLS 남의 폴더', null, U.dual, F.projects.b, F.ws]))
      expect(err).not.toBeNull()
    })
  })
  it('이슈 첨부 판정(can_edit_issue): 작성자라도 조회 전용이 되면 거짓이다', async () => {
    await asService(pool, async (c) => {
      await setPrivate(c, false)
      await c.query('update public.issues set created_by = $2 where id = $1', [F.rows.issue, U.dual])
      const can = () => asSession(c, U.dual, async () => (await c.query<{ ok: boolean }>('select public.can_edit_issue($1) as ok', [F.rows.issue])).rows[0].ok)
      expect(await can()).toBe(true)
      await c.query('update public.project_members set access_role = null where id = $1', [F.members.danaA])
      expect(await can()).toBe(false)
    })
  })
})

describe('기본값 — 새 프로젝트는 비공개다', () => {
  it('is_private 의 기본값이 true 다', async () => {
    await asService(pool, async (c) => {
      const { rows } = await c.query<{ d: string | null }>(
        `select column_default as d from information_schema.columns where table_schema = 'public' and table_name = 'projects' and column_name = 'is_private'`)
      expect(rows[0]?.d).toBe('true')
      const { rows: made } = await c.query<{ is_private: boolean }>(
        `insert into public.projects (name, workspace_id) values ('RLS 기본값', $1) returning is_private`, [F.ws])
      expect(made[0].is_private).toBe(true)
    })
  })
})
