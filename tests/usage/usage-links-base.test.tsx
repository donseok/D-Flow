// 사용 현황 필터 링크는 범위의 경로(/w/<slug>/usage)를 base 로 받는다(과제 21) — 옛 /usage 로 새면 스텁을 한 번 더 거친다
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { PeriodTabs } from '@/components/usage/PeriodTabs'

const hrefs = (html: string) => [...html.matchAll(/href="([^"]*)"/g)].map((m) => m[1].replaceAll('&amp;', '&'))

describe('사용 현황 링크 base', () => {
  it('기간 탭 — base 아래로 링크를 만든다', () => {
    const hs = hrefs(renderToString(<PeriodTabs base="/w/acme/usage" filter={{ days: 30, user: 'u1', menu: 'wbs' }} />))
    expect(hs.length).toBeGreaterThan(1)
    for (const h of hs) expect(h.startsWith('/w/acme/usage'), h).toBe(true)
    expect(hs).toContain('/w/acme/usage?days=7&user=u1&menu=wbs')
  })
})
