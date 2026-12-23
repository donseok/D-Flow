// 담당자 본인의 실적·산출물 입력(*_assignee_actual). 규칙은 "그 프로젝트의 멤버 ∧ 맨 아래 작업 ∧ (담당 팀이 내 팀 ∨ 담당자가 나)" 이고,
// 첨부(can_attach — deliverable_attachments·deliverables 버킷)는 맨 아래 조건만 빠진 같은 규칙이다.
// ① 되는 것  ② 안 되는 것(남·조회 전용·하위 있음·꺼진 줄·보관·다른 프로젝트)  ③ 넓어지지 않은 것(열 가드·흐름 가드)  ④ 첨부  ⑤ 롤백 왕복.
// 앨리스는 프로젝트 b 의 멤버(팀 QA)다. 케이스는 begin…rollback 이라 DB 에 남기지 않는다.
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Pool, PoolClient } from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { makeStoragePath } from '@/lib/domain/storagePath'
import { F, asService, loadFixture, openPool, pgError } from './harness'

const bySuffix = (dir: string, suffix: string) => {
  const hits = readdirSync(dir).filter((f) => f.endsWith(suffix))
  if (hits.length !== 1) throw new Error(`${dir} 에서 *${suffix} 가 ${hits.length}개다`)
  return readFileSync(join(dir, hits[0]), 'utf8').replace(/^begin;[ \t]*$/gm, '').replace(/^commit;[ \t]*$/gm, '')
}

let pool: Pool
beforeAll(async () => { pool = openPool(); await loadFixture(pool) })
afterAll(async () => { await pool?.end() })

const P = F.projects.b
const ME = F.users.member
const MINE = F.members.aliceB
const ID = (nn: string) => `00000000-0000-4000-8000-0000000072${nn}`
/** 다나를 프로젝트 b 명단에 올린 줄 — "담당자가 남"의 남 */
const DANA_B = ID('e1')
const T = {
  /** 담당 팀 없음, 담당자 나 */ mine: ID('01'),
  /** 담당 팀 없음, 담당자 다나 */ others: ID('02'),
  /** 담당 팀도 담당자도 없음 */ nobody: ID('03'),
  /** 담당자는 나, 담당 팀은 남의 팀(QA2) */ mineOtherTeam: ID('04'),
  /** 담당자는 다나, 담당 팀은 내 팀(QA) */ othersMyTeam: ID('05'),
  /** 담당자는 나, 하위가 있다 */ parent: ID('06'),
  child: ID('07'),
}

/** 같은 트랜잭션에서 세션으로 갈아탔다가 service 경로로 돌아온다 */
async function as<R>(c: PoolClient, userId: string, fn: () => Promise<R>): Promise<R> {
  await c.query('set local role authenticated')
  await c.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: userId, role: 'authenticated' })])
  const { rows } = await c.query<{ uid: string | null; role: string }>('select auth.uid()::text as uid, current_user::text as role')
  if (rows[0]?.uid !== userId || rows[0]?.role !== 'authenticated') throw new Error('세션 흉내 실패')
  try { return await fn() } finally {
    await c.query('reset role')
    await c.query(`select set_config('request.jwt.claims', '', true)`)
  }
}

async function arrange(c: PoolClient) {
  await c.query(`insert into public.project_members (id, project_id, person_id, access_role) values ($1, $2, $3, 'member')`, [DANA_B, P, F.people.dualA])
  await c.query(`insert into public.wbs_items (id, project_id, code, name, assignee_member_id, actual_pct) values
      ($2, $1, '72.1', '내 작업', $9, 0), ($3, $1, '72.2', '남의 작업', $10, 0), ($4, $1, '72.3', '담당 없음', null, 0),
      ($5, $1, '72.4', '내 작업(남의 팀)', $9, 0), ($6, $1, '72.5', '남의 작업(내 팀)', $10, 0), ($7, $1, '72.6', '내 상위', $9, null), ($8, $1, '72.6.1', '하위', null, 0)`,
    [P, T.mine, T.others, T.nobody, T.mineOtherTeam, T.othersMyTeam, T.parent, T.child, MINE, DANA_B])
  await c.query('update public.wbs_items set parent_id = $1 where id = $2', [T.parent, T.child])
  await c.query(`insert into public.item_owners (wbs_item_id, team_id, kind) values ($1, $2, 'primary'), ($3, $4, 'primary')`,
    [T.mineOtherTeam, F.teams.qa2, T.othersMyTeam, F.teams.qa])
}
/** 준비를 마친 service 경로에서 케이스를 돌린다 */
const run = (fn: (c: PoolClient) => Promise<void>) => asService(pool, async (c) => { await arrange(c); await fn(c) })

