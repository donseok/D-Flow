'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { CheckCircle2, Loader2 } from 'lucide-react'
import { AuthCard, AuthErrorAlert, authLabel, authLink } from '@/components/login/AuthCard'
import { PasswordInput } from '@/components/login/PasswordInput'
import { useLocale } from '@/components/providers/LocaleProvider'
import { StatusMessage } from '@/components/ui/StatusMessage'
import { buttonClass } from '@/components/ui/buttonStyles'
import { readRecoveryLink } from '@/lib/auth/recoveryLink'
import { isValidPassword } from '@/lib/domain/accounts'
import type { DictKey } from '@/lib/i18n/dict'

type Phase = 'checking' | 'ready' | 'expired' | 'invalid' | 'done'

/**
 * 새 비밀번호 설정 — 재설정 메일의 링크가 돌아오는 화면. 링크의 결과는 주소의 조각에 있다(src/lib/auth/recoveryLink.ts).
 * ① 조각에서 재설정 토큰을 읽어 세션으로 바꾼다(setSession) ② 토큰을 주소에서 지운다 ③ 새 비밀번호를 받는다(updateUser).
 * ④ 바꾼 뒤 이 사용자의 다른 세션을 끊는다(signOut scope 'others').
 */
export default function ResetPassword() {
  const { t } = useLocale()
  const router = useRouter()
  const [phase, setPhase] = useState<Phase>('checking')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  // 다른 세션을 끊지 못했다 — 완료 화면에서 알린다(재설정 자체는 성공)
  const [othersLeft, setOthersLeft] = useState(false)
  // 개발 모드의 이중 실행에서 두 번째 실행은 이미 지운 조각을 본다 — 한 번만 읽는다
  const read = useRef(false)

  useEffect(() => {
    if (read.current) return
    read.current = true
    const link = readRecoveryLink(window.location.hash, window.location.search)
    // 토큰·오류 표지를 주소에서 지운다 — 판독은 끝났다
    window.history.replaceState(window.history.state, '', window.location.pathname)
    if (link.kind === 'error') { setPhase('expired'); return }
    if (link.kind === 'none') { setPhase('invalid'); return }
    let alive = true
    import('@/lib/supabase/client')
      .then(({ createBrowserClient }) =>
        createBrowserClient().auth.setSession({ access_token: link.accessToken, refresh_token: link.refreshToken }))
      .then(({ error: sessionError }) => { if (alive) setPhase(sessionError ? 'expired' : 'ready') })
      .catch(() => { if (alive) setPhase('expired') })
    return () => { alive = false }
  }, [])

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    if (pending) return
    setError(null)
    if (!isValidPassword(password)) { setError(t('reset.err.tooShort')); return }
    if (password !== confirm) { setError(t('reset.err.mismatch')); return }
    setPending(true)
    try {
      const { createBrowserClient } = await import('@/lib/supabase/client')
      const sb = createBrowserClient()
      const { error: updateError } = await sb.auth.updateUser({ password })
      if (!updateError) {
        try {
          const { error: signOutError } = await sb.auth.signOut({ scope: 'others' })
          if (signOutError) { console.error('[reset] 다른 세션을 끊지 못했다:', signOutError.message); setOthersLeft(true) }
        } catch (e) {
          console.error('[reset] 다른 세션을 끊지 못했다:', e instanceof Error ? e.message : String(e))
          setOthersLeft(true)
        }
        setPhase('done')
        return
      }
      // 인증 서버의 원문은 화면에 내지 않는다 — 사용자가 고칠 수 있는 것(쓸 수 없는 비밀번호)과 링크 문제만 가른다
      const code = (updateError as { code?: string }).code ?? ''
      if (code === 'same_password' || code === 'weak_password') setError(t('reset.err.rejected'))
      else if (code === 'session_not_found' || code === 'session_expired' || updateError.name === 'AuthSessionMissingError') setPhase('expired')
      else setError(t('reset.err.failed'))
    } catch {
      setError(t('reset.err.failed'))
    } finally {
      setPending(false)
    }
  }

  if (phase === 'checking') {
    return (
      <AuthCard title={t('reset.title')}>
        <div className="flex items-center gap-2.5 py-2 text-body text-fg-muted">
          <Loader2 className="h-4 w-4 shrink-0 animate-spin text-action" aria-hidden="true" />
          <p role="status">{t('reset.checking')}</p>
        </div>
      </AuthCard>
    )
  }
  if (phase === 'expired' || phase === 'invalid') {
    const key = phase === 'expired' ? 'reset.expired' : 'reset.invalid'
    return (
      <AuthCard title={t('reset.title')}>
        <div data-reset-state={phase} className="space-y-4">
          <StatusMessage kind="partial_error" title={t(`${key}Title` as DictKey)} detail={t(key as DictKey)} />
          <Link href="/login/forgot" className={`${buttonClass('primary')} h-11 w-full`}>{t('reset.requestAgain')}</Link>
          <p className="text-center text-meta">
            <Link href="/login" className={authLink}>{t('forgot.back')}</Link>
          </p>
        </div>
      </AuthCard>
    )
  }
  if (phase === 'done') {
    return (
      <AuthCard title={t('reset.title')}>
        <div data-reset-state="done" className="space-y-4">
          <div className="flex h-10 w-10 items-center justify-center rounded-full bg-success-weak text-success">
            <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
          </div>
          <p role="status" className="text-section text-fg">{t('reset.doneTitle')}</p>
          <p className="break-keep text-body text-fg-secondary">{t('reset.done')}</p>
          {othersLeft && <StatusMessage kind="partial_error" title={t('reset.othersLeftTitle')} detail={t('reset.othersLeft')} />}
          {/* 같은 브라우저의 직전 사용자 화면이 라우터 캐시에 남아 있을 수 있다 — 로그인과 같이 새로 고친다 */}
          <button type="button" className="btn btn-primary h-12 w-full text-[15px] font-semibold tracking-[-0.015em]" onClick={() => { router.push('/'); router.refresh() }}>
            {t('reset.continue')}
          </button>
        </div>
      </AuthCard>
    )
  }
  const lengthOk = isValidPassword(password)
  return (
    <AuthCard title={t('reset.title')} lead={t('reset.lead')}>
      <form onSubmit={submit} className="space-y-4" noValidate data-reset-state="ready">
        <div>
          <label htmlFor="reset-password" className={authLabel}>{t('reset.newPassword')}</label>
          <PasswordInput
            id="reset-password"
            value={password}
            onChange={(nextValue) => {
              setPassword(nextValue)
              if (error) setError(null)
            }}
            autoComplete="new-password"
            hasError={!!error}
            describedBy={error ? 'reset-error' : undefined}
            autoFocus
            disabled={pending}
          />
          <p className={`mt-1.5 inline-flex items-center gap-1.5 text-meta font-medium transition-colors duration-(--motion-fast) ${lengthOk ? 'text-success' : 'text-fg-muted'}`}>
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{t('reset.rule.minLength')}</span>
          </p>
        </div>
        <div>
          <label htmlFor="reset-confirm" className={authLabel}>{t('reset.confirmPassword')}</label>
          <PasswordInput
            id="reset-confirm"
            value={confirm}
            onChange={(nextValue) => {
              setConfirm(nextValue)
              if (error) setError(null)
            }}
            autoComplete="new-password"
            hasError={!!error}
            describedBy={error ? 'reset-error' : undefined}
            disabled={pending}
          />
        </div>
        {error && <AuthErrorAlert id="reset-error" message={error} />}
        <button type="submit" disabled={pending} aria-busy={pending || undefined} className="btn btn-primary h-12 w-full text-[15px] font-semibold tracking-[-0.015em] [@media(max-height:30rem)]:h-11">
          {pending ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              {t('reset.submitting')}
            </>
          ) : (
            t('reset.submit')
          )}
        </button>
      </form>
    </AuthCard>
  )
}
