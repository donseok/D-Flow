import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { Pool } from 'pg'
import { asService, loadFixture, openPool, pgError } from './harness'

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

// 0069(_agent_pc_windows) — Windows 에 직접 설치한 PC 의 점검을 받는다. 제약은 앱 검증(PC_OS)과 같은 목록이어야 한다
it('PC 점검 OS — windows 는 받고 목록 밖 값은 23514 로 거부한다', async () => {
  await asService(pool, async c => {
    // 픽스처(fixture-ws.sql)의 점검 행에서 os 만 바꿔 본다 — 설치 번호는 그대로라 바인딩 트리거에 걸리지 않는다
    expect((await c.query('select 1 from public.agent_pc_checks')).rowCount).toBeGreaterThan(0)
    for (const os of ['windows', 'macos', 'wsl', 'linux']) {
      expect(await pgError(c, 'update public.agent_pc_checks set os = $1', [os]), os).toBeNull()
    }
    for (const os of ['dos', 'win32', 'Windows', '']) {
      expect((await pgError(c, 'update public.agent_pc_checks set os = $1', [os]))?.code, os).toBe('23514')
    }
  })
})
