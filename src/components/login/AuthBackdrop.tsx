import { useId } from 'react'

/**
 * 로그인 계열 화면 배경의 절제된 건축 격자(SVG currentColor + 의미 토큰만, 그라데이션·원색 없음).
 * 장식 전용이라 스크린 리더에서 숨긴다.
 */
export function AuthBackdrop({ framed = false }: { framed?: boolean }) {
  const patternId = useId()
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
      <svg className="h-full w-full text-border" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <pattern id={patternId} width="44" height="44" patternUnits="userSpaceOnUse">
            <path d="M 44 0 L 0 0 0 44" fill="none" stroke="currentColor" strokeWidth="1" strokeOpacity="0.6" />
            <circle cx="0" cy="0" r="1.25" fill="currentColor" fillOpacity="0.95" />
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill={`url(#${patternId})`} />
      </svg>
      {framed && (
        <div className="absolute inset-4 rounded-2xl border border-border/70" />
      )}
    </div>
  )
}
