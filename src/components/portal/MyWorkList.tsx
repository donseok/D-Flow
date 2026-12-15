import { NavigationLink as Link } from '@/components/app/NavigationLink'
import type { MyWorkKind, MyWorkRow } from '@/lib/portal/myWork'
import { StatusMessage } from '@/components/ui/StatusMessage'
import { t, type DictKey } from '@/lib/i18n/dict'

export const KIND_LABEL_KEY: Record<MyWorkKind, DictKey> = { wbs: 'portalUi.kind.wbs', issue: 'portalUi.kind.issue', approval: 'portalUi.kind.approval', meeting: 'portalUi.kind.meeting' }

/** 좁은 위젯과 휴대폰 모두 제목이 한 행을 차지한다. 한 항목은 링크 하나로 탐색한다. */
export function MyWorkList({ rows, failedKinds, empty }: {
  rows: MyWorkRow[]; failedKinds: MyWorkKind[]; empty: string
}) {
  return (
    <div className="portal-work-list">
      {failedKinds.length > 0 && (
        <StatusMessage kind="partial_error" compact title={t('portalUi.work.partialFailed').replace('{kinds}', failedKinds.map((k) => t(KIND_LABEL_KEY[k])).join('·'))} />
      )}
      {rows.length === 0 ? (empty && failedKinds.length === 0 ? <StatusMessage kind="empty" compact title={empty} /> : null) : (
        <>
          <div className="work-line portal-fields" aria-hidden>
            <span>{t('portalUi.overview.kind')}</span><span>{t('portalUi.overview.task')}</span>
            <span>{t('portalUi.overview.progress')}</span><span>{t('portalUi.overview.due')}</span>
          </div>
          <ul>
            {rows.map((r) => (
              <li key={`${r.kind}:${r.id}`}>
                <Link href={r.href} className="work-line">
                  <span className="work-kind">{t(KIND_LABEL_KEY[r.kind])}</span>
                  <strong>{r.title}</strong>
                  <span className="work-project">{r.projectName}</span>
                  <span className="work-status">{r.status}</span>
                  <span className="work-date">
                    {r.due ? <time dateTime={r.due}>{r.due}</time> : t('portalUi.work.noDue')}
                    {r.overdueDays ? <b className="block text-danger">{t('portalUi.overview.late').replace('{n}', String(r.overdueDays))}</b>
                      : r.dueToday && <b className="block">{t('portalUi.summary.dueToday')}</b>}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  )
}
