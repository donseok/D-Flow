'use client'

import { useState } from 'react'
import { Download } from 'lucide-react'
import { useLocale } from '@/components/providers/LocaleProvider'
import { Modal } from '@/components/ui/Modal'
import { useToast } from '@/components/ui/Toast'
import type { DictKey } from '@/lib/i18n/dict'

/** PPT 응답을 blob으로 받아 파일 저장. 실패(400 등)는 Toast로 안내(스펙 §7). */
async function downloadPpt(url: string, fallbackName: string, toast: ReturnType<typeof useToast>['toast'], t: (k: DictKey) => string) {
  const res = await fetch(url)
  if (!res.ok) {
    const err = (await res.json().catch(() => null)) as { error?: string } | null
    toast({ title: t('weekly.export.failed'), description: err?.error ?? t('weekly.export.errorStatus').replace('{status}', String(res.status)), variant: 'error' })
    return
  }
  const blob = await res.blob()
  const cd = res.headers.get('Content-Disposition') ?? ''
  const name = decodeURIComponent(cd.match(/filename\*=UTF-8''([^;]+)/)?.[1] ?? fallbackName)
  const objectUrl = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = objectUrl
  a.download = name
  a.click()
  URL.revokeObjectURL(objectUrl)
}

// 두 선택은 같은 양식을 사용한다. 선택한 주만 시트 저장을 기다리고 주 시작일을 보낸다.
export function WeeklyPptExport({ projectId, weekStart, disabled, onBeforeExport }: {
  projectId: string; weekStart: string; disabled: boolean; onBeforeExport: () => Promise<boolean>
}) {
  const { t } = useLocale()
  const { toast } = useToast()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  async function run(selected: boolean) {
    if (busy || (selected && disabled)) return
    setOpen(false)
    setBusy(true)
    try {
      if (selected && !(await onBeforeExport())) return
      const params = new URLSearchParams({ projectId, format: 'pptx' })
      if (selected) params.set('week', weekStart)
      await downloadPpt(`/api/report?${params}`, selected ? `weekly_${weekStart}.pptx` : 'weekly_report.pptx', toast, t)
    } catch {
      toast({ title: t('weekly.export.failed'), variant: 'error' })
    } finally {
      setBusy(false)
    }
  }
  return <>
    <button type="button" className="btn btn-primary" aria-haspopup="dialog" disabled={busy} onClick={() => setOpen(true)}>
      <Download className="mr-1 h-4 w-4" aria-hidden />{t('weekly.export.title')}
    </button>
    <Modal open={open} onClose={() => setOpen(false)} size="sm" title={t('weekly.export.title')}>
      <div className="flex flex-col gap-3">
        <button type="button" className="btn btn-primary" disabled={disabled || busy} onClick={() => void run(true)}>
          {t('weekly.export.selected').replace('{date}', weekStart)}
        </button>
        <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => void run(false)}>
          {t('weekly.export.current')}
        </button>
        <p className="text-xs leading-5 text-fg-secondary">{t('weekly.export.hint')}</p>
      </div>
    </Modal>
  </>
}
