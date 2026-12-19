'use client'

import { useEffect, useRef } from 'react'
import { GitCompareArrows, RefreshCw } from 'lucide-react'
import type { CellAddr } from '@/lib/domain/sheetSelection'
import { useLocale } from '@/components/providers/LocaleProvider'
import { WEEKLY_CELL_MAX } from '@/lib/domain/weeklySheet'
import { CELL_PEERS_MAX, presenceColor, presenceStyle, type PresencePeer } from '@/lib/domain/sheetPresence'

/** editing = 저장 전 초안(배지 없음), conflict = 다른 사람이 먼저 바꿔 쓰지 않았다(비교 대기 — SPU1) */
export type CellStatus = 'editing' | 'saving' | 'saved' | 'error' | 'conflict'
/** 배치 변이 중 활성 셀에 뜨는 집계 칩(§5) — 개별 배지 대신 하나만. */
export interface BatchChip { phase: 'saving' | 'saved' | 'error'; count: number }

export interface SheetCellProps {
  addr: CellAddr
  value: string
  ariaLabel: string
  status?: CellStatus
  isActive: boolean
  editing: boolean // isActive && 편집 모드
  // L2 실선 외곽(선택 범위) — 다중 선택 시 가장자리별.
  showBorder: boolean
  edgeTop: boolean; edgeRight: boolean; edgeBottom: boolean; edgeLeft: boolean
  // L2 점선 외곽(채우기 드래그 미리보기).
  showFillBorder: boolean
  fillTop: boolean; fillRight: boolean; fillBottom: boolean; fillLeft: boolean
  showFillHandle: boolean
  /** 조회 전용 — 네이티브 입력·붙여넣기·IME 조합을 DOM 단계에서 차단(선택·복사는 유지). */
  readOnly: boolean
  batchActive: boolean // true면 per-cell 배지 억제(활성 셀 칩만 노출)
  chip: BatchChip | null // 활성 셀에만 전달
  peers: PresencePeer[] | null // 이 셀에 있는 타 사용자(프레즌스) — 없으면 null
  register: (key: string, el: HTMLTextAreaElement | null) => void
  onChange: (v: string) => void
  onBlur: (e: React.FocusEvent) => void
  onRetry: () => void // per-cell 단건 재시도
  onCompare: () => void // 충돌 비교 열기
  onChipRetry: () => void // 배치 재시도
  onMouseDown: (e: React.MouseEvent) => void
  onMouseEnter: () => void
  onFocus: () => void
  onDoubleClick: () => void
  onKeyDown: (e: React.KeyboardEvent<HTMLTextAreaElement>) => void
  onCopy: (e: React.ClipboardEvent) => void
  onCut: (e: React.ClipboardEvent) => void
  onPaste: (e: React.ClipboardEvent) => void
  onCompositionStart: () => void
  onCompositionEnd: () => void
  onFillHandleMouseDown: (e: React.MouseEvent) => void
}

/** 입력창 높이를 내용에 맞춘다.
 *  min-h-full 스트레치 상태로 재면 scrollHeight가 늘어난 높이로 측정돼 내용이 줄어도 행이 영영 안 줄어든다.
 *  측정 동안만 min-height를 풀어 순수 내용 높이를 얻고, 복원해 셀 전체 채움(스트레치)은 CSS에 맡긴다. */
function fitHeight(el: HTMLTextAreaElement) {
  el.style.minHeight = '0'
  el.style.height = 'auto'
  el.style.height = `${el.scrollHeight}px`
  el.style.minHeight = ''
}

