// PostgREST 의 `or` 조건을 행에 실제로 적용하는 평가기 — 모의 DB 가 "어떤 조건으로 읽었는가"를 흉내만 내지 않고 결과로 드러내게 한다.
// 쓰는 꼴만 안다(`열.is.null`·`열.eq.값`·`열.neq.값`·`열.lt.수`·`열.gte.수`). 모르는 꼴은 던진다 — 조용히 통과시키면 틀린 조건이 초록이 된다.
// null 규칙은 SQL 그대로다: null 과의 비교는 참이 아니다(neq 도 — 그래서 "없거나 xx 가 아님" 은 is.null 을 함께 적어야 한다).
type Row = Record<string, unknown>

function term(row: Row, expr: string): boolean {
  const m = /^(\w+)\.(is|eq|neq|lt|gte)\.(.+)$/.exec(expr.trim())
  if (!m) throw new Error(`평가기가 모르는 조건: ${expr}`)
  const [, col, op, raw] = m
  const v = row[col]
  if (op === 'is') {
    if (raw !== 'null') throw new Error(`평가기가 모르는 조건: ${expr}`)
    return v === null || v === undefined
  }
  if (v === null || v === undefined) return false
  if (op === 'eq') return String(v) === raw
  if (op === 'neq') return String(v) !== raw
  return op === 'lt' ? Number(v) < Number(raw) : Number(v) >= Number(raw)
}

/** 쉼표로 이은 조건 가운데 하나라도 참인가 */
export const matchesOr = (row: Row, filters: string): boolean => filters.split(',').some(f => term(row, f))
