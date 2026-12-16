'use client'
import Link from 'next/link'
import { X } from 'lucide-react'
import { wsHref } from '@/lib/workspace/paths'
import { useLocale } from '@/components/providers/LocaleProvider'

/** '프로젝트: {이름} ×' — × 는 쿼리를 지운 링크(워크스페이스 전체로). D53
 *  긴 프로젝트 이름은 한 줄에서 말줄임하고 전체는 title — 알약이 여러 줄로 접히거나 도구 줄을 넘지 않게(max-w-full).
 *  × 는 누르는 자리 24px(전에는 18px). 음수 여백으로 알약 높이는 그대로다(2026-12-17 반응형 점검) */
export function MinutesProjectChip({ slug, project }: { slug: string; project: { id: string; name: string } }) {
  const { t } = useLocale()
  return (
    <span title={`${t('min.projectChip.prefix')}${project.name}`} className="inline-flex max-w-full items-center gap-1 rounded-full border border-border bg-surface-subtle px-3 py-1 text-meta font-semibold text-fg-secondary">
      <span className="min-w-0 truncate">{t('min.projectChip.prefix')}{project.name}</span>
      <Link href={wsHref(slug, 'minutes')} aria-label={t('min.projectChip.clear')} className="-my-1 -mr-1.5 shrink-0 rounded-full p-[5px] hover:bg-surface-hover">
        <X className="h-3.5 w-3.5" aria-hidden />
      </Link>
    </span>
  )
}
