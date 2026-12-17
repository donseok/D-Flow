'use client'

import { useCallback, useEffect, useRef, useState } from 'react'

interface SpeechAlternative {
  transcript: string
}
interface SpeechResult {
  readonly isFinal: boolean
  readonly length: number
  [index: number]: SpeechAlternative
}
interface SpeechResultEvent {
  readonly results: { readonly length: number; [index: number]: SpeechResult }
}
interface SpeechErrorEvent {
  readonly error: string
}
export interface SpeechRecognitionLike {
  lang: string
  interimResults: boolean
  continuous: boolean
  maxAlternatives: number
  onstart: (() => void) | null
  onresult: ((e: SpeechResultEvent) => void) | null
  onerror: ((e: SpeechErrorEvent) => void) | null
  onend: (() => void) | null
  start(): void
  stop(): void
  abort(): void
}
type SpeechRecognitionCtor = new () => SpeechRecognitionLike

export function getSpeechRecognition(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor
    webkitSpeechRecognition?: SpeechRecognitionCtor
  }
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null
}

const ERROR_TEXT: Readonly<Record<string, string>> = {
  'not-allowed': '마이크 권한이 없습니다. 브라우저 주소창의 마이크 권한을 허용하세요',
  'no-speech': '말소리를 듣지 못했습니다',
  network: '음성 인식 서버에 연결하지 못했습니다',
  'audio-capture': '마이크를 찾지 못했습니다',
}

export function speechErrorText(code: string): string {
  return ERROR_TEXT[code] ?? `음성 인식 오류: ${code}`
}

export interface UseSpeechRecognitionOptions {
  lang?: string
  onStart?: () => void
  onInterim?: (text: string) => void
  onFinal?: (text: string) => void
  onError?: (message: string, code: string) => void
  onEnd?: () => void
  silenceMs?: number
  onSilence?: () => void
}

export interface SpeechRecognitionState {
  supported: boolean
  listening: boolean
  start: () => void
  stop: () => void
  toggle: () => void
}

export function useSpeechRecognition(options: UseSpeechRecognitionOptions = {}): SpeechRecognitionState {
  const { lang = 'ko-KR', silenceMs } = options
  const cbRef = useRef(options)
  cbRef.current = options
  const recRef = useRef<SpeechRecognitionLike | null>(null)
  const stoppingRef = useRef(false)
  const [supported, setSupported] = useState(false)
  const [listening, setListening] = useState(false)

  useEffect(() => {
    setSupported(getSpeechRecognition() != null)
  }, [])

  const detach = (rec: SpeechRecognitionLike, how: 'stop' | 'abort') => {
    rec.onstart = rec.onresult = rec.onerror = rec.onend = null
    try { rec[how]() } catch { /* 이미 종료됨 */ }
  }

  const start = useCallback(() => {
    const Ctor = getSpeechRecognition()
    if (!Ctor || recRef.current) return
    const rec = new Ctor()
    rec.lang = lang
    rec.interimResults = true
    const quietMs = silenceMs && silenceMs > 0 ? silenceMs : 0
    rec.continuous = quietMs > 0
    rec.maxAlternatives = 1
    let pending = ''
    let done = false
    let failed = false
    let quiet: ReturnType<typeof setTimeout> | null = null
    const clearQuiet = () => {
      if (quiet) clearTimeout(quiet)
      quiet = null
    }
    const armQuiet = () => {
      if (!quietMs) return
      clearQuiet()
      quiet = setTimeout(() => {
        quiet = null
        if (recRef.current !== rec || stoppingRef.current) return
        cbRef.current.onSilence?.()
        stoppingRef.current = true
        try { rec.stop() } catch { /* onend 정리 */ }
      }, quietMs)
    }
    rec.onresult = e => {
      let fin = ''
      let mid = ''
      for (let i = 0; i < e.results.length; i += 1) {
        const r = e.results[i]
        const text = r[0]?.transcript ?? ''
        if (r.isFinal) fin += text
        else mid += text
      }
      const joined = (fin + mid).trim()
      if (!joined) return
      armQuiet()
      if (quietMs) {
        pending = joined
        cbRef.current.onInterim?.(joined)
        return
      }
      if (mid) {
        pending = joined
        cbRef.current.onInterim?.(joined)
      } else {
        pending = ''
        done = true
        cbRef.current.onFinal?.(joined)
      }
    }
    rec.onerror = e => {
      if (e.error === 'aborted') return
      if (e.error !== 'no-speech') failed = true
      cbRef.current.onError?.(speechErrorText(e.error), e.error)
    }
    rec.onend = () => {
      clearQuiet()
      if (recRef.current === rec) {
        recRef.current = null
        stoppingRef.current = false
      }
      rec.onstart = rec.onresult = rec.onerror = rec.onend = null
      setListening(false)
      if (!done && !failed && pending) cbRef.current.onFinal?.(pending)
      cbRef.current.onEnd?.()
    }
    recRef.current = rec
    try {
      rec.start()
    } catch (err) {
      recRef.current = null
      rec.onstart = rec.onresult = rec.onerror = rec.onend = null
      cbRef.current.onError?.(speechErrorText((err as { name?: string })?.name ?? 'start'), 'start')
      return
    }
    setListening(true)
    cbRef.current.onStart?.()
  }, [lang, silenceMs])

  const stop = useCallback(() => {
    const rec = recRef.current
    if (!rec || stoppingRef.current) return
    stoppingRef.current = true
    try {
      rec.stop()
    } catch {
      detach(rec, 'abort')
      recRef.current = null
      stoppingRef.current = false
      setListening(false)
      cbRef.current.onEnd?.()
    }
  }, [])

  const toggle = useCallback(() => (recRef.current ? stop() : start()), [start, stop])

  useEffect(() => () => {
    const rec = recRef.current
    recRef.current = null
    stoppingRef.current = false
    if (rec) detach(rec, 'abort')
  }, [])

  return { supported, listening, start, stop, toggle }
}
