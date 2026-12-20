import { describe, it, expect } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

// PostgREST(hasql)는 40001(serialization_failure)·40P01(deadlock)을 재시도 대상으로 보고 같은 RPC 를 끝없이 되풀이한다 —
// 충돌을 이 코드로 알리면 호출이 60초 멈춘 뒤 504 로 끝난다(0066 이 기존 여덟 함수를 P0001 로 바꿨다).
// 0066 뒤 마이그레이션은 이 두 코드를 raise 하지 않는다. 앱은 충돌을 사유 토큰(메시지)으로 가른다.
const DIR = join(process.cwd(), 'supabase', 'migrations')

describe('마이그레이션이 PostgREST 재시도 SQLSTATE 로 충돌을 알리지 않는다', () => {
  it('0067 이후 파일에 errcode 40001·40P01 raise 가 없다', () => {
    const offenders = readdirSync(DIR)
      .filter(f => /^\d{4}_.*\.sql$/.test(f) && Number(f.slice(0, 4)) > 66)
      .filter(f => /errcode\s*=\s*'(40001|40P01)'/i.test(readFileSync(join(DIR, f), 'utf8')))
    expect(offenders).toEqual([])
  })
})
