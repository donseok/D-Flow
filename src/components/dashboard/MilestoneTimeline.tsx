import { Flag } from 'lucide-react'
import type { MilestonePoint, MilestoneStatus } from '@/lib/domain/dashboard'
import { diffDaysCal, addDaysCal } from '@/lib/domain/dashboard'
import { SectionCard } from '@/components/ui/SectionCard'
import { fmtDate } from '@/components/wbs/shared'
import { t} from '@/lib/i18n/dict'
import { CountBadge, MiniEmpty } from './bits'
import styles from './dashboard.module.css'

const MS_TONE: Record<MilestoneStatus, string> = { done: 'fill-success', overdue: 'fill-danger', upcoming: 'fill-action' }
// 공지 점(0091)은 같은 톤의 테두리만 — WBS 점(채움)과 한눈에 갈린다.
const MS_RING: Record<MilestoneStatus, string> = { done: 'stroke-success', overdue: 'stroke-danger', upcoming: 'stroke-action' }
// 좁은 카드의 목록(아래 msList)에서 쓰는 같은 색 — 채움 점·테두리 점
const MS_DOT: Record<MilestoneStatus, string> = { done: 'bg-success', overdue: 'bg-danger', upcoming: 'bg-action' }
const MS_DOT_RING: Record<MilestoneStatus, string> = { done: 'border-success', overdue: 'border-danger', upcoming: 'border-action' }
const W = 960, PL = 24, PR = 24
const FS_NAME = 10, FS_SUB = 9, LH = 12
const MAX_LINE_W = 150, MAX_LINES = 3

/** 서버에서 실측 없이 라벨 폭을 어림한다 — 한글/CJK ≈ 1em, 그 외 ≈ 0.55em. */
const charW = (ch: string, fs: number) => (ch.charCodeAt(0) > 0x2e7f ? fs : fs * 0.55)
const textWidth = (s: string, fs: number) => Array.from(s).reduce((w, ch) => w + charW(ch, fs), 0)

/** 이름을 공백 우선으로 MAX_LINE_W 폭에 맞춰 줄바꿈. 공백 없는 긴 토큰은 강제 분할, MAX_LINES 초과분만 말줄임. */
function wrapName(name: string): string[] {
  const lines: string[] = []
  let cur = ''
  for (const word of name.split(' ')) {
    let rest = word
    while (textWidth(rest, FS_NAME) > MAX_LINE_W) {
      if (cur) { lines.push(cur); cur = '' }
      let i = 1
      while (i < rest.length && textWidth(rest.slice(0, i + 1), FS_NAME) <= MAX_LINE_W) i++
      lines.push(rest.slice(0, i))
      rest = rest.slice(i)
    }
    if (!rest) continue
    const cand = cur ? `${cur} ${rest}` : rest
    if (textWidth(cand, FS_NAME) <= MAX_LINE_W) cur = cand
    else { lines.push(cur); cur = rest }
  }
  if (cur) lines.push(cur)
  if (lines.length > MAX_LINES) {
    const kept = lines.slice(0, MAX_LINES)
    kept[MAX_LINES - 1] = `${kept[MAX_LINES - 1]}…`
    return kept
  }
  return lines
}

/** 프로젝트 시간축 위 마일스톤 여정 — 완료/기한경과/예정을 한 줄에. 라벨은 위/아래 교차 배치.
 *  이름은 줄바꿈으로 전부 표시하고, 라벨 중심을 어림 폭 기준으로 안쪽에 클램프해 가장자리 잘림을 막는다.
 *  높이는 위/아래 최대 줄 수에 맞춰 동적으로 계산한다. */
