import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Pool, PoolClient } from 'pg'
import { asService, F, loadFixture, openPool } from './harness'

let pool: Pool
beforeAll(async () => { pool = openPool(); await loadFixture(pool) })
afterAll(async () => { await pool?.end() })

const P = F.projects.b
const TOPIC = `project-${P}-wbs`
const NIL_UUID = '00000000-0000-0000-0000-000000000000'

type MsgRow = { id: string; payload: Record<string, unknown> }
const allWbsMessages = (c: PoolClient) =>
  c.query<MsgRow>(`select id::text as id, payload from realtime.messages where topic = $1 and event = 'wbs_changed'`, [TOPIC])
const structureMessages = (c: PoolClient) =>
  c.query<MsgRow>(
    `select id::text as id, payload from realtime.messages where topic = $1 and event = 'wbs_changed' and payload->>'kind' = 'structure'`,
    [TOPIC],
  )
const sqlBySuffix = (dir: string, suffix: string) => {
  const hits = readdirSync(join(process.cwd(), dir)).filter((f) => f.endsWith(suffix))
  if (hits.length !== 1) throw new Error(`${dir} 에서 *${suffix} 가 ${hits.length}개다`)
  return readFileSync(join(process.cwd(), dir, hits[0]), 'utf8')
}
/** 자체 begin;/commit; 을 걷어 이 연결의 트랜잭션(asService) 안에서 돈다 */
const inTx = (sql: string) => sql.replace(/^begin;[ \t]*$/m, '').replace(/^commit;[ \t]*$/m, '')
const MIGRATION = inTx(sqlBySuffix('supabase/migrations', '_wbs_structure_realtime.sql'))
const ROLLBACK = inTx(sqlBySuffix('supabase/rollbacks', '_wbs_structure_realtime_rollback.sql'))