const setActual = async (c: PoolClient, item: string, pct = 10) =>
  (await c.query('update public.wbs_items set actual_pct = $2 where id = $1', [item, pct])).rowCount
const canAttach = async (c: PoolClient, item: string) =>
  (await c.query<{ ok: boolean | null }>('select public.can_attach($1) as ok', [item])).rows[0].ok
/** 실적 입력이 되는가(행 수)와 첨부 판정을 한 번에 — 두 길이 같은 규칙인지 본다 */
const both = (c: PoolClient, user: string, item: string) =>
  as(c, user, async () => ({ actual: await setActual(c, item), attach: await canAttach(c, item) }))
const YES = { actual: 1, attach: true }
const NO = { actual: 0, attach: false }

describe('① 담당자가 나면 담당 팀이 비어도 넣는다', () => {
  it('실적·산출물·추가 필드가 저장되고, 저장된 값이 그대로 읽힌다', () => run(async (c) => {
    await c.query(`update public.project_settings set "values" = "values" || $2::jsonb where project_id = $1`, [P, JSON.stringify({
      'fields.wbs_item': [{ key: 'memo', label: '메모', description: '', type: 'text', required: false, active: true, editable_by: 'member', show_in_list: false, searchable: false, sort: 0 }],
    })])
    await as(c, ME, async () => {
      expect(await setActual(c, T.mine, 45)).toBe(1)
      expect((await c.query('update public.wbs_items set deliverable = $2, updated_at = now() where id = $1', [T.mine, '설계서'])).rowCount).toBe(1)
      expect((await c.query('update public.wbs_items set custom = $2::jsonb where id = $1', [T.mine, '{"memo":"확인"}'])).rowCount).toBe(1)
      // 앱이 저장 뒤에 남기는 이력도 같은 세션으로 들어간다
      expect(await pgError(c, `insert into public.change_logs (user_id, wbs_item_id, field, old_value, new_value) values ($1, $2, 'actual_pct', '0', '45')`, [ME, T.mine])).toBeNull()
    })
    expect((await c.query('select actual_pct::float8 as pct, deliverable, custom from public.wbs_items where id = $1', [T.mine])).rows[0])
      .toEqual({ pct: 45, deliverable: '설계서', custom: { memo: '확인' } })
  }))

  it('담당 팀이 남의 팀이어도 담당자가 나면 된다', () => run(async (c) => {
    expect(await both(c, ME, T.mineOtherTeam)).toEqual(YES)
  }))

  it('내 팀이 맡은 작업은 담당자가 남이어도 예전대로 된다', () => run(async (c) => {
    expect(await both(c, ME, T.othersMyTeam)).toEqual(YES)
  }))
})

