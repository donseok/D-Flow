'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { forceCompleteProject } from '@/app/actions/project'
import { useLocale } from '@/components/providers/LocaleProvider'
import { Modal } from '@/components/ui/Modal'
import { useToast } from '@/components/ui/Toast'

export function ProjectCompletion({ projectId, name }: { projectId: string; name: string }) {
  const { t } = useLocale()
  const router = useRouter()
  const { toast } = useToast()
  const [open, setOpen] = useState(false)
  const [typed, setTyped] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const matches = !!typed.trim() && typed.trim() === name.trim()
  async function submit() {
    if (pending || !matches) return
    setPending(true)
    setError('')
    try {
      const result = await forceCompleteProject(projectId, typed)
      if (!result.ok) { setError(result.error); return }
      setOpen(false)
      toast({ title: t('settings.complete.success').replace('{n}', String(result.changed)), variant: 'success' })
      router.refresh()
    } catch {
      setError(t('settings.complete.unknown'))
    } finally {
      setPending(false)
    }
  }
  return <>
    <button type="button" className="btn btn-ghost" onClick={() => { setTyped(''); setError(''); setOpen(true) }}>
      {t('settings.complete.title')}
    </button>
    <Modal open={open} onClose={() => { if (!pending) setOpen(false) }} title={t('settings.complete.title')}
      footer={<>
        <button type="button" className="btn btn-ghost" disabled={pending} onClick={() => setOpen(false)}>{t('common.cancel')}</button>
        <button type="button" className="btn btn-primary" disabled={!matches || pending} onClick={submit}>
          {t(pending ? 'common.loading' : 'settings.complete.confirm')}
        </button>
      </>}>
      <div className="space-y-4 text-sm">
        <p>{t('settings.complete.description')}</p>
        <p className="text-warning">{t('settings.complete.warning')}</p>
        <label className="block break-words">{t('settings.complete.name').replace('{name}', () => name)}
          <input className="app-input mt-2 w-full" autoComplete="off" value={typed} disabled={pending} onChange={e => setTyped(e.target.value)} />
        </label>
        {error && <p role="alert" className="text-danger">{error}</p>}
      </div>
    </Modal>
  </>
}
