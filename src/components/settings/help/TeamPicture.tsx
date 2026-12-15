'use client'
import { useLocale } from '@/components/providers/LocaleProvider'
import { PictureFrame } from './PictureFrame'

/** teams = 지금 실제로 쓰는 활성 팀(전용 팀이 없으면 공용 팀). 하나도 없으면 보기 팀을 그리고 보기라고 밝힌다 */
export function TeamPicture({ teams }: { teams: readonly { name: string; color: string }[] }) {
  const { t } = useLocale()
  const sample = teams.length === 0
  const rows = sample
    ? [{ name: t('settings.help.pic.team.sampleA'), color: 'var(--color-action)' }, { name: t('settings.help.pic.team.sampleB'), color: 'var(--color-success)' }]
    : teams.slice(0, 2)
  return (
    <PictureFrame caption={t(sample ? 'settings.help.pic.team.captionSample' : 'settings.help.pic.team.caption')}>
      <div className="space-y-2">
        {rows.map((team, i) => (
          <div key={i} className="flex items-center gap-2 text-xs">
            <span className="flex min-w-0 max-w-28 items-center gap-1.5 rounded-full border border-border px-2 py-0.5">
              <span className="size-2 shrink-0 rounded-full" style={{ background: team.color }} /><span className="truncate">{team.name}</span>
            </span>
            <span className={`h-2 rounded-full bg-border ${i ? 'w-1/4' : 'w-2/5'}`} />
          </div>
        ))}
      </div>
    </PictureFrame>
  )
}