describe('② 담당자가 내가 아니거나 등급이 모자라면 0행이다', () => {
  it('담당자가 남 · 담당 팀도 담당자도 없음', () => run(async (c) => {
    expect(await both(c, ME, T.others)).toEqual(NO)
    expect(await both(c, ME, T.nobody)).toEqual(NO)
  }))

  it('명단에 없는 사람에게 담당자 빈 칸이 "나"로 읽히지 않는다 — 판정은 null 이 아니라 false', () => run(async (c) => {
    // 공개 프로젝트라 cy 는 b 를 읽지만 명단에 없다(my_member_id 가 null)
    await as(c, F.users.aLoose, async () => {
      expect((await c.query('select public.my_member_id($1) as id', [P])).rows[0].id).toBeNull()
    })
    for (const item of [T.nobody, T.mine]) expect(await both(c, F.users.aLoose, item), item).toEqual(NO)
  }))

  it('권한 칸이 빈 명단(조회 전용)의 담당자', () => run(async (c) => {
    await c.query('update public.project_members set access_role = null where id = $1', [MINE])
    expect(await both(c, ME, T.mine)).toEqual(NO)
  }))

  it('꺼진 명단 줄 · 꺼진 인물', () => run(async (c) => {
    await c.query('savepoint s')
    await c.query('update public.project_members set active = false where id = $1', [MINE])
    expect(await both(c, ME, T.mine)).toEqual(NO)
    await c.query('rollback to savepoint s')
    await c.query('update public.people set active = false where id = $1', [F.people.member])
    expect(await both(c, ME, T.mine)).toEqual(NO)
    await c.query('rollback to savepoint s')
    expect(await both(c, ME, T.mine)).toEqual(YES)   // 대조 — 위 거부가 다른 까닭이 아니다
  }))

  it('하위가 있는 작업은 실적 0행이다. 첨부는 담당 팀과 같이 상위에도 된다', () => run(async (c) => {
    expect(await both(c, ME, T.parent)).toEqual({ actual: 0, attach: true })
    // 상위의 담당자라고 하위까지 열리지 않는다
    expect(await both(c, ME, T.child)).toEqual(NO)
  }))

  it('다른 프로젝트의 같은 사람 — 한 프로젝트의 멤버 등급·담당이 다른 프로젝트로 번지지 않는다', () => run(async (c) => {
    // 다나: a 에서는 멤버, b 에서는 조회 전용. 두 곳 모두 자기 담당 작업이 있다
    await c.query('update public.project_members set access_role = null where id = $1', [DANA_B])
    await c.query('update public.wbs_items set assignee_member_id = $2 where id = $1', [F.leaf.aDep1, F.members.danaA])
    expect(await both(c, F.users.dual, F.leaf.aDep1)).toEqual(YES)
    expect(await both(c, F.users.dual, T.others)).toEqual(NO)
    // 다른 프로젝트의 명단 줄은 담당자가 될 수조차 없다(외래 키)
    expect(await pgError(c, 'update public.wbs_items set assignee_member_id = $2 where id = $1', [T.nobody, F.members.danaA])).toMatchObject({ code: '23503' })
  }))

  it('워크스페이스 소속을 잃은 담당자 · 보관된 워크스페이스', () => run(async (c) => {
    await c.query('savepoint s')
    await c.query('delete from public.workspace_members where workspace_id = $1 and user_id = $2', [F.ws, ME])
    expect(await both(c, ME, T.mine)).toEqual(NO)
    await c.query('rollback to savepoint s')
    const { rows: [{ slug }] } = await c.query<{ slug: string }>('select slug from public.workspaces where id = $1', [F.ws])
    await c.query('select public.archive_workspace($1, $2, $3, null)', [F.users.platform, F.ws, slug])
    expect(await both(c, ME, T.mine)).toEqual(NO)
    await c.query('select public.restore_workspace($1, $2)', [F.users.platform, F.ws])
    expect(await both(c, ME, T.mine)).toEqual(YES)
  }))
})

