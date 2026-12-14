// src/components/agents/LaneBoard.tsx
'use client'
import type { Seat, Seatmap } from '@/lib/domain/seatmap'
import type { SeatState } from '@/lib/domain/seatState'
import type { DictKey } from '@/lib/i18n/dict'
import { useLocale } from '@/components/providers/LocaleProvider'
import { Sprite } from './Sprite'
import { PhaseBadge } from './PhaseBadge'
import { ChatBubble, seatSpeech, useOfficeChatter } from './SeatSpeech'
import { SeatOpsBar, type SeatOpHandler } from './SeatOpsBar'
import { STATE_LABEL, SeatMark, seatMetaLine } from './Seat'
import { OwnerTag, ownerLabel } from './OwnerTag'
import { IconFolded, IconStale, IconWait } from './icons'
import css from './seatmap.module.css'

interface LaneDef { key: string; title: DictKey; states: readonly SeatState[]; icon: (() => React.JSX.Element) | null }

/** 처리하는 화면이므로 손대야 할 것이 먼저 온다 — 결재 대기 → 손봐야 함 → 업무 중 → 빈자리·완료. */
const LANES: readonly LaneDef[] = [
  { key: 'wait', title: 'agents.lane.wait', states: ['WAIT'], icon: IconWait },
  { key: 'attention', title: 'agents.lane.attention', states: ['BLOCKED', 'STALE', 'OFFLINE', 'REJECTED'], icon: IconStale },
  { key: 'work', title: 'agents.state.active', states: ['ACTIVE'], icon: null },
  { key: 'rest', title: 'agents.lane.rest', states: ['READY', 'DONE'], icon: IconFolded },
]

interface Entry { seat: Seat; floorName: string; zoneLabel: string }

function collect(map: Seatmap): Entry[] {
  const out: Entry[] = []
  for (const f of map.floors) for (const z of f.zones) for (const s of z.seats) {
    out.push({ seat: s, floorName: f.name, zoneLabel: `${z.code} ${z.name}` })
  }
  return out
}

const HAS_BAR: readonly SeatState[] = ['ACTIVE', 'STALE', 'REJECTED', 'BLOCKED', 'OFFLINE']
/** 말풍선 줄을 두는 카드 — 막대가 있는 좌석과, 승인을 조르는 승인 대기 좌석(2026-09-18). */
const HAS_SAY: readonly SeatState[] = [...HAS_BAR, 'WAIT']

/**
 * 카드 속 말풍선 줄 — 보고·한마디(에이전트 보기와 같은 말). 한 줄 높이를 늘 잡아 두어
 * 말할 때마다 카드 높이가 출렁이지 않게 한다. 꼬리는 왼쪽 캐릭터를 가리킨다.
 */
function LaneSpeech({ seat, nowMs }: { seat: Seat; nowMs: number }) {
  const say = seatSpeech(seat, nowMs, useOfficeChatter())
  return (
    <span className={css.cardSay} data-card-say>
      {say && <ChatBubble key={say.text} {...say} tail="left" lines={1} className="block min-w-0 max-w-full truncate" />}
    </span>
  )
}

/**
 * 상태 레인 보기 — 층·구역을 접고 상태별로 모아 세운다. 승인 대기와 손봐야 할 좌석이 한눈에 오며,
 * 평면도에는 그리지 않는 승인 완료(최근 7일) 좌석의 승인 취소·재작업 요청도 여기서 닿는다.
 */
export function LaneBoard({ map, selectedId, nowMs, busyOrderId, showFloorName, onSelect, onOp }: {
  map: Seatmap; selectedId: string | null; nowMs: number; busyOrderId: string | null
  /** 전체 스튜디오는 층이 여러 개라 카드에 층 이름을 같이 쓴다. */
  showFloorName: boolean
  onSelect: (orderId: string) => void
  onOp: SeatOpHandler
}) {
  const { t } = useLocale()
  const all = collect(map)
  return (
    <div className={css.lanes} aria-label={t('agents.lanes.aria')}>
      {LANES.map(lane => {
        const list = all.filter(e => lane.states.includes(e.seat.state))
        const Icon = lane.icon
        return (
          <section key={lane.key} className={css.lane} data-lane={lane.key} aria-label={t(lane.title)}>
            <div className={css.laneHead}>
              {Icon && <Icon />}<b>{t(lane.title)}</b><span className={css.laneN} data-lane-n={lane.key}>{list.length}</span>
            </div>
            {list.length === 0 && <p className={css.laneEmpty}>{t('common.none')}</p>}
            {list.map(({ seat, floorName, zoneLabel }) => {
              const owner = ownerLabel(seat, t)
              return (
              <div key={seat.orderId} className={css.card} data-state={seat.state}
                data-selected={seat.orderId === selectedId ? '1' : undefined} data-owner={owner?.kind}>
                <button type="button" className={css.deskPick}
                  aria-pressed={seat.orderId === selectedId}
                  aria-label={`${seat.code} ${seat.name} ${t(STATE_LABEL[seat.state])}`}
                  onClick={() => onSelect(seat.orderId)}>
                  <span className={css.cardTop}>
                    <Sprite character={seat.character} anim={seat.anim} seed={seat.agent ?? seat.orderId} />
                    <span className={css.cardText}>
                      <span className={css.cardZone}>{showFloorName ? `${floorName} · ${zoneLabel}` : zoneLabel}</span>
                      <span className={css.deskName}>{seat.code} {seat.name}</span>
                      {owner && <span className="flex min-w-0"><OwnerTag owner={owner} /></span>}
                      <span className={css.cardMeta}><PhaseBadge seat={seat} size="chip" /><span className={css.deskMeta}>{seatMetaLine(seat, nowMs, t)}</span></span>
                    </span>
                    <SeatMark state={seat.state} anim={seat.anim} />
                  </span>
                  {(HAS_SAY.includes(seat.state) || seat.waitReason?.kind === 'dependency') && <LaneSpeech seat={seat} nowMs={nowMs} />}
                  {HAS_BAR.includes(seat.state) && <span className={css.bar}><i style={{ width: `${seat.progress}%` }} /></span>}
                </button>
                <SeatOpsBar seat={seat} busy={busyOrderId === seat.orderId} onOp={onOp} />
              </div>
              )
            })}
          </section>
        )
      })}
    </div>
  )
}
