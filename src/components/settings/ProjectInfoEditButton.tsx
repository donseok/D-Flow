'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Pencil } from 'lucide-react'
import { Modal } from '@/components/ui/Modal'
import { useToast } from '@/components/ui/Toast'
import { updateProject } from '@/app/actions/project'
import { isValidDateRange } from '@/lib/domain/validate'
import { PROJECT_NAME_MAX } from '@/lib/domain/project-status'
import { useLocale } from '@/components/providers/LocaleProvider'
import { dateOrderMessage } from '@/lib/i18n/dateOrder'

export function ProjectInfoEditButton({
  projectId, name, description, startDate, endDate,
}: {
  projectId: string
  name: string
  description: string | null
  startDate: string | null
  endDate: string | null
}) {
  const router = useRouter()
  const { toast } = useToast()
  const { t } = useLocale()
  const [open, setOpen] = useState(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [form, setForm] = useState({
    name, description: description ?? '', start_date: startDate ?? '', end_date: endDate ?? '',
  })

  // 열 때마다 저장된 값으로 다시 채운다 — 닫아도 입력이 남아, 다시 열어 모르고 저장하면 버린 줄 알았던 값이 들어갔다(2026-10-12 UAT PSET-04)
  const openFresh = () => {
    setForm({ name, description: description ?? '', start_date: startDate ?? '', end_date: endDate ?? '' })
    setError(null)
    setOpen(true)
  }

  const save = () => {
    setError(null)
    if (!isValidDateRange(form.start_date || null, form.end_date || null)) {
      setError(dateOrderMessage(t))
      return
    }
    // 전환(useTransition) 안에서 액션을 기다린 뒤 refresh 를 부르면 이 화면에서는 갱신이 붙지 않았다(BUG-06 — 저장은 됐는데 카드가 옛 값).
    // 액션은 그냥 기다리고, 끝난 뒤 전환 밖에서 refresh 를 던진다.
    setPending(true)
    void (async () => {
      let res: { ok: boolean; error?: string }
      try {
        res = await updateProject(projectId, {
          name: form.name,
          description: form.description,
          start_date: form.start_date || null,
          end_date: form.end_date || null,
        })
      } catch {
        res = { ok: false, error: t('settings.saveFailed') }
      } finally {
        setPending(false)
      }
      if (!res.ok) { setError(res.error ?? t('settings.saveFailed')); return }
      setOpen(false)
      toast({ title: t('settings.infoSaved'), variant: 'success' })
      router.refresh()
    })()
  }

  return (
    <>
      <button onClick={openFresh} className="btn btn-ghost h-9 px-3 text-[13px]">
        <Pencil className="h-3.5 w-3.5" />{t('common.edit')}
      </button>
      <Modal open={open} onClose={() => setOpen(false)} title={t('settings.editInfoTitle')}
        notice={error ? <p role="alert" className="text-xs font-medium text-danger">{error}</p> : undefined}
        footer={
          <>
            <button onClick={() => setOpen(false)} className="btn btn-ghost h-9 px-4">{t('common.cancel')}</button>
            <button onClick={save} disabled={pending || !form.name.trim()} className="btn btn-primary h-9 px-4">{pending ? t('settings.saving') : t('common.save')}</button>
          </>
        }>
        <div className="space-y-4">
          <label className="block">
            <span className="mb-1.5 block text-xs font-semibold text-fg-secondary">{t('settings.projectName')} *</span>
            <input value={form.name} maxLength={PROJECT_NAME_MAX} onChange={e => setForm({ ...form, name: e.target.value })} className="app-input" placeholder={t('settings.projectNamePlaceholder')} />
          </label>
          <label className="block">
            <span className="mb-1.5 block text-xs font-semibold text-fg-secondary">{t('settings.description')}</span>
            <textarea value={form.description} onChange={e => setForm({ ...form, description: e.target.value })} rows={3} className="app-textarea" placeholder={t('settings.descriptionPlaceholder')} />
          </label>
          {/* 두 날짜 칸은 한 칸이 9rem 이상일 때만 나란히 — 반반으로 고정하면 320~360 폰의 대화상자에서 날짜가 '2026. 09.' 까지만 보였다(2026-12-17 반응형 점검) */}
          <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,9rem),1fr))] gap-3">
            <label className="block"><span className="mb-1.5 block text-xs font-semibold text-fg-secondary">{t('settings.startDate')}</span><input type="date" value={form.start_date} onChange={e => setForm({ ...form, start_date: e.target.value })} className="app-input px-2 text-xs" /></label>
            <label className="block"><span className="mb-1.5 block text-xs font-semibold text-fg-secondary">{t('settings.endDate')}</span><input type="date" value={form.end_date} min={form.start_date || undefined} onChange={e => setForm({ ...form, end_date: e.target.value })} className="app-input px-2 text-xs" /></label>
          </div>
        </div>
      </Modal>
    </>
  )
}