describe('③ 바꿀 수 있는 열과 흐름 가드는 그대로다', () => {
  const SCOPE = { code: '42501', message: expect.stringContaining('실적%') }

  it('이름·날짜·가중치·상위는 42501', () => run(async (c) => {
    await as(c, ME, async () => {
      for (const set of [`name = '바꾼 이름'`, `planned_start = '2026-09-01'`, `planned_end = '2026-09-30'`, 'weight = 5', `parent_id = '${T.parent}'`]) {
        expect(await pgError(c, `update public.wbs_items set ${set} where id = $1`, [T.mine]), set).toMatchObject(SCOPE)
      }
    })
  }))

  it('멤버가 담당자를 자기로 바꿔 권한을 얻지 못한다 — 내 팀 작업은 42501, 남의 작업은 0행', () => run(async (c) => {
    await as(c, ME, async () => {
      const take = 'update public.wbs_items set assignee_member_id = $2 where id = $1'
      expect(await pgError(c, take, [T.othersMyTeam, MINE])).toMatchObject(SCOPE)
      expect(await pgError(c, take, [T.mine, DANA_B])).toMatchObject(SCOPE)
      for (const item of [T.others, T.nobody]) expect((await c.query(take, [item, MINE])).rowCount, item).toBe(0)
      expect(await pgError(c, `insert into public.wbs_items (project_id, code, name, assignee_member_id) values ($1, '9', '새 작업', $2)`, [P, MINE]))
        .toMatchObject({ code: '42501', message: expect.stringContaining('row-level security') })
    })
  }))

  it('with check 는 바뀐 뒤의 담당자를 본다 — 열 가드가 없어도 남에게 넘긴 채로는 저장되지 않는다', () => run(async (c) => {
    await c.query('alter table public.wbs_items disable trigger trg_guard_non_admin_column_scope')
    await as(c, ME, async () => {
      expect(await pgError(c, 'update public.wbs_items set assignee_member_id = $2 where id = $1', [T.mine, DANA_B]))
        .toMatchObject({ code: '42501', message: expect.stringContaining('row-level security') })
    })
  }))

  it('에이전트에게 맡긴 작업의 100 은 막히고 99 는 된다', () => run(async (c) => {
    await c.query(`update public.wbs_items set dev_workflow = true, tags = '{agent}', stage = 'ip' where id = $1`, [T.mine])
    await as(c, ME, async () => {
      expect(await pgError(c, 'update public.wbs_items set actual_pct = 100 where id = $1', [T.mine])).toMatchObject({ code: '42501', message: 'WORKFLOW_ACTUAL_LOCKED' })
      expect(await setActual(c, T.mine, 99)).toBe(1)
    })
  }))

  it('승인 단계가 둘인 검수 대기의 100 은 승인으로만 간다', () => run(async (c) => {
    await c.query(`update public.wbs_items set dev_workflow = true, stage = 'im', review_round = 1, review_steps = '{review,final}' where id = $1`, [T.mine])
    await as(c, ME, async () => {
      expect(await pgError(c, 'update public.wbs_items set actual_pct = 100 where id = $1', [T.mine])).toMatchObject({ code: '42501', message: 'WORKFLOW_APPROVAL_REQUIRED' })
    })
  }))

  it('흐름 열(단계·위임)은 담당자도 직접 못 쓴다', () => run(async (c) => {
    await as(c, ME, async () => {
      for (const set of [`stage = 'xx'`, 'dev_workflow = true', `tags = '{agent}'`]) {
        expect(await pgError(c, `update public.wbs_items set ${set} where id = $1`, [T.mine]), set).toMatchObject({ code: '42501', message: 'WORKFLOW_COLUMNS_RPC_ONLY' })
      }
    })
  }))

  it('흐름이 꺼진 작업은 담당자가 100 을 넣어 끝낸다', () => run(async (c) => {
    expect(await as(c, ME, () => setActual(c, T.mine, 100))).toBe(1)
  }))
})

