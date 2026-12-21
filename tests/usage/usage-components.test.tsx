import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
vi.mock('@/components/providers/LocaleProvider', async () => (await import('../helpers/locale-mock')).koLocale())
import { UsageTrendChart } from '@/components/usage/UsageTrendChart'
import { MenuRankingCard } from '@/components/usage/MenuRankingCard'
import { UsageUserTable } from '@/components/usage/UsageUserTable'
import type { UsageUserRow } from '@/lib/domain/usage'

describe('UsageTrendChart', () => {
  it('활동이 없으면 빈 안내를 보여준다', () => {
    const html = renderToStaticMarkup(
      <UsageTrendChart series={[{ d: '2026-12-20', activeUsers: 0, events: 0 }]} />,
    )
    expect(html).toContain('수집 시작 이후 데이터가 쌓입니다.')
    expect(html).not.toContain('일평균')
  })

  it('활동이 있으면 일평균·최고 요약과 곡선·영역 경로를 그린다', () => {
    const html = renderToStaticMarkup(
      <UsageTrendChart
        series={[
          { d: '2026-12-18', activeUsers: 2, events: 10 },
          { d: '2026-12-19', activeUsers: 6, events: 34 },
          { d: '2026-12-20', activeUsers: 4, events: 21 },
        ]}
      />,
    )
    expect(html).toContain('일평균 4명')
    expect(html).toContain('최고 6명')
    expect(html).toContain('<linearGradient')
    expect(html).toContain('2026-12-18')
    expect(html).toContain('2026-12-20')
  })
})

describe('MenuRankingCard', () => {
  it('총 조회수와 순위 목록을 표시하고 8개를 넘으면 펼치기 버튼을 둔다', () => {
    const ranks = [
      'ws-home', 'my-work', 'dashboard', 'wbs', 'kanban',
      'meetings', 'weekly', 'issues', 'wiki', 'minutes',
    ].map((menuKey, i) => ({ menuKey, events: (10 - i) * 10, activeUsers: 10 - i }))

    const html = renderToStaticMarkup(<MenuRankingCard ranks={ranks} />)
    expect(html).toContain('총 550회')
    expect(html).toContain('전체 10개 보기')
    expect(html).toContain('100회')
    expect(html).toContain('10명')
  })
})

describe('UsageUserTable — 필터·검색·정렬 UI', () => {
  const rows: UsageUserRow[] = [
    {
      id: 'u1', email: 'a@example.com', name: '김철수', teamCode: 'PMO', teamLabel: 'PMO', role: 'admin',
      createdAt: '2026-01-01T00:00:00Z', lastSignInAt: '2026-12-20T00:00:00Z', events: 25, activeDays: 5, lastActivityAt: '2026-12-20T03:00:00Z',
    },
    {
      id: 'u2', email: 'b@example.com', name: '이영희', teamCode: 'QA', teamLabel: '품질', role: 'member',
      createdAt: '2026-01-02T00:00:00Z', lastSignInAt: null, events: 0, activeDays: 0, lastActivityAt: null,
    },
  ]

  it('활성/전체 비율 배지, 활동 상태 필터, 검색창, 정렬 헤더를 렌더링한다', () => {
    const html = renderToStaticMarkup(<UsageUserTable rows={rows} days={30} timeZone="Asia/Seoul" />)
    expect(html).toContain('활성 1 / 2명')
    expect(html).toContain('전체')
    expect(html).toContain('활성')
    expect(html).toContain('미활동')
    expect(html).toContain('이름·이메일·팀 검색')
    expect(html).toContain('aria-sort="descending"')
  })
})
