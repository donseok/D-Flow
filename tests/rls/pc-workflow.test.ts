import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { Pool } from 'pg'
import { asService, loadFixture, openPool } from './harness'

let pool: Pool
beforeAll(async () => { pool = openPool(); await loadFixture(pool) })
afterAll(async () => { await pool?.end() })

it('같은 담당자의 두 PC가 감시·반납·재착수·보고 중에도 분리된다', async () => {
  await asService(pool, async c => {
    await c.query(readFileSync('tests/rls/pc-smoke.sql', 'utf8'))
    const { rows } = await c.query("select has_table_privilege('authenticated','public.agent_pc_checks','SELECT') as allowed")
    expect(rows[0].allowed).toBe(false)
  })
})