describe('④ 첨부 — 표와 저장소가 같은 규칙이다', () => {
  const pathOf = (item: string, name = 'd.pdf') => makeStoragePath({ workspaceId: F.ws, projectId: P, entity: 'deliverables', entityId: item, fileName: name })
  const PUT = `insert into storage.objects (bucket_id, name, owner, metadata) values ('deliverables', $1, $2, '{"size": 1, "mimetype": "application/pdf"}'::jsonb)`
  const ROW = `insert into public.deliverable_attachments (wbs_item_id, file_name, file_path, size, mime, uploaded_by) values ($1, 'd.pdf', $2, 1, 'application/pdf', $3)`
  const RLS = { code: '42501', message: expect.stringContaining('row-level security') }
  const seen = async (c: PoolClient, path: string) => (await c.query(`select 1 from storage.objects where bucket_id = 'deliverables' and name = $1`, [path])).rowCount

  it('담당자는 올리고 읽고 지운다', () => run(async (c) => {
    const path = pathOf(T.mine)
    await as(c, ME, async () => {
      expect(await pgError(c, PUT, [path, ME])).toBeNull()
      expect(await pgError(c, ROW, [T.mine, path, ME])).toBeNull()
      expect(await seen(c, path)).toBe(1)
      await c.query(`select set_config('storage.allow_delete_query', 'true', true)`)
      expect((await c.query(`delete from storage.objects where bucket_id = 'deliverables' and name = $1`, [path])).rowCount).toBe(1)
      expect((await c.query('delete from public.deliverable_attachments where wbs_item_id = $1', [T.mine])).rowCount).toBe(1)
    })
  }))

  it('담당자가 아니거나 조회 전용이면 올리지도 읽지도 지우지도 못한다', () => run(async (c) => {
    const check = async (user: string, item: string) => {
      const path = pathOf(item, `${user}.pdf`)
      await c.query(PUT, [path, F.users.wsAdmin]); await c.query(ROW, [item, path, F.users.wsAdmin])
      await as(c, user, async () => {
        expect(await pgError(c, PUT, [pathOf(item, 'new.pdf'), user])).toMatchObject(RLS)
        expect(await pgError(c, ROW, [item, pathOf(item, 'new.pdf'), user])).toMatchObject(RLS)
        expect(await seen(c, path)).toBe(0)
        await c.query(`select set_config('storage.allow_delete_query', 'true', true)`)
        expect((await c.query(`delete from storage.objects where bucket_id = 'deliverables' and name = $1`, [path])).rowCount).toBe(0)
        expect((await c.query('delete from public.deliverable_attachments where wbs_item_id = $1', [item])).rowCount).toBe(0)
      })
    }
    await check(ME, T.others)
    await check(F.users.aLoose, T.nobody)
    await c.query('update public.project_members set access_role = null where id = $1', [MINE])
    await check(ME, T.mine)
  }))

  it('담당자여도 다른 작업의 경로로는 못 올린다', () => run(async (c) => {
    await as(c, ME, async () => {
      expect(await pgError(c, ROW, [T.mine, pathOf(T.others), ME])).toMatchObject(RLS)
    })
  }))
})

describe('⑤ 롤백 왕복', () => {
  it('적용 → 롤백 → 다시 적용 — 롤백하면 팀 규칙만 남고, 실행권은 그대로다', () => run(async (c) => {
    const defs = async () => (await c.query(`
      select pg_get_functiondef('public.can_attach(uuid)'::regprocedure) as fn, (select proacl::text from pg_proc where oid = 'public.can_attach(uuid)'::regprocedure) as acl,
             (select row(cmd, roles, qual, with_check)::text from pg_policies where schemaname = 'public' and tablename = 'wbs_items' and policyname = 'member_update_actual') as pol`)).rows[0]
    const applied = await defs()
    await c.query(bySuffix('supabase/rollbacks', '_assignee_actual_rollback.sql'))
    const rolled = await defs()
    expect(rolled.acl).toBe(applied.acl)
    expect(`${rolled.fn} ${rolled.pol}`).not.toContain('assignee_member_id')
    expect(await both(c, ME, T.mine)).toEqual(NO)
    expect(await both(c, ME, T.mineOtherTeam)).toEqual(NO)
    expect(await both(c, ME, T.othersMyTeam)).toEqual(YES)
    await c.query(bySuffix('supabase/migrations', '_assignee_actual.sql'))
    expect(await defs()).toEqual(applied)
    expect(await both(c, ME, T.mine)).toEqual(YES)
    expect(await both(c, ME, T.others)).toEqual(NO)
  }))

  it('사후 검사는 어긋난 판정을 잡는다 — can_attach 가 담당자를 놓치면 적용이 멈춘다', () => run(async (c) => {
    // 새 can_attach 의 담당자 갈래를 못 쓰게 바꾼 사본을 돌린다
    const sql = bySuffix('supabase/migrations', '_assignee_actual.sql')
    const broken = sql.replace('coalesce(w.assignee_member_id = public.my_member_id(w.project_id), false)', 'coalesce(w.assignee_member_id = public.my_member_id(w.project_id), false) and false')
    expect(broken).not.toBe(sql)
    expect(await pgError(c, broken)).toMatchObject({ code: '23514', message: 'ASSIGNEE_ACTUAL_POSTCHECK' })
  }))
})
