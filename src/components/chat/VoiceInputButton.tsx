'use client'

import { forwardRef, useEffect, useImperativeHandle } from 'react'
import { Mic } from 'lucide-react'
import { useLocale } from '@/components/providers/LocaleProvider'
import { useSpeechRecognition } from './useSpeechRecognition'

export interface VoiceInputButtonHandle {
  stop: () => void
  toggle: () => void
}

export interface VoiceInputButtonProps {
  onInterim?: (text: string) => void
  onFinal: (text: string) => void
  onStart?: () => void
  onEnd?: () => void
  onError?: (message: string) => void
  silenceMs?: number
  onSilence?: () => void
  shortcutLabel?: string
  disabled?: boolean
}

export const VoiceInputButton = forwardRef<VoiceInputButtonHandle, VoiceInputButtonProps>(function VoiceInputButton(
  { onInterim, onFinal, onStart, onEnd, onError, silenceMs, onSilence, shortcutLabel, disabled = false },
  ref,
) {
  const { t } = useLocale()
  const voice = useSpeechRecognition({
    lang: 'ko-KR',
    silenceMs,
    onSilence,
    onInterim,
    onFinal,
    onStart,
    onEnd,
    onError: msg => onError?.(msg),
  })

  const { listening, stop, toggle } = voice
  useImperativeHandle(ref, () => ({ stop, toggle: () => !disabled && toggle() }), [stop, toggle, disabled])

  useEffect(() => {
    if (disabled && listening) stop()
  }, [disabled, listening, stop])

  if (!voice.supported) return null
  const label = t('chat.panel.voiceAria')
  const tip = `${listening ? t('chat.panel.voiceStopTip') : label}${shortcutLabel ? ` (${shortcutLabel})` : ''}`

  return (
    <button
      type="button"
      disabled={disabled}
      aria-label={label}
      aria-pressed={listening}
      title={tip}
      data-listening={listening || undefined}
      data-testid="chat-voice"
      onClick={toggle}
      className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-(--radius-control) transition disabled:opacity-40 ${
        listening
          ? 'animate-pulse bg-danger text-danger-fg'
          : 'text-fg-secondary hover:bg-surface-hover hover:text-fg'
      }`}
    >
      <Mic className="h-3.5 w-3.5" aria-hidden />
    </button>
  )
})
