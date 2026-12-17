'use client'

import { useRouter } from 'next/navigation'
import { useTransition, useState } from 'react'
import { saveUiPrefs } from '@/app/actions/preferences'
import { useLocale } from '@/components/providers/LocaleProvider'

export function AssistantModelSelect({ models, current, unavailable }: {
  models: { id: number; name: string; model: string }[]
  current: number | null
  unavailable: boolean
}) {
  const { t } = useLocale()
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const [failed, setFailed] = useState(false)

  function change(value: string) {
    setFailed(false)
    startTransition(async () => {
      const result = await saveUiPrefs({ chatModelId: value ? Number(value) : null }).catch(() => null)
      if (result?.ok) router.refresh()
      else setFailed(true)
    })
  }

  return (
    <div className="my-4 space-y-2">
      <label className="block text-sm font-semibold text-fg">
        {t('chat.panel.title')} · {t('chat.model')}
        <select
          className="mt-2 block w-full max-w-md truncate rounded-lg border border-border bg-surface px-3 py-2 text-sm"
          value={current ?? ''}
          onChange={event => change(event.target.value)}
          disabled={pending || unavailable || (!current && !models.length)}
        >
          <option value="">{t('chat.model.default')}</option>
          {current && !models.some(m => m.id === current) && (
            <option disabled value={current}>{t('chat.model.unavailable')}</option>
          )}
          {models.map(m => <option key={m.id} value={m.id}>{m.name} · {m.model}</option>)}
        </select>
      </label>
      <p className="text-xs text-fg-secondary">{t(models.length ? 'chat.model.hint' : 'chat.model.empty')}</p>
      {(failed || unavailable) && <p role="alert">{t('chat.model.error')}</p>}
    </div>
  )
}
