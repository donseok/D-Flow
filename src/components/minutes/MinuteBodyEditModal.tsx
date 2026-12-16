'use client'

import { useRef, useState } from 'react'
import type { Minute } from '@/lib/domain/types'
import { MINUTE_BODY_MAX } from '@/lib/domain/minutes'
import { replaceMinuteBody } from '@/app/actions/minutes'
import { useLocale } from '@/components/providers/LocaleProvider'
import { useToast } from '@/components/ui/Toast'
import { Modal } from '@/components/ui/Modal'

export function MinuteBodyEditModal({ minute, onClose, onSaved }: {
  minute: Minute
  onClose: () => void
  onSaved: () => void
}) {
  const { t } = useLocale()
  const { toast } = useToast()
  const [body, setBody] = useState(minute.bodyMd)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const savingRef = useRef(false)
  const dirty = body !== minute.bodyMd
  const tooLong = body.length > MINUTE_BODY_MAX

  async function save() {
    if (savingRef.current || !dirty || tooLong) return
    savingRef.current = true
    setBusy(true)
    setError(null)
    try {
      const result = await replaceMinuteBody(minute.id, body)
      if (!result.ok) {
        setError(result.error ?? t('min.body.saveFailed'))
        return
      }
      toast({ title: t('min.body.saved'), variant: 'success' })
      onSaved()
    } catch (e) {
      console.error('[MinuteBodyEditModal] 본문 저장 실패:', e)
      setError(t('min.body.saveFailed'))
    } finally {
      savingRef.current = false
      setBusy(false)
    }
  }

  return (
    <Modal open title={t('min.body.edit')} size="lg" dirty={dirty && !busy}
      onClose={() => { if (!savingRef.current) onClose() }}
      notice={(error || tooLong) && <p role="alert" className="text-sm text-danger">{tooLong ? t('min.body.tooLong') : error}</p>}
      footer={<button type="button" onClick={() => void save()} disabled={busy || !dirty || tooLong}
        className="btn btn-primary">{t(busy ? 'min.body.saving' : 'min.meta.save')}</button>}>
      <p className="mb-3 text-sm text-fg-secondary">{t('min.body.hint')}</p>
      {/* app-textarea — app-input 은 높이를 입력칸 한 줄(36px)로 박아 rows 가 먹지 않았다. 마우스는 늘려 쓸 수 있어도 터치에는 늘이는 손잡이가
          없어 폰·태블릿에서는 한 줄 창으로 본문 전체를 고쳐야 했다. 높이는 18줄(약 24rem)과 화면 높이의 절반 중 작은 것 — 가로로 든 폰에서도
          대화상자 안에 든다(2026-12-17 반응형 점검) */}
      <label className="block text-sm">
        <span className="mb-1 block font-medium">{t('min.body.label')}</span>
        <textarea value={body} onChange={e => setBody(e.target.value)} disabled={busy}
          rows={18} className="app-textarea h-[min(24rem,50dvh)] min-h-32 w-full resize-y font-mono" />
      </label>
    </Modal>
  )
}
