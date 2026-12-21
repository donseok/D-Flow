// 메일 본문 링크의 절대 주소 — 회의 안내·변화관리 안내가 같은 규칙을 쓴다.
/** NEXT_PUBLIC_APP_URL → Vercel 운영 주소 → 없음(null). 없으면 호출부가 링크를 생략한다(상대경로 링크는 메일에서 무의미하다). */
export function resolveAppUrl(): string | null {
  const explicit = process.env.NEXT_PUBLIC_APP_URL?.trim()
  if (explicit) return explicit
  const vercel = process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim()
  return vercel ? `https://${vercel}` : null
}
