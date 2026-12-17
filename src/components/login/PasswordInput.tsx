'use client'

import { forwardRef, useState } from 'react'
import { AlertTriangle, Eye, EyeOff, Lock } from 'lucide-react'
import { useLocale } from '@/components/providers/LocaleProvider'
import { authInput, authInputError } from '@/components/login/AuthCard'

export interface PasswordInputProps {
  id: string
  value: string
  onChange: (value: string) => void
  autoComplete: 'current-password' | 'new-password'
  placeholder?: string
  hasError?: boolean
  describedBy?: string
  required?: boolean
  autoFocus?: boolean
  disabled?: boolean
}

/**
 * 로그인·비밀번호 재설정 공용 비밀번호 입력 칸.
 * 포커스 아이콘 강조, 입력 초점·모바일 키보드를 유지하는 보기 토글, Caps Lock 실시간 알림을 제공한다.
 */
export const PasswordInput = forwardRef<HTMLInputElement, PasswordInputProps>(function PasswordInput(
  {
    id,
    value,
    onChange,
    autoComplete,
    placeholder = '••••••••',
    hasError = false,
    describedBy,
    required = true,
    autoFocus = false,
    disabled = false,
  },
  ref,
) {
  const { t } = useLocale()
  const [show, setShow] = useState(false)
  const [capsLock, setCapsLock] = useState(false)

  function handleKeyEvent(event: React.KeyboardEvent<HTMLInputElement>) {
    if (typeof event.getModifierState === 'function') {
      setCapsLock(event.getModifierState('CapsLock'))
    }
  }

  return (
    <div>
      <div className="group relative">
        <Lock
          className={`pointer-events-none absolute left-3.5 top-1/2 h-[18px] w-[18px] -translate-y-1/2 transition-colors duration-(--motion-fast) ${
            hasError ? 'text-danger group-focus-within:text-action' : 'text-fg-muted group-focus-within:text-action'
          }`}
          strokeWidth={1.75}
          aria-hidden="true"
        />
        <input
          ref={ref}
          id={id}
          type={show ? 'text' : 'password'}
          autoComplete={autoComplete}
          placeholder={placeholder}
          className={`${authInput} ${hasError ? authInputError : ''} pl-11 pr-12`}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={handleKeyEvent}
          onKeyUp={handleKeyEvent}
          onBlur={() => setCapsLock(false)}
          aria-invalid={hasError}
          aria-describedby={describedBy}
          required={required}
          autoFocus={autoFocus}
          disabled={disabled}
        />
        <button
          type="button"
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => setShow((prev) => !prev)}
          aria-label={show ? t('login.hidePassword') : t('login.showPassword')}
          aria-pressed={show}
          disabled={disabled}
          className="group/toggle absolute right-0.5 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-(--radius-control) text-fg-muted transition-colors duration-(--motion-fast) hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-focus"
        >
          <span className="flex h-8 w-8 items-center justify-center rounded-lg transition-colors duration-(--motion-fast) group-hover/toggle:bg-surface-hover">
            {show ? (
              <EyeOff className="h-[18px] w-[18px]" strokeWidth={1.75} aria-hidden="true" />
            ) : (
              <Eye className="h-[18px] w-[18px]" strokeWidth={1.75} aria-hidden="true" />
            )}
          </span>
        </button>
      </div>
      {capsLock && (
        <p
          role="status"
          className="mt-1.5 inline-flex items-center gap-1.5 rounded-md bg-warning-weak px-2.5 py-1 text-meta font-medium text-warning"
        >
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{t('login.capsLock')}</span>
        </p>
      )}
    </div>
  )
})
