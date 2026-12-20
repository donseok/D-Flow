'use client'
import { useLocale } from '@/components/providers/LocaleProvider'
import { Skeleton } from '@/components/ui/Skeleton'

export default function Loading() {
  const { t } = useLocale()
  return (
    <div className="space-y-4 py-4" role="status" aria-label={t('pages.loading.changes')}>
      <div className="flex items-center justify-between border-b border-border pb-3">
        <Skeleton className="h-8 w-36 rounded-lg" />
        <Skeleton className="h-9 w-64 rounded-lg" />
      </div>
      {Array.from({ length: 4 }).map((_, i) => (
        <div key={i} className="space-y-2 border-b border-border py-4">
          <Skeleton className="h-5 w-1/3 rounded" />
          <Skeleton className="h-4 w-full rounded" />
          <Skeleton className="h-4 w-2/3 rounded" />
          <Skeleton className="h-3 w-48 rounded" />
        </div>
      ))}
    </div>
  )
}
