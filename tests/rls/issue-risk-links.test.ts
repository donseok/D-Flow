// 아침 현황판의 위험 ↔ 이슈 연결(*_issue_risk_links, 설계 2026-12-25 §5).
// 읽기는 프로젝트 읽기 범위, 쓰기는 "그 프로젝트 멤버가 자기가 만든 이슈에" 한 줄을 넣는 것 하나뿐이다. 고치거나 지우는 세션 권한은 없고 이슈를 지우면 함께 사라진다.
// 케이스는 begin…rollback 이라 픽스처 밖에는 아무것도 남기지 않는다. 마이그레이션은 번호가 아니라 접미로 찾는다.
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Pool, PoolClient } from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { F, asService, asUser, loadFixture, openPool, pgError } from './harness'

let pool: Pool
beforeAll(async () => { pool = openPool(); await loadFixture(pool) })
afterAll(async () => { await pool?.end() })

const A = F.projects.a, BWS = F.projects.bWs
const bySuffix = (dir: string, suffix: string) => {
  const hits = readdirSync(dir).filter((f) => f.endsWith(suffix))
  if (hits.length !== 1) throw new Error(`${dir} 에서 *${suffix} 가 ${hits.length}개다`)
  return readFileSync(join(dir, hits[0]), 'utf8').replace(/^begin;[ \t]*$/gm, '').replace(/^commit;[ \t]*$/gm, '')
}
const newIssue = async (c: PoolClient, project: string, by: string) =>
  (await c.query<{ id: string }>(`insert into public.issues (project_id, title, created_by) values ($1, '위험 이슈', $2) returning id`, [project, by])).rows[0].id
const LINK = 'insert into public.issue_risk_links (issue_id, project_id, risk_key, title_snapshot, detail_snapshot) values ($1, $2, $3, $4, $5)'
const link = (issue: string, project: string, key = 'overdue_accumulation') => [issue, project, key, '기한 지난 작업 3건', '가장 오래된 것 12일 지남']
const count = async (c: PoolClient, where = 'true') => Number((await c.query(`select count(*) as n from public.issue_risk_links where ${where}`)).rows[0].n)

describe('쓰기 — 멤버가 자기 이슈에만', () => {
  it('프로젝트 관리자·명단 없는 워크스페이스 관리자(승계)·플랫폼 관리자가 등록한다', async () => {
    for (const u of [F.users.member, F.users.wsAdmin, F.users.platform]) {
      await asUser(pool, u, async (c) => {
        const id = await newIssue(c, A, u)
        expect(await pgError(c, LINK, link(id, A))).toBeNull()
        expect(await count(c, `issue_id = '${id}'`)).toBe(1)
      })
    }
  })
  it('남이 만든 이슈·다른 프로젝트 이름으로는 잇지 못한다', async () => {
    await asUser(pool, F.users.member, async (c) => {
      expect(await pgError(c, LINK, link(F.rows.issue, A))).toMatchObject({ code: '42501' })
      const id = await newIssue(c, A, F.users.member)
      expect((await pgError(c, LINK, link(id, F.projects.b)))?.code).toMatch(/^(42501|23503)$/)
    })
  })
  it('조회 전용(명단 없는 워크스페이스 멤버)·다른 워크스페이스 관리자는 잇지 못한다', async () => {
    for (const u of [F.users.aLoose, F.users.bAdmin]) {
      await asUser(pool, u, async (c) => { expect(await pgError(c, LINK, link(F.rows.issue, A))).toMatchObject({ code: '42501' }) })
    }
  })
  it('한 이슈에는 연결이 하나이고, 빈 열쇠·빈 제목은 거부한다', async () => {
    await asUser(pool, F.users.member, async (c) => {
      const id = await newIssue(c, A, F.users.member)
      expect(await pgError(c, LINK, [id, A, ' ', '제목', ''])).toMatchObject({ code: '23514' })
      expect(await pgError(c, LINK, [id, A, 'behind', ' ', ''])).toMatchObject({ code: '23514' })
      expect(await pgError(c, LINK, link(id, A))).toBeNull()
      expect(await pgError(c, LINK, link(id, A, 'behind'))).toMatchObject({ code: '23505' })
    })
  })
  it('고치기·지우기·생성 시각 지정은 권한에서 막힌다', async () => {
    await asUser(pool, F.users.member, async (c) => {
      const id = await newIssue(c, A, F.users.member)
      await c.query(LINK, link(id, A))
      expect(await pgError(c, `update public.issue_risk_links set risk_key = 'behind' where issue_id = $1`, [id])).toMatchObject({ code: '42501' })
      expect(await pgError(c, 'delete from public.issue_risk_links where issue_id = $1', [id])).toMatchObject({ code: '42501' })
      const other = await newIssue(c, A, F.users.member)
      expect(await pgError(c, `insert into public.issue_risk_links (issue_id, project_id, risk_key, title_snapshot, created_at) values ($1, $2, 'behind', 't', '2020-01-01')`, [other, A])).toMatchObject({ code: '42501' })
    })
  })
})

describe('읽기·삭제', () => {
  it('다른 워크스페이스에서는 보이지 않는다', async () => {
    await asUser(pool, F.users.bAdmin, async (c) => { expect(await count(c, `project_id = '${A}'`)).toBe(0) })
    await asUser(pool, F.users.wsAdmin, async (c) => {
      expect(await count(c, `project_id = '${A}'`)).toBeGreaterThan(0)
      expect(await count(c, `project_id = '${BWS}'`)).toBe(0)
    })
  })
  it('만든 사람이 이슈를 지우면(등록 되돌리기) 연결도 사라진다', async () => {
    await asUser(pool, F.users.member, async (c) => {
      const id = await newIssue(c, A, F.users.member)
      await c.query(LINK, link(id, A))
      await c.query('delete from public.issues where id = $1', [id])
      expect(await count(c, `issue_id = '${id}'`)).toBe(0)
    })
  })
  it('프로젝트 삭제가 모르는 참조가 생기지 않았다', async () => {
    await asService(pool, async (c) => { expect((await c.query('select public.project_delete_unknown_references() as r')).rows[0].r).toBeNull() })
  })
})

describe('롤백', () => {
  it('연결이 남아 있으면 거부하고, 비우면 지운 뒤 다시 적용된다', async () => {
    const MIGRATION = bySuffix('supabase/migrations', '_issue_risk_links.sql'), ROLLBACK = bySuffix('supabase/rollbacks', '_issue_risk_links_rollback.sql')
    await asService(pool, async (c) => {
      const exists = async () => (await c.query(`select to_regclass('public.issue_risk_links') is not null as t`)).rows[0].t
      expect(await pgError(c, ROLLBACK)).toMatchObject({ code: '23514', message: 'ISSUE_RISK_LINKS_ROLLBACK_BLOCKED' })
      await c.query('delete from public.issue_risk_links')
      await c.query(ROLLBACK)
      expect(await exists()).toBe(false)
      await c.query(MIGRATION)
      expect(await exists()).toBe(true)
    })
  })
})
