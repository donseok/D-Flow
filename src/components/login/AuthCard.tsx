'use client'

import Link from 'next/link'
import { AlertCircle } from 'lucide-react'
import { BrandMark } from '@/components/ui/BrandMark'
import { AuthBackdrop } from '@/components/login/AuthBackdrop'
import { useLocale } from '@/components/providers/LocaleProvider'
import { BRAND } from '@/lib/branding'

/**
 * 로그인 밖의 인증 화면(재설정 메일 요청·새 비밀번호 설정)의 틀 — 가운데 카드 하나.
 * 의미 토큰만 쓰고 로그인 화면과 같은 [data-login] 토큰·배경·카드 입체감을 공유한다(스펙 §4.4).
 * 화면의 h1 은 여기 하나다(page-h1 불변식의 허용 목록).
 */
export function AuthCard({ title, lead, children }: { title: string; lead?: string; children: React.ReactNode }) {
  const { t } = useLocale()
  // 높이는 보이는 화면(dvh) 기준 — 가로로 든 폰(높이 30rem 이하)은 여백을 줄여 입력 칸과 주 버튼이 키보드 위에 들어오게 한다
  return (
    <div
      data-login
      className="relative flex min-h-dvh items-center justify-center overflow-hidden bg-canvas px-4 py-10 text-fg sm:px-6 [@media(max-height:30rem)]:py-4"
    >
      <AuthBackdrop />
      <div className="relative z-10 w-full max-w-[420px]">
        <div className="mb-6 flex justify-center [@media(max-height:30rem)]:mb-3">
          <Link
            href="/login"
            aria-label={t('auth.brandHome')}
            className="rounded-(--radius-control) p-1 transition-opacity duration-(--motion-fast) hover:opacity-85"
          >
            <BrandMark productName={BRAND.productName} size={36} workspaceId={null} hasMark={false} withWordmark />
          </Link>
        </div>
        <div className="w-full overflow-hidden rounded-(--radius-panel) border border-border bg-surface p-6 shadow-(--shadow-card) sm:p-8 [@media(max-height:30rem)]:p-4">
          <div className="mb-6 space-y-1.5 [@media(max-height:30rem)]:mb-4">
            <h1 className="text-[1.5rem] font-bold leading-[1.3] tracking-[-0.03em] text-fg break-keep text-balance [@media(max-height:30rem)]:text-title-sm">
              {title}
            </h1>
            {lead && (
              <p className="text-body text-fg-secondary break-keep text-balance [@media(max-height:30rem)]:hidden">
                {lead}
              </p>
            )}
          </div>
          {children}
        </div>
        {BRAND.copyright && (
          <p className="mt-6 text-center text-meta text-fg-muted [@media(max-height:30rem)]:hidden">
            {BRAND.copyright}
          </p>
        )}
      </div>
    </div>
  )
}

/** 인증 화면 공용 오류 배너 — role="alert" 텍스트 내용이 오류 문구 자체와 일치한다 */
export function AuthErrorAlert({ id, message }: { id?: string; message: string }) {
  return (
    <div
      id={id}
      role="alert"
      className="flex items-start gap-2.5 rounded-(--radius-control) border border-danger/25 bg-danger-weak px-3.5 py-2.5 text-[13px] font-medium leading-[1.5] text-danger break-keep"
    >
      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-danger" strokeWidth={2} aria-hidden="true" />
      <span className="min-w-0">{message}</span>
    </div>
  )
}

/** 인증 화면 입력의 공통 모양 — WCAG 3:1 경계 + 전역 :focus-visible 과 조화로운 포커스 링 + 48px 높이 */
export const authInput =
  'h-12 w-full rounded-(--radius-control) border border-border-input bg-surface text-base text-fg outline-none transition-[border-color,box-shadow] duration-(--motion-fast) placeholder:text-fg-muted hover:border-fg-muted focus:border-border-focus focus:ring-2 focus:ring-border-focus/25 sm:text-[15px] [@media(max-height:30rem)]:h-11'
export const authInputError =
  'border-danger hover:border-danger focus:border-danger focus:ring-2 focus:ring-danger/25'
export const authLabel = 'mb-2 block text-[13px] font-semibold tracking-[-0.01em] text-fg'
export const authLink =
  'font-semibold text-action transition-colors duration-(--motion-fast) hover:text-action-hover hover:underline underline-offset-4'
