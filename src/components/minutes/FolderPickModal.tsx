'use client'
import { useMemo } from 'react'
import { Folder, FolderOpen } from 'lucide-react'
import type { FolderNode, MinuteFolder } from '@/lib/domain/types'
import { buildFolderTree } from '@/lib/domain/minutes'
import { useLocale } from '@/components/providers/LocaleProvider'
import { Modal } from '@/components/ui/Modal'

/** 이동 대상 폴더 픽커 — 트리 들여쓰기 + 미분류. 선택 즉시 onPick(닫기는 호출부).
 *  onPickNoTeam 을 주면 맨 위에 "팀 없음(미분류)" 항목이 생긴다(0052 — 업로드·메타 모달). 팀은 폴더에서 파생되므로 "팀 없음"도 폴더 선택의
 *  한 항목으로 고른다. hideUnfiled 는 그 화면에서 "미분류"가 "팀 없음(미분류)"와 같은 뜻일 때(팀이 하나도 없음·이미 팀 없는 회의록) 중복을 숨긴다.
 *  scopeProjectId 로 그 프로젝트 소속 폴더만 보여준다 — 교차 프로젝트 편철은 서버도 거부하므로
 *  (moveMinuteToFolder·createMinuteFolder 의 자식=부모 프로젝트 불변식) 애초에 고를 수 없게 한다.
 *  null = 미지정 폴더만.
 *  폴더를 옮길 때(탐색기 폴더 메뉴의 '폴더 이동' — 끌어 놓기의 터치·키보드 길)는 excludeId 로 그 폴더와 하위 폴더를 빼고(순환),
 *  rootLabel 로 null 항목의 이름을 '맨 위(최상위)'로 바꾼다(폴더에는 미분류가 없다 — null 부모 = 최상위). */
export function FolderPickModal({
  open, folders, scopeProjectId, onClose, onPick, onPickNoTeam, hideUnfiled = false, excludeId = null, rootLabel,
}: {
  open: boolean
  folders: MinuteFolder[]
  scopeProjectId: string | null
  onClose: () => void
  onPick: (folderId: string | null) => void
  onPickNoTeam?: () => void
  hideUnfiled?: boolean
  /** 이 폴더와 그 하위 폴더를 목록에서 뺀다 — 폴더를 옮길 때 자기 아래로는 옮길 수 없다 */
  excludeId?: string | null
  /** null 항목(onPick(null))의 이름 — 없으면 '미분류' */
  rootLabel?: string
}) {
  const { t } = useLocale()
  const scoped = useMemo(() => {
    const inScope = folders.filter(f => (f.projectId ?? null) === scopeProjectId)
    if (!excludeId) return inScope
    // 하위 폴더를 끝까지 모은다(부모가 빠진 폴더도 빠진다). 끊긴·순환 체인은 더 늘지 않으면 멈춘다
    const out = new Set([excludeId])
    for (let grew = true; grew;) {
      grew = false
      for (const f of inScope) if (f.parentId && out.has(f.parentId) && !out.has(f.id)) { out.add(f.id); grew = true }
    }
    return inScope.filter(f => !out.has(f.id))
  }, [folders, scopeProjectId, excludeId])
  const { roots } = buildFolderTree(scoped, [])

  function rows(nodes: FolderNode[], depth: number): React.ReactNode[] {
    return nodes.flatMap(n => [
      <li key={n.folder.id}>
        <button onClick={() => onPick(n.folder.id)}
          style={{ paddingLeft: `${8 + depth * 16}px` }}
          className="flex h-8 w-full min-w-0 items-center gap-2 rounded-lg pr-2 text-left transition-colors duration-100 hover:bg-surface-subtle">
          <Folder aria-hidden className="h-4 w-4 shrink-0 text-fg-muted" />
          <span className="min-w-0 flex-1 truncate text-[13px] text-fg">{n.folder.name}</span>
        </button>
      </li>,
      ...rows(n.children, depth + 1),
    ])
  }

  return (
    <Modal open={open} onClose={onClose} title={t('min.fold.pickTitle')} size="sm">
      <ul className="max-h-80 space-y-0.5 overflow-y-auto">
        {onPickNoTeam && (
          <li>
            <button onClick={onPickNoTeam} data-folder-pick="no-team"
              className="flex h-8 w-full min-w-0 items-center gap-2 rounded-lg px-2 text-left transition-colors duration-100 hover:bg-surface-subtle">
              <FolderOpen aria-hidden className="h-4 w-4 shrink-0 text-fg-muted" />
              <span className="min-w-0 flex-1 truncate text-[13px] text-fg">{t('min.fold.noTeam')}</span>
            </button>
          </li>
        )}
        {!hideUnfiled && (
          <li>
            <button onClick={() => onPick(null)}
              className="flex h-8 w-full min-w-0 items-center gap-2 rounded-lg px-2 text-left transition-colors duration-100 hover:bg-surface-subtle">
              <FolderOpen aria-hidden className="h-4 w-4 shrink-0 text-fg-muted" />
              <span className="min-w-0 flex-1 truncate text-[13px] text-fg">{rootLabel ?? t('min.fold.unfiled')}</span>
            </button>
          </li>
        )}
        {rows(roots, 0)}
      </ul>
    </Modal>
  )
}
