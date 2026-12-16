import Link from 'next/link'
import { PERIOD_OPTIONS, usageHref } from '@/lib/domain/usage'
import { t} from '@/lib/i18n/dict'

/**
 * 기간 선택 — 서버 렌더 유지를 위해 상태가 아니라 링크다.
 * 기간을 바꿔도 접속 로그의 사용자·메뉴 필터는 유지된다(usageHref 가 나머지를 보존). base 는 범위의 경로(/w/<slug>/usage).
 */
export function PeriodTabs({ base, filter }: { base: string; filter: { days: number; user?: string; menu?: string } }) {
  // 줄지 않는다(shrink-0) — 안내 글 옆에서 눌리면 칸이 서로 겹쳤다. 줄이 꺾이면 오른쪽 끝에 붙는다(ml-auto)(2026-12-17 반응형 점검)
  return (
    <div className="seg ml-auto shrink-0">
      {PERIOD_OPTIONS.map(d => (
        <Link
          key={d}
          href={usageHref(base, filter, { days: d })}
          className={`seg-item ${filter.days === d ? 'seg-item-active' : ''}`}
          aria-current={filter.days === d ? 'page' : undefined}
        >
          {t('usage.period.days').replace('{n}', String(d))}
        </Link>
      ))}
    </div>
  )
}
