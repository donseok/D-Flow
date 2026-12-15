import { describe, expect, it } from 'vitest'
import { connectCommand, envExample, latestSeenKey, suggestKeyName, type ConnectKeyRow } from '@/lib/domain/agentConnect'

describe('agentConnect — 내 PC 연결 패널의 순수 조립', () => {
  it('연결 명령은 서버가 킷을 주는 주소와 프로젝트를 싣는다', () => {
    expect(connectCommand('https://d.example/', 'p-1')).toBe('curl -fsSL https://d.example/api/kit/connect.sh | sh -s -- --server https://d.example --project p-1')
  })
  it('origin 끝에 / 가 여럿 붙어도 모두 뗀다', () => {
    expect(connectCommand('https://d.example///', 'p-1')).toBe('curl -fsSL https://d.example/api/kit/connect.sh | sh -s -- --server https://d.example --project p-1')
  })
  it.each([
    [[], '내 PC'],
    [['내 PC'], '내 PC 2'],
    [['내 PC', '내 PC 2', ' 내 PC 3 '], '내 PC 4'],
    [['내 PC 2'], '내 PC'],
  ] as const)('이름 %j 다음은 %s', (taken, want) => {
    expect(suggestKeyName('내 PC', taken)).toBe(want)
  })
  it('.env 예시에는 키 자리표시만 있다', () => {
    expect(envExample('https://d.example', 'p-1')).toBe('DFLOW_API_BASE=https://d.example\nDFLOW_PROJECT_ID=p-1\nDFLOW_PATS=<연결 키>')
  })
  it('.env 예시도 origin 끝의 / 를 뗀다', () => {
    expect(envExample('https://d.example/', 'p-1')).toContain('DFLOW_API_BASE=https://d.example\n')
  })
})

describe('latestSeenKey — 연결 확인 판정', () => {
  const NOW = Date.parse('2026-12-15T06:00:00Z')
  const FAR = '2027-03-01T00:00:00Z'
  const row = (over: Partial<ConnectKeyRow> = {}): ConnectKeyRow => ({
    name: 'k', project_ids: ['p-1'], revoked_at: null, expires_at: FAR, last_seen_at: '2026-12-15T05:00:00Z', ...over,
  })
  it('다른 프로젝트·폐기·만료·접속 없음 키는 세지 않는다', () => {
    const rows = [
      row({ name: '다른 프로젝트', project_ids: ['p-9'] }),
      row({ name: '폐기', revoked_at: '2026-12-14T00:00:00Z' }),
      row({ name: '만료', expires_at: '2026-12-01T00:00:00Z' }),
      row({ name: '접속 없음', last_seen_at: null }),
    ]
    expect(latestSeenKey(rows, 'p-1', null, NOW)).toBeNull()
  })
  it('project_ids 가 null(전부)인 키와 이 프로젝트를 담은 키 가운데 접속이 가장 최근인 것', () => {
    const rows = [
      row({ name: '옛 키', project_ids: null, last_seen_at: '2026-12-14T00:00:00Z' }),
      row({ name: '맥북', last_seen_at: '2026-12-15T05:00:00Z' }),
      row({ name: '중간', last_seen_at: '2026-12-15T01:00:00Z' }),
    ]
    expect(latestSeenKey(rows, 'p-1', null, NOW)).toEqual({ name: '맥북', lastSeenAt: '2026-12-15T05:00:00Z' })
  })
  it('다른 워크스페이스의 전체 프로젝트 키는 이 프로젝트에 쓸 수 없다', () => {
    const rows = [row({ name: '남의 워크스페이스', project_ids: null, workspace_id: 'w-9' })]
    expect(latestSeenKey(rows, 'p-1', 'w-1', NOW)).toBeNull()
    expect(latestSeenKey([row({ name: '같은 곳', project_ids: null, workspace_id: 'w-1' })], 'p-1', 'w-1', NOW)?.name).toBe('같은 곳')
  })
  it('읽을 수 없는 시각의 행은 접속으로 세지 않는다', () => {
    expect(latestSeenKey([row({ last_seen_at: '엉터리' })], 'p-1', null, NOW)).toBeNull()
    expect(latestSeenKey([row({ expires_at: '엉터리' })], 'p-1', null, NOW)).toBeNull()
  })
})
