/** 'YYYY-MM-DD' → '12/24' — 현황판의 짧은 날짜. 값이 없으면 '—' */
export function shortDate(date: string | null): string {
  if (!date) return '—'
  const [, m, d] = date.split('-')
  return `${Number(m)}/${Number(d)}`
}
