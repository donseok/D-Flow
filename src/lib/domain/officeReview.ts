/** 입력값에서 확인할 수 있는 문제만 제안한다. 승인 및 착수 판정과 독립적이다. */
type SpecInput = {
  spec: string | null; acceptance: string[]; externalRef: string | null; depends: string[]
  unresolvedDepends?: readonly string[]
}
export function reviewWorkSpec(input: SpecInput) {
  const findings: { key: 'body' | 'criteria' | 'repeated' | 'self' | 'dependency' | 'unresolved' | 'placeholder' | 'optimal'; source?: string }[] = []
  const body = input.spec?.trim() ?? ''
  const criteria = input.acceptance.map(s => s.trim()).filter(Boolean)
  if (!body) findings.push({ key: 'body' })
  if (!criteria.length) findings.push({ key: 'criteria' })
  const repeated = (items: string[]) => {
    const seen = new Set<string>()
    return items.find(s => {
      if (seen.has(s)) return true
      seen.add(s)
      return false
    })
  }
  const duplicate = repeated(criteria)
  if (duplicate) findings.push({ key: 'repeated', source: duplicate })
  const dep = repeated(input.depends)
  if (dep) findings.push({ key: 'dependency', source: dep })
  if (input.externalRef && input.depends.includes(input.externalRef)) findings.push({ key: 'self', source: input.externalRef })
  const missing = [...new Set((input.unresolvedDepends ?? []).map(s => s.trim()).filter(s => s && s !== input.externalRef))]
  if (missing.length) findings.push({ key: 'unresolved', source: missing.join(', ') })
  const lines = [...body.split('\n'), ...criteria]
  // '미정' 은 낱말이 거기서 끝나거나 조사·서술어(이다·임·인·으로·일·입니다)가 붙을 때만 미확정으로 본다 —
  // 미정산·미정리·미정렬·미정의(定義) 같은 다른 낱말의 앞머리는 뺀다.
  const pending = lines.find(s => /\b(?:TBD|TODO|FIXME)\b|추후\s*결정|미정(?=$|[^가-힣]|[이임인으일입])/i.test(s))
  if (pending) findings.push({ key: 'placeholder', source: pending })
  const greedy = lines.find(s => /그리디|탐욕(?:적|\s*알고리즘)|\bgreedy\b/i.test(s))
  const guarantee = lines.find(s => /최소\s*(?:송금|횟수|비용|경로)|최적해|최적\s*보장|global optimum/i.test(s))
  if (greedy && guarantee) findings.push({ key: 'optimal', source: [...new Set([greedy, guarantee])].join(' / ') })
  return findings
}