describe('WBS 구조·메타 변경 실시간 전파 (0062)', () => {
  it('단건·다건 INSERT 는 프로젝트당 1건의 kind=structure 브로드캐스트만 쏜다', async () => {
    await asService(pool, async (c) => {
      const before = new Set((await structureMessages(c)).rows.map((r) => r.id))
      await c.query(
        `insert into public.wbs_items(project_id, code, name, sort_order)
         values ($1, 'TSK-RT-1', '실시간 추가 1', 901), ($1, 'TSK-RT-2', '실시간 추가 2', 902)`,
        [P],
      )
      const fresh = (await structureMessages(c)).rows.filter((r) => !before.has(r.id))
      expect(fresh).toHaveLength(1)
      expect(fresh[0].payload).toMatchObject({
        id: NIL_UUID,
        project_id: P,
        stage: null,
        actual_pct: null,
        kind: 'structure',
      })
      expect(typeof fresh[0].payload.updated_at).toBe('string')
    })
  })

  it('구조·메타 열(이름·담당자·정렬·태그·워크플로·선행·일정·모델 등)의 다건 UPDATE 는 1건만 쏘고 no-op 은 0건이다', async () => {
    await asService(pool, async (c) => {
      const inserted = await c.query<{ id: string }>(
        `insert into public.wbs_items(project_id, code, name, sort_order)
         values ($1, 'TSK-RT-U1', '원본 1', 911), ($1, 'TSK-RT-U2', '원본 2', 912)
         returning id`,
        [P],
      )
      const ids = inserted.rows.map((r) => r.id)

      // 다건 이름·태그 변경 → 문장당 1건
      const beforeBulk = new Set((await structureMessages(c)).rows.map((r) => r.id))
      await c.query(
        `update public.wbs_items set name = name || ' 수정', tags = array['agent'], dev_workflow = true, model = 'sonnet' where id = any($1)`,
        [ids],
      )
      expect((await structureMessages(c)).rows.filter((r) => !beforeBulk.has(r.id))).toHaveLength(1)

      // no-op UPDATE → 0건
      const beforeNoop = new Set((await structureMessages(c)).rows.map((r) => r.id))
      await c.query(`update public.wbs_items set name = name, sort_order = sort_order, tags = tags where id = any($1)`, [ids])
      expect((await structureMessages(c)).rows.filter((r) => !beforeNoop.has(r.id))).toHaveLength(0)

      // 일정·선행 변경 → 1건
      const beforePlan = new Set((await structureMessages(c)).rows.map((r) => r.id))
      await c.query(
        `update public.wbs_items set planned_start = '2026-10-01', depends = array['EXT-1'] where id = $1`,
        [ids[0]],
      )
      expect((await structureMessages(c)).rows.filter((r) => !beforePlan.has(r.id))).toHaveLength(1)
    })
  })

  it('stage·actual_pct·custom 만 바꾸면 기존 0028 행 단위 브로드캐스트만 나가고 structure 는 0건이다', async () => {
    await asService(pool, async (c) => {
      const beforeAll = new Set((await allWbsMessages(c)).rows.map((r) => r.id))
      const beforeStruct = new Set((await structureMessages(c)).rows.map((r) => r.id))
      await c.query(`update public.wbs_items set actual_pct = 55 where id = $1`, [F.leaf.bOwnTeam])
      const freshAll = (await allWbsMessages(c)).rows.filter((r) => !beforeAll.has(r.id))
      const freshStruct = (await structureMessages(c)).rows.filter((r) => !beforeStruct.has(r.id))
      expect(freshStruct).toHaveLength(0)
      expect(freshAll).toHaveLength(1)
      expect(freshAll[0].payload.id).toBe(F.leaf.bOwnTeam)
      expect(freshAll[0].payload.kind).toBeUndefined()
    })
  })

  it('다건 DELETE 는 1건의 structure 브로드캐스트를 쏘고, delete_project 삭제 구간(app.wiki_purge=on)에서는 0건이다', async () => {
    await asService(pool, async (c) => {
      const inserted = await c.query<{ id: string }>(
        `insert into public.wbs_items(project_id, code, name, sort_order)
         values ($1, 'TSK-RT-D1', '삭제 1', 921), ($1, 'TSK-RT-D2', '삭제 2', 922), ($1, 'TSK-RT-D3', '삭제 3', 923)
         returning id`,
        [P],
      )
      const [id1, id2, id3] = inserted.rows.map((r) => r.id)

      const beforeDel = new Set((await structureMessages(c)).rows.map((r) => r.id))
      await c.query(`delete from public.wbs_items where id = any($1)`, [[id1, id2]])
      expect((await structureMessages(c)).rows.filter((r) => !beforeDel.has(r.id))).toHaveLength(1)

      const beforePurge = new Set((await structureMessages(c)).rows.map((r) => r.id))
      await c.query(`select set_config('app.wiki_purge', 'on', true)`)
      await c.query(`delete from public.wbs_items where id = $1`, [id3])
      expect((await structureMessages(c)).rows.filter((r) => !beforePurge.has(r.id))).toHaveLength(0)
    })
  })

  it('트리거 도우미 3개는 service_role 전용이고 project_delete_unknown_references() 는 null 이다', async () => {
    await asService(pool, async (c) => {
      for (const fn of [
        'public.wbs_items_structure_insert_broadcast()',
        'public.wbs_items_structure_update_broadcast()',
        'public.wbs_items_structure_delete_broadcast()',
      ]) {
        const res = await c.query(
          `select has_function_privilege('anon', $1, 'execute') as anon,
                  has_function_privilege('authenticated', $1, 'execute') as member,
                  has_function_privilege('service_role', $1, 'execute') as service`,
          [fn],
        )
        expect(res.rows[0]).toEqual({ anon: false, member: false, service: true })
      }
      const unknown = (await c.query<{ r: string | null }>(`select public.project_delete_unknown_references() as r`)).rows[0].r
      expect(unknown).toBeNull()
    })
  })

  it('롤백하면 구조 브로드캐스트가 멈추고 기존 0028 은 유지되며, 재적용하면 다시 전파된다', async () => {
    await asService(pool, async (c) => {
      await c.query(ROLLBACK)
      expect((await c.query<{ r: string | null }>(`select public.project_delete_unknown_references() as r`)).rows[0].r).toBeNull()

      const beforeRollback = new Set((await structureMessages(c)).rows.map((r) => r.id))
      await c.query(`update public.wbs_items set name = name || ' rb' where id = $1`, [F.leaf.bOwnTeam])
      expect((await structureMessages(c)).rows.filter((r) => !beforeRollback.has(r.id))).toHaveLength(0)

      // 기존 0028 행 단위 브로드캐스트는 롤백 후에도 그대로 동작
      const beforeCore = new Set((await allWbsMessages(c)).rows.map((r) => r.id))
      await c.query(`update public.wbs_items set actual_pct = 66 where id = $1`, [F.leaf.bOwnTeam])
      expect((await allWbsMessages(c)).rows.filter((r) => !beforeCore.has(r.id))).toHaveLength(1)

      // 정방향 재적용 시 구조 전파 복구
      await c.query(MIGRATION)
      const beforeReapply = new Set((await structureMessages(c)).rows.map((r) => r.id))
      await c.query(`update public.wbs_items set name = name || ' re' where id = $1`, [F.leaf.bOwnTeam])
      expect((await structureMessages(c)).rows.filter((r) => !beforeReapply.has(r.id))).toHaveLength(1)
    })
  })
})
