'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Mail, Lock, Eye, EyeOff, LogIn } from 'lucide-react'
import { createBrowserClient } from '@/lib/supabase/client'
import { BRAND } from '@/lib/branding'
import { BrandMark } from '@/components/ui/BrandMark'
import { useLocale } from '@/components/providers/LocaleProvider'
import { useLoginEnv } from '@/components/login/LoginEnv'
import { recoveryFragment } from '@/lib/auth/recoveryLink'
import { safeNextPath } from '@/lib/auth/nextPath'

/* 로그인 — 의미 토큰만 쓴다(SP3b UI-1, 스펙 §4.4). 평면 표면·단색 주 버튼, 부유 장식·방사 그라데이션 없음.
   공개 화면의 브랜드는 env(BRAND_*) 그대로다. 가시 h1 은 모든 크기에서 하나다. 문구는 사전(auth)이다. */
const FEATURES = [
  { title: 'login.feature.wbs', sub: 'login.feature.wbsSub' },
  { title: 'login.feature.gantt', sub: 'login.feature.ganttSub' },
  { title: 'login.feature.team', sub: 'login.feature.teamSub' },
] as const

const inputBase =
  'h-11 w-full rounded-(--radius-control) border border-border-input bg-surface text-base text-fg outline-none transition-[border-color] duration-(--motion-fast) placeholder:text-fg-muted focus:border-border-focus focus:ring-2 focus:ring-border-focus/25'

export default function Login() {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const router = useRouter()
  const { t } = useLocale()
  const { mailReset, localDev } = useLoginEnv()

  // 재설정 메일의 링크가 이 화면으로 떨어진 경우(인증 서버가 돌아갈 주소를 받아들이지 않으면 기본 주소 → 미들웨어 → /login 으로 온다) —
  // 주소의 조각(#…)을 그대로 들고 새 비밀번호 화면으로 넘긴다. 조각은 서버로 가지 않으므로 여기(브라우저)서만 볼 수 있다.
  useEffect(() => {
    const fragment = recoveryFragment(window.location.hash)
    if (fragment) router.replace(`/login/reset${fragment}`)
  }, [router])

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    setError('')
    setLoading(true)
    try {
      const { error: authError } = await createBrowserClient().auth.signInWithPassword({ email, password })
      if (authError) {
        // 인증 서버에 닿지 못한 실패는 던져지지 않고 오류 값(status 0)으로 온다 — 비밀번호 오류로 안내하지 않는다
        const unreachable = authError.name === 'AuthRetryableFetchError' || authError.status === 0 || (authError.status ?? 0) >= 500
        setError(t(unreachable ? (localDev ? 'login.err.unreachableDev' : 'login.err.unreachable') : 'login.err.credentials'))
        setLoading(false)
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
    <div data-login className="flex min-h-dvh bg-surface text-fg">
      <div className="hidden flex-1 items-center justify-center border-r border-border bg-canvas px-12 lg:flex">
        <div className="w-full max-w-sm py-12">
          <BrandMark productName={BRAND.productName} size={44} workspaceId={null} hasMark={false} withWordmark />
          <p className="mt-10 text-kpi text-fg">{BRAND.tagline}</p>
          <p className="mt-4 text-body text-fg-secondary">{t('login.intro1')}<br />{t('login.intro2')}</p>
          <dl className="mt-10 divide-y divide-border border-y border-border">
            {FEATURES.map(f => (
              <div key={f.title} className="flex items-center justify-between py-3">
                <dt className="text-body font-semibold">{t(f.title)}</dt>
                <dd className="text-body text-fg-secondary">{t(f.sub)}</dd>
              </div>
            ))}
          </dl>
        </div>
      </div>

      {/* ── 로그인 폼 ────────────────────────────────────── */}
      {/* 가로로 든 폰(높이 30rem 이하)은 위아래 여백을 줄여 입력 칸과 로그인 버튼이 한 화면에 더 들어오게 한다 — 화면 키보드가 아래 절반을 덮는다(2026-12-17 반응형 점검) */}
      <div className="flex flex-1 items-center justify-center px-6 py-10 [@media(max-height:30rem)]:py-6">
        <div className="w-full max-w-sm">
          <div className="mb-7 flex flex-col items-start gap-3 [@media(max-height:30rem)]:mb-5">
            <span className="lg:hidden"><BrandMark productName={BRAND.productName} size={36} workspaceId={null} hasMark={false} withWordmark /></span>
            <p className="text-body text-fg-secondary lg:hidden">{BRAND.tagline}</p>
            <h1 className="text-title">{t('login.submit')}</h1>
            <p className="text-body text-fg-secondary">{t('login.lead')}</p>
          </div>

          <div className="w-full">
            <form onSubmit={submit} className="space-y-4">
              <div>
                <label htmlFor="email" className="mb-2 block text-meta font-semibold text-fg-secondary">{t('login.email')}</label>
                <div className="relative">
                  <Mail className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-muted" aria-hidden />
                  <input
                    id="email"
                    type="email"
                    autoComplete="email"
                    placeholder="user@example.com"
                    className={`${inputBase} pl-10 pr-4`}
                    value={email}
                    onChange={event => setEmail(event.target.value)}
                    aria-invalid={!!error}
                    aria-describedby={error ? 'login-error' : undefined}
                    required
                  />
                </div>
              </div>

              <div>
                <label htmlFor="password" className="mb-2 block text-meta font-semibold text-fg-secondary">{t('login.password')}</label>
                <div className="relative">
                  <Lock className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-muted" aria-hidden />
                  <input
                    id="password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="current-password"
                    placeholder="••••••••"
                    className={`${inputBase} pl-10 pr-14`}
                    value={password}
                    onChange={event => setPassword(event.target.value)}
                    aria-invalid={!!error}
                    aria-describedby={error ? 'login-error' : undefined}
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(previous => !previous)}
                    aria-label={showPassword ? t('login.hidePassword') : t('login.showPassword')}
                    aria-pressed={showPassword}
                    className="absolute right-1 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-(--radius-control) text-fg-muted transition-colors duration-(--motion-fast) hover:bg-surface-hover hover:text-fg"
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              {error && (
                <p id="login-error" role="alert" className="text-body font-medium text-danger">{error}</p>
              )}

              <button type="submit" disabled={loading} className="btn btn-primary h-11 w-full">
                <LogIn className="h-4 w-4" aria-hidden />
                {loading ? t('login.submitting') : t('login.submit')}
              </button>

              {/* 메일을 보내지 않는 배포에서는 링크를 숨기고 지금까지의 안내(관리자에게 문의)를 그대로 둔다 */}
              {mailReset && (
                <p className="pt-1 text-center text-meta">
                  <Link href="/login/forgot" data-forgot-link className="font-semibold text-action underline underline-offset-2 hover:text-action-hover">
                    {t('login.forgotLink')}
                  </Link>
                </p>
              )}
              <p className="pt-1 text-center text-body text-fg-secondary">
                {t(mailReset ? 'login.helpWithMail' : 'login.helpNoMail')}
              </p>
            </form>
            {BRAND.copyright && <p className="mt-10 text-center text-meta text-fg-muted">{BRAND.copyright}</p>}
          </div>
        </div>
      </div>
    </div>
  )
}