export async function MilestoneTimeline({ points, startDate, endDate, today }: {
  points: MilestonePoint[]; startDate: string | null; endDate: string | null; today: string
}) {
  const tr = t

  if (points.length === 0) {
    return (
      <SectionCard title={tr('dash.ms.title')} icon={Flag}>
        <MiniEmpty text={tr('dash.ms.empty')} />
      </SectionCard>
    )
  }

  let axisStart = startDate ?? points[0].date
  let axisEnd = endDate ?? points[points.length - 1].date
  if (axisStart >= axisEnd) { axisStart = addDaysCal(axisStart, -14); axisEnd = addDaysCal(axisEnd, 14) }
  const total = diffDaysCal(axisStart, axisEnd)
  const x = (d: string) => PL + (Math.min(total, Math.max(0, diffDaysCal(axisStart, d))) / total) * (W - PL - PR)
  const clampX = (cx: number, halfW: number) => Math.min(Math.max(cx, halfW + 2), W - halfW - 2)
  const todayIn = today >= axisStart && today <= axisEnd

  const wrapped = points.map(p => wrapName(p.name))
  const subs = points.map(p =>
    p.status === 'upcoming' ? `${fmtDate(p.date)} · D-${p.dday}`
    : p.status === 'overdue' ? `${fmtDate(p.date)} · ${tr('dash.ms.overdueBadge')}`
    : fmtDate(p.date))
  const maxAbove = wrapped.reduce((m, l, i) => (i % 2 === 0 ? Math.max(m, l.length) : m), 0)
  const maxBelow = wrapped.reduce((m, l, i) => (i % 2 === 1 ? Math.max(m, l.length) : m), 0)

  // 라벨 중심 x 사전 계산 — 가장자리 클램프 후, 같은 쪽 직전 라벨과 겹치면 오른쪽으로 민다
  // (points 는 날짜 오름차순이므로 좌→우 스윕). 오른쪽 끝에서는 경계가 우선이라 극단적 밀집에선 겹침이 남을 수 있다.
  const GAP = 8
  const lastRight = { above: -Infinity, below: -Infinity }
  const labelX = points.map((p, i) => {
    const halfW = Math.max(...wrapped[i].map(l => textWidth(l, FS_NAME)), textWidth(subs[i], FS_SUB)) / 2
    const side = i % 2 === 0 ? 'above' as const : 'below' as const
    const lx = clampX(Math.max(x(p.date), lastRight[side] + GAP + halfW), halfW)
    lastRight[side] = lx + halfW
    return lx
  })

  // 세로 배치: [오늘 라벨][위 이름 블록][위 날짜행] BASE(축) [아래 이름 블록][아래 날짜행]
  const TOP = todayIn ? 20 : 8
  const BASE = TOP + (maxAbove ? 36 + LH * (maxAbove - 1) : 20)
  const H = BASE + (maxBelow ? 45 + LH * (maxBelow - 1) : 20)
  const todayLabelX = todayIn ? clampX(x(today), textWidth(fmtDate(today), FS_SUB) / 2) : 0
  // 좁은 카드의 목록에서 '오늘' 줄이 들어갈 자리 — 오늘 뒤의 첫 마일스톤 앞(모두 지났으면 끝)
  const todayAt = todayIn ? (() => { const i = points.findIndex(p => p.date > today); return i === -1 ? points.length : i })() : -1
  const todayRow = (
    <li key="today" className="flex items-center gap-2 py-1 text-meta font-semibold text-danger">
      <span aria-hidden className="h-0 flex-1 border-t border-dashed border-danger/60" />
      {tr('dash.ms.today')} {fmtDate(today)}
      <span aria-hidden className="h-0 flex-1 border-t border-dashed border-danger/60" />
    </li>
  )

  return (
    <SectionCard title={tr('dash.ms.title')} icon={Flag}
      actions={<CountBadge n={points.length} unit={tr('dash.unitCount')} />}
    >
      {/* 좁은 카드(휴대폰 등)에서는 viewBox 960 의 그림이 1/4 로 줄어 이름이 2~3px 로 그려진다 — 그때는 같은 내용(이름·날짜·상태·오늘)을
          목록으로 보인다. 어느 쪽을 보일지는 카드 폭이 정한다(dashboard.module.css msBox — 2026-12-17 반응형 점검) */}
      <div className={styles.msBox}>
      <ol className={`${styles.msList} divide-y divide-border/70`} aria-label={tr('dash.ms.title')}>
        {points.flatMap((p, i) => {
          const row = (
            <li key={p.id} className="flex items-start gap-2.5 py-2">
              <span aria-hidden className={`mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full ${p.kind === 'announcement' ? `border-2 bg-surface ${MS_DOT_RING[p.status]}` : MS_DOT[p.status]}`} />
              <div className="min-w-0 flex-1">
                <div className="break-words text-sm font-medium text-fg">
                  {p.name}
                  {p.kind === 'announcement' && <span className="ml-1.5 text-meta font-normal text-fg-muted">{tr('dash.ms.announcement')}</span>}
                </div>
                <div className={`mt-0.5 text-meta tabular-nums ${p.status === 'overdue' ? 'text-danger' : 'text-fg-muted'}`}>{subs[i]}</div>
              </div>
            </li>
          )
          return i === todayAt ? [todayRow, row] : [row]
        })}
        {todayAt === points.length && todayRow}
      </ol>
      <svg viewBox={`0 0 ${W} ${H}`} className={`${styles.msSvg} h-auto w-full`} role="img" aria-label={tr('dash.ms.title')}>
        <line x1={PL} x2={W - PR} y1={BASE} y2={BASE} className="stroke-border" strokeWidth={2} />
        {points.map((p, i) => {
          const lines = wrapped[i]
          const sub = subs[i]
          const above = i % 2 === 0
          const lx = labelX[i]
          // 위쪽은 날짜행(BASE-14) 위로 이름 줄을 아래→위로 쌓고, 아래쪽은 이름 줄 아래에 날짜행을 둔다.
          const nameY = (j: number) => (above ? BASE - 26 - LH * (lines.length - 1 - j) : BASE + 24 + LH * j)
          const dateY = above ? BASE - 14 : BASE + 24 + LH * (lines.length - 1) + 13
          return (
            <g key={p.id}>
              {p.kind === 'announcement' ? (
                <circle cx={x(p.date)} cy={BASE} r={4.5} strokeWidth={2} className={`fill-surface ${MS_RING[p.status]}`}>
                  <title>{`${p.name} · ${fmtDate(p.date)} · ${tr('dash.ms.announcement')}`}</title>
                </circle>
              ) : (
                <circle cx={x(p.date)} cy={BASE} r={5} className={MS_TONE[p.status]}>
                  <title>{`${p.name} · ${fmtDate(p.date)}`}</title>
                </circle>
              )}
              {lines.map((line, j) => (
                <text key={j} x={lx} y={nameY(j)} textAnchor="middle" fontSize={FS_NAME} className="fill-fg font-medium">{line}</text>
              ))}
              <text x={lx} y={dateY} textAnchor="middle" fontSize={FS_SUB}
                className={p.status === 'overdue' ? 'fill-danger' : 'fill-fg-muted'}>
                {sub}
              </text>
            </g>
          )
        })}
        {todayIn && (
          <g>
            <line x1={x(today)} x2={x(today)} y1={TOP - 2} y2={H - 6} className="stroke-danger" strokeWidth={1} strokeDasharray="2 3" />
            <text x={todayLabelX} y={12} textAnchor="middle" fontSize={FS_SUB} className="fill-fg-muted">{fmtDate(today)}</text>
            <circle cx={x(today)} cy={BASE} r={5} className="fill-danger">
              <title>{`${tr('dash.ms.today')} · ${fmtDate(today)}`}</title>
            </circle>
          </g>
        )}
      </svg>
      </div>
    </SectionCard>
  )
}