export function SheetCell(p: SheetCellProps) {
  const { t } = useLocale()
  const ref = useRef<HTMLTextAreaElement>(null)
  const k = `${p.addr.rowId}:${p.addr.col}`
  const { register } = p

  useEffect(() => { // 활성 셀 포커스 관리를 위해 부모 맵에 DOM 등록/해제
    register(k, ref.current)
    return () => register(k, null)
  }, [k, register])

  useEffect(() => { // 자동 높이(회귀 #7 — rows 값 변화를 그대로 추종)
    const el = ref.current
    if (el) fitHeight(el)
  }, [p.value])

  // 칸 폭이 바뀌면(창 크기·사이드바·우측 레일 — 표는 폭을 % 로 나눈다) 같은 값도 줄바꿈이 달라진다. 값이 바뀔 때만 재면
  // 좁아진 칸에서는 글이 잘려 칸 안 스크롤이 생기고, 넓어진 칸에는 빈 줄이 남았다(2026-12-17 반응형 점검).
  // 높이 변화(위에서 맞춘 것)로도 관찰이 불리므로 폭이 달라졌을 때만 다시 잰다 — 끝없이 돌지 않게.
  useEffect(() => {
    const el = ref.current
    if (!el || typeof ResizeObserver === 'undefined') return
    let lastW = el.clientWidth
    const ro = new ResizeObserver(() => {
      if (el.clientWidth === lastW) return
      lastW = el.clientWidth
      fitHeight(el)
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  return (
    // min-h-24: 빈 행 최소 높이 바닥. h-full+내부 min-h-full로 입력창이 셀 전체를 채워
    // 포커스 링이 셀을 통째로 감싸고, 셀 아래 빈 영역 클릭도 곧바로 입력이 된다.
    // data-guide: 따라하기 표지 — 쓸 수 있는 칸에만(조회 전용 칸은 짚지 않는다)
    <div className="relative h-full min-h-24" data-guide={p.readOnly ? undefined : 'weekly.cell.body'} onMouseDown={p.onMouseDown} onMouseEnter={p.onMouseEnter} onDoubleClick={p.onDoubleClick}>
      {/* 배경(L0)은 <td>가 담당 → textarea는 bg-transparent라 틴트가 비쳐 보임(§0). */}
      <textarea
        ref={ref} value={p.value} rows={3} aria-label={p.ariaLabel} data-sheet-cell="1"
        readOnly={p.readOnly} maxLength={WEEKLY_CELL_MAX}
        style={{ caretColor: p.editing && !p.readOnly ? 'var(--color-fg)' : 'transparent' }}
        className={`block min-h-full w-full resize-none select-text rounded-none border-0 bg-transparent p-2 text-body text-fg outline-none focus:relative focus:z-10 focus:outline focus:outline-2 focus:-outline-offset-1 focus:outline-border-focus ${p.editing ? 'cursor-text' : 'cursor-cell'} ${p.editing ? 'shadow-md' : ''}`}
        onChange={e => p.onChange(e.target.value)}
        onBlur={p.onBlur}
        onFocus={p.onFocus}
        onKeyDown={p.onKeyDown}
        onCopy={p.onCopy}
        onCut={p.onCut}
        onPaste={p.onPaste}
        onCompositionStart={p.onCompositionStart}
        onCompositionEnd={p.onCompositionEnd}
      />
      {p.showBorder && (
        <div className="pointer-events-none absolute inset-0 z-20 border-solid border-border-focus"
          style={{ borderTopWidth: p.edgeTop ? 2 : 0, borderRightWidth: p.edgeRight ? 2 : 0, borderBottomWidth: p.edgeBottom ? 2 : 0, borderLeftWidth: p.edgeLeft ? 2 : 0 }} />
      )}
      {p.showFillBorder && (
        <div className="pointer-events-none absolute inset-0 z-20 border-dashed border-border-focus"
          style={{ borderTopWidth: p.fillTop ? 2 : 0, borderRightWidth: p.fillRight ? 2 : 0, borderBottomWidth: p.fillBottom ? 2 : 0, borderLeftWidth: p.fillLeft ? 2 : 0 }} />
      )}
      {/* 프레즌스 — 타 사용자 위치 링(이름 가나다순 첫 사용자 색) + 셀 상단에 이름 칩(구글시트 룩).
          peers 는 buildPresenceMap 이 가나다순으로 정렬해 준다 — 도착 순서가 아니므로
          이름이 앞서는 사람이 같은 셀에 들어오면 링 색이 바뀐다(대신 보는 사람마다 같은 색).
          z-10: 자기 선택 외곽선(z-20)·배지(z-30)보다 아래, 클릭/타이핑엔 무간섭. */}
      {p.peers && p.peers.length > 0 && (
        <>
          <div className="pointer-events-none absolute inset-0 z-10 border-2"
            style={{ borderColor: presenceColor(p.peers[0].userId) }} />
          <span className="pointer-events-none absolute left-0 top-0 z-30 flex max-w-full -translate-y-1/2 gap-0.5">
            {p.peers.slice(0, CELL_PEERS_MAX).map(peer => (
              <span key={peer.connKey}
                className="truncate rounded-sm px-1 text-xs font-bold leading-4"
                style={presenceStyle(peer.userId)}
                title={peer.editing ? t('weekly.cell.peerEditing').replace('{name}', () => peer.name) : peer.name}>
                {peer.name}{peer.editing ? ' ✎' : ''}
              </span>
            ))}
            {p.peers.length > CELL_PEERS_MAX && (
              <span className="rounded-sm bg-neutral-weak px-1 text-xs font-bold leading-4 text-neutral">
                +{p.peers.length - CELL_PEERS_MAX}
              </span>
            )}
          </span>
        </>
      )}
      {p.showFillHandle && (
        <div
          className="absolute bottom-0 right-0 z-30 hidden translate-x-1/2 translate-y-1/2 cursor-crosshair p-1 [@media(pointer:fine)]:block"
          onMouseDown={p.onFillHandleMouseDown}
          aria-hidden
        >
          <div className="h-1.5 w-1.5 border border-surface bg-border-focus" />
        </div>
      )}
      <span className="absolute right-1 top-0.5 z-30 text-xs">
        {p.chip ? (
          p.chip.phase === 'saving' ? <span className="text-fg-muted">{t('weekly.cell.batchSaving').replace('{n}', String(p.chip.count))}</span>
            : p.chip.phase === 'saved' ? <span className="text-success">{t('weekly.cell.saved')}</span>
              : <button className="flex items-center gap-0.5 text-danger" onClick={p.onChipRetry} title={t('weekly.cell.saveAgain')}><RefreshCw className="h-3 w-3" />{t('weekly.cell.batchFailed').replace('{n}', String(p.chip.count))}</button>
        ) : (!p.batchActive && (
          <>
            {p.status === 'saving' && <span className="text-fg-muted">{t('weekly.cell.saving')}</span>}
            {p.status === 'saved' && <span className="text-success">{t('weekly.cell.saved')}</span>}
            {p.status === 'error' && (
              <button className="flex items-center gap-0.5 text-danger" onClick={p.onRetry} title={t('weekly.cell.saveAgain')}><RefreshCw className="h-3 w-3" />{t('weekly.cell.retry')}</button>
            )}
          </>
        ))}
        {/* 충돌은 배치 칩에 가리지 않는다 — 저장되지 않은 채 남은 입력이라 항상 보인다 */}
        {p.status === 'conflict' && (
          <button data-cell-conflict className="flex items-center gap-0.5 font-medium text-warning" onClick={p.onCompare} title={t('weekly.cell.conflictTitle')}>
            <GitCompareArrows className="h-3 w-3" aria-hidden />{t('weekly.cell.conflict')}
          </button>
        )}
      </span>
    </div>
  )
}
