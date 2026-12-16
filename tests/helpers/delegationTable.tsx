// 위임 표를 화면(AgentHubView) 없이 그릴 때의 틀 — 화면이 쥐고 있는 것(번호·돋보기·전체 화면)의 기본값을 채운다.
import type { ComponentProps } from 'react'
import { DelegationTable } from '@/components/agent-hub/DelegationTable'
import { useProgressLens } from '@/components/wbs/useProgressLens'
import { hubOutlineNumbers } from '@/lib/domain/hubRows'

type TableProps = ComponentProps<typeof DelegationTable>
type Needed = 'rows' | 'projectId' | 'isAdmin' | 'filter' | 'onFilter' | 'nowMs' | 'onHub' | 'onChanged'

export function TableHarness(props: Pick<TableProps, Needed> & Partial<Omit<TableProps, Needed | 'lens'>>) {
  const lens = useProgressLens({ items: new Map(props.rows.map(r => [r.itemId, r])), holdEscape: false })
  return (
    <DelegationTable numbers={hubOutlineNumbers(props.rows)} initialOutline={false} initialHideDone={false}
      lensBlocked={null} fullscreen={false} onFullscreen={() => {}} {...props} lens={lens} />
  )
}
