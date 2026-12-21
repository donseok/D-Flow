'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ArrowRight, Loader2, Mail } from 'lucide-react'
import { BRAND } from '@/lib/branding'
import { BrandMark } from '@/components/ui/BrandMark'
import { useLocale } from '@/components/providers/LocaleProvider'
import { useLoginEnv } from '@/components/login/LoginEnv'
import { AuthBackdrop } from '@/components/login/AuthBackdrop'
import { AuthErrorAlert, authInput, authInputError } from '@/components/login/AuthCard'
import { LoginShowcase } from '@/components/login/LoginShowcase'
import { PasswordInput } from '@/components/login/PasswordInput'
import { recoveryFragment } from '@/lib/auth/recoveryLink'
import { safeNextPath } from '@/lib/auth/nextPath'

/* 로그인 — 의미 토큰만 쓴다(SP3b UI-1, 스펙 §4.4). 공개 화면의 브랜드는 env(BRAND_*) 그대로다.
   가시 h1 은 모든 크기에서 하나다. 문구는 사전(auth)이다. */
const MOBILE_PILLARS = ['login.feature.wbs', 'login.feature.gantt', 'login.feature.team'] as const

export default function Login() {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const passwordRef = useRef<HTMLInputElement>(null)
  const router = useRouter()
  const { t } = useLocale()
  const { mailReset, localDev } = useLoginEnv()

  // 재설정 메일의 링크가 이 화면으로 떨어진 경우(인증 서버가 돌아갈 주소를 받아들이지 않으면 기본 주소 → 미들웨어 → /login 으로 온다) —
  // 주소의 조각을 그대로 들고 새 비밀번호 화면으로 넘긴다. 조각은 서버로 가지 않으므로 브라우저에서만 볼 수 있다.
  useEffect(() => {
    const fragment = recoveryFragment(window.location.hash)
    if (fragment) router.replace(`/login/reset${fragment}`)
  }, [router])

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    setError('')
    setLoading(true)
    try {
      const { createBrowserClient } = await import('@/lib/supabase/client')
      const { error: authError } = await createBrowserClient().auth.signInWithPassword({ email, password })
      if (authError) {
        // 인증 서버에 닿지 못한 실패는 던져지지 않고 오류 값(status 0)으로 온다 — 비밀번호 오류로 안내하지 않는다
        const unreachable = authError.name === 'AuthRetryableFetchError' || authError.status === 0 || (authError.status ?? 0) >= 500
        setError(t(unreachable ? (localDev ? 'login.err.unreachableDev' : 'login.err.unreachable') : 'login.err.credentials'))
        setLoading(false)
        if (!unreachable) {
          passwordRef.current?.focus()
          passwordRef.current?.select()
        }
      } else {
        // 가려던 자리가 있으면 그리로(미들웨어가 ?next= 로 실어 보낸다) — 이 사이트 안의 경로만 받는다
        router.push(safeNextPath(new URLSearchParams(window.location.search).get('next')))
        // 클라이언트 라우터 캐시(staleTimes.dynamic 30초)에 같은 브라우저 직전 사용자의 RSC 페이로드가 남아 있을 수 있다.
        router.refresh()
      }
    } catch {
      // 로컬 DB 를 켜라는 말은 개발자에게만 뜻이 있다 — 배포 화면에서는 사용자가 할 수 있는 말만 한다
      setError(t(localDev ? 'login.err.unreachableDev' : 'login.err.unreachable'))
      setLoading(false)
    }
  }

  return (
    <div data-login className="flex min-h-dvh bg-canvas text-fg">
      {/* ── 데스크톱 좌측 브랜드·제품 쇼케이스 ── */}
      <div className="hidden relative overflow-hidden border-r border-border bg-surface-subtle lg:w-[55%] lg:items-center lg:justify-center lg:px-8 lg:py-7 xl:w-[57%] xl:px-14 [@media(min-height:50rem)]:py-10 lg:flex">
        <AuthBackdrop framed />
        <div className="relative z-10 w-full max-w-[600px]">
          <div className="flex items-center justify-between gap-4">
            <BrandMark productName={BRAND.productName} size={38} workspaceId={null} hasMark={false} withWordmark />
            <span className="inline-flex items-center gap-2 rounded-full border border-action/20 bg-action-soft px-3 py-1 text-meta font-semibold tracking-[-0.01em] text-action">
              <span className="h-1.5 w-1.5 rounded-full bg-today" aria-hidden="true" />
              {t('login.pill')}
            </span>
          </div>

          <p className="mt-5 break-keep text-[1.875rem] font-bold leading-[1.2] tracking-[-0.035em] text-fg xl:text-[2.25rem] [@media(min-height:50rem)]:mt-7">
            {BRAND.tagline}
          </p>
          <p className="mt-2.5 break-keep text-[15px] leading-[1.6] tracking-[-0.01em] text-fg-secondary xl:text-doc">
            {t('login.intro1')}
            <br />
            {t('login.intro2')}
          </p>

          <div className="mt-5 [@media(min-height:50rem)]:mt-7">
            <LoginShowcase />
          </div>
        </div>
      </div>

      {/* ── 로그인 폼 ────────────────────────────────────── */}
      {/* 가로로 든 폰(높이 30rem 이하)은 여백을 줄여 입력 칸과 로그인 버튼이 한 화면에 더 들어오게 한다 */}
      <div className="relative flex flex-1 items-center justify-center overflow-hidden px-4 py-8 sm:px-8 lg:px-10 xl:px-14 [@media(max-height:30rem)]:py-4">
        <div className="lg:hidden">
          <AuthBackdrop />
        </div>

        <div className="relative z-10 w-full max-w-[420px]">
          {/* 모바일·태블릿 브랜드 머리 */}
          <div className="mb-5 flex flex-col items-center gap-2 text-center lg:hidden [@media(max-height:30rem)]:mb-3">
            <BrandMark productName={BRAND.productName} size={36} workspaceId={null} hasMark={false} withWordmark />
            <div className="flex flex-col items-center gap-2 [@media(max-height:30rem)]:hidden">
              <p className="break-keep text-balance text-body tracking-[-0.015em] text-fg-secondary lg:hidden">{BRAND.tagline}</p>
              <div className="mt-1 flex flex-wrap items-center justify-center gap-1.5">
                {MOBILE_PILLARS.map((key) => (
                  <span
                    key={key}
                    className="rounded-full border border-border bg-surface px-2.5 py-0.5 text-meta font-medium text-fg-secondary"
                  >
                    {t(key)}
                  </span>
                ))}
              </div>
            </div>
          </div>

          {/* 2단 구조 로그인 카드 */}
          <div className="overflow-hidden rounded-(--radius-panel) border border-border bg-surface shadow-(--shadow-card)">
            <div className="p-6 sm:p-8 lg:p-9 [@media(max-height:30rem)]:p-5">
              <div className="mb-6 [@media(max-height:30rem)]:mb-4">
                <h1 className="break-keep text-[1.5rem] font-bold leading-[1.3] tracking-[-0.03em] text-fg [@media(max-height:30rem)]:text-title-sm">
                  {t('login.heading')}
                </h1>
                <p className="mt-1.5 break-keep text-body text-fg-secondary [@media(max-height:30rem)]:hidden">
                  {t('login.lead')}
                </p>
              </div>

              <form onSubmit={submit} className="space-y-5 [@media(max-height:30rem)]:space-y-3.5">
                <div>
                  <label htmlFor="email" className="mb-2 block text-[13px] font-semibold tracking-[-0.01em] text-fg">
                    {t('login.email')}
                  </label>
                  <div className="group relative">
                    <Mail
                      className={`pointer-events-none absolute left-3.5 top-1/2 h-[18px] w-[18px] -translate-y-1/2 transition-colors duration-(--motion-fast) ${
                        error ? 'text-danger group-focus-within:text-action' : 'text-fg-muted group-focus-within:text-action'
                      }`}
                      strokeWidth={1.75}
                      aria-hidden="true"
                    />
                    <input
                      id="email"
                      type="email"
                      autoComplete="email"
                      placeholder="user@example.com"
                      className={`${authInput} ${error ? authInputError : ''} pl-11 pr-4`}
                      value={email}
                      onChange={(event) => {
                        setEmail(event.target.value)
                        if (error) setError('')
                      }}
                      aria-invalid={!!error}
                      aria-describedby={error ? 'login-error' : undefined}
                      required
                    />
                  </div>
                </div>

                <div>
                  <div className="mb-2 flex items-baseline justify-between gap-2">
                    <label htmlFor="password" className="text-[13px] font-semibold tracking-[-0.01em] text-fg">
                      {t('login.password')}
                    </label>
                    {/* 메일을 보내지 않는 배포에서는 링크를 숨기고 아래 관리자 문의 안내를 유지한다 */}
                    {mailReset && (
                      <Link
                        href="/login/forgot"
                        data-forgot-link
                        className="text-meta font-medium tracking-[-0.01em] text-action transition-colors duration-(--motion-fast) hover:text-action-hover hover:underline underline-offset-4"
                      >
                        {t('login.forgotLink')}
                      </Link>
                    )}
                  </div>
                  <PasswordInput
                    ref={passwordRef}
                    id="password"
                    value={password}
                    onChange={(nextValue) => {
                      setPassword(nextValue)
                      if (error) setError('')
                    }}
                    autoComplete="current-password"
                    hasError={!!error}
                    describedBy={error ? 'login-error' : undefined}
                    disabled={loading}
                  />
                </div>

                {error && <AuthErrorAlert id="login-error" message={error} />}

                <button
                  type="submit"
                  disabled={loading}
                  aria-busy={loading || undefined}
                  className="btn btn-primary mt-1 h-12 w-full text-[15px] font-semibold tracking-[-0.015em] ring-1 ring-inset ring-action-hover/25 [@media(max-height:30rem)]:h-11"
                >
                  {loading ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                      {t('login.submitting')}
                    </>
                  ) : (
                    <>
                      {t('login.submit')}
                      <ArrowRight className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
                    </>
                  )}
                </button>
              </form>
            </div>

            <div className="border-t border-border bg-canvas/60 px-6 py-4 sm:px-8 lg:px-9 [@media(max-height:30rem)]:py-2">
              <p className="break-keep text-balance text-center text-meta leading-[1.6] text-fg-secondary">
                {t(mailReset ? 'login.helpWithMail' : 'login.helpNoMail')}
              </p>
            </div>
          </div>

          {BRAND.copyright && (
            <p className="mt-6 text-center text-meta text-fg-muted [@media(max-height:30rem)]:hidden">
              {BRAND.copyright}
            </p>
          )}
        </div>
      </div>
    </div>
  )
}
