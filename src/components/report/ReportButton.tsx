'use client'

import dynamic from 'next/dynamic'
import { useState } from 'react'
import { FileText } from 'lucide-react'
import type { ComputedItem } from '@/lib/domain/types'
import { useLocale } from '@/components/providers/LocaleProvider'

const ReportModal = dynamic(() => import('./ReportModal').then((m) => m.ReportModal), { ssr: false })

/**
 * 대시보드 히어로의 "주간 보고서" 액션 버튼.
 * 보고서 모델은 사용자가 창을 열 때 계산한다.
 */
export function ReportButton({
  projectId,
  items,
  projectName,
  projectDescription,
  today,
  startDate,
  endDate,
  variant = 'hero',
  label,
  canGenerate,
  canExport = false,
  topLevelLabel = null,
}: {
  projectId: string
  items: ComputedItem[]
  projectName: string
  projectDescription?: string | null
  today: string
  startDate?: string | null
  endDate?: string | null
  variant?: 'hero' | 'surface'
  label?: string
  /** 모달 안 'AI 브리핑 생성' 버튼 노출 여부 = isProjectAdmin(actor, projectId). */
  canGenerate: boolean
  canExport?: boolean
  /** 1레벨 단계 이름 — 모달에 그대로 넘긴다(없으면 모달이 중립 문구) */
  topLevelLabel?: string | null
}) {
  const { t } = useLocale()
  const [open, setOpen] = useState(false)

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={
          variant === 'surface'
            // 줄바꿈 없이 한 줄 — 좁은 머리에서 눌려 '주간보/고서 요/약'처럼 쌓이고 h-10 밖으로 넘쳤다(2026-12-17 반응형 점검). 자리는 부모가 줄을 바꿔 낸다
            ? 'inline-flex h-10 shrink-0 items-center gap-2 whitespace-nowrap rounded-xl border border-border bg-surface px-4 text-sm font-semibold text-fg transition hover:bg-surface-subtle'
            // 'hero' — 히어로가 밝은 표면이 된 뒤(D13·E8)의 주 동작 버튼. 옛 흰 반투명(어두운 히어로 전제)은 흰 위에서 사라진다
            : 'btn btn-primary'
        }
      >
        <FileText className="h-4 w-4" />
        {label ?? t('reportUi.title')}
      </button>

      {open && <ReportModal
        open canExport={canExport}
        onClose={() => setOpen(false)}
        projectId={projectId}
        items={items}
        projectName={projectName}
        projectDescription={projectDescription}
        today={today}
        startDate={startDate}
        endDate={endDate}
        canGenerate={canGenerate}
        topLevelLabel={topLevelLabel}
      />}
    </>
  )
}
