'use client'
// 워크스페이스 설정의 그림 — 편집 중인(저장 전) 값을 그린다. 초대 가능 여부는 초대를 실제로 막는 함수(isAllowedInviteDomain)가 정한다.
import { Mail } from 'lucide-react'
import { useLocale } from '@/components/providers/LocaleProvider'
import { ANY_DOMAIN, isAllowedInviteDomain } from '@/lib/domain/invites'
import { fill } from '@/lib/i18n/translate'
import { parseAllowedDomainsSetting } from '@/lib/settings/defs/workspace'
import { Cell, PictureFrame } from './PictureFrame'

export function MailFromPicture({ fromName, productName }: { fromName: string; productName: string }) {
  const { t } = useLocale()
  const own = fromName.trim(), name = own || productName.trim()
  const caption = !name ? t('settings.help.pic.mailFrom.none') : fill(t(own ? 'settings.help.pic.mailFrom.own' : 'settings.help.pic.mailFrom.product'), { name })
  return (
    <PictureFrame caption={caption}>
      <div className="flex items-center gap-2 rounded-sm border border-border p-2">
        <Mail className="size-4 shrink-0 text-action" />
        <div className="min-w-0 flex-1 space-y-1.5">
          <span className="block truncate text-xs font-semibold text-fg">{name || '…'}</span>
          <span className="block h-2 w-2/3 rounded-full bg-border" />
        </div>
      </div>
    </PictureFrame>
  )
}

/** 보기 주소의 도메인 — 예시 전용으로 예약된 이름이라 실제 회사와 겹치지 않는다 */
const SAMPLE_HOSTS = ['example.net', 'example.org', 'example.com'] as const
/** domains = 저장할 모양의 목록(빈 줄을 뺀 줄들) */
export function InviteDomainsPicture({ domains }: { domains: readonly string[] }) {
  const { t } = useLocale()
  const parsed = parseAllowedDomainsSetting([...domains])
  if (!parsed.ok) return <PictureFrame caption={t('settings.help.pic.invite.invalid')}><Cell tone="off">?</Cell></PictureFrame>
  const any = parsed.value[0] === ANY_DOMAIN
  const allowed = (host: string) => isAllowedInviteDomain(`kim@${host}`, parsed.value)
  const others = any ? SAMPLE_HOSTS : SAMPLE_HOSTS.filter((h) => !allowed(h))
  const first = parsed.value.length > 0 && !any ? domains[0].trim().replace(/^@/, '').toLowerCase() : null
  // 적은 도메인 하나와 적지 않은 도메인 하나를 나란히 — 예약된 이름 셋을 모두 적었으면 적은 것만 남는다
  const emails = first ? [`kim@${first}`, ...others.slice(0, 1).map((h) => `lee@${h}`)] : others.slice(0, 2).map((h, i) => `${i ? 'lee' : 'kim'}@${h}`)
  return (
    <PictureFrame caption={t(any ? 'settings.help.pic.invite.any' : first ? 'settings.help.pic.invite.caption' : 'settings.help.pic.invite.empty')}>
      <div className="space-y-1">
        {emails.map((email) => {
          const ok = isAllowedInviteDomain(email, parsed.value)
          return <div key={email} className="flex items-center gap-2 text-xs"><span className="min-w-0 flex-1 truncate text-fg-secondary">{email}</span><Cell tone={ok ? 'on' : 'off'} className="w-12 shrink-0">{t(ok ? 'settings.help.pic.invite.yes' : 'settings.help.pic.invite.no')}</Cell></div>
        })}
      </div>
    </PictureFrame>
  )
}
