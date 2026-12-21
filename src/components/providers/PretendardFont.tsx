'use client'

import { useEffect } from 'react'

export const PRETENDARD_CSS_HREF =
  'https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.min.css'

/**
 * 외부 CDN 폰트 스타일시트가 첫 페인트(FCP)를 막지 않도록 비동기 부착한다.
 * <head> 의 preload 가 병렬 다운로드를 먼저 시작하고, 수화 직후 stylesheet 링크를 연결한다(인라인 이벤트 핸들러 없이 엄격 CSP 준수).
 */
export function PretendardFont() {
  useEffect(() => {
    if (document.querySelector(`link[rel="stylesheet"][href="${PRETENDARD_CSS_HREF}"]`)) return
    const link = document.createElement('link')
    link.rel = 'stylesheet'
    link.href = PRETENDARD_CSS_HREF
    document.head.appendChild(link)
  }, [])
  return null
}
