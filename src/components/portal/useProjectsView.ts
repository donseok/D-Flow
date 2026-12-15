'use client'

import { useSyncExternalStore } from 'react'
import { DEFAULT_PROJECTS_VIEW, type ProjectsView } from '@/lib/portal/prefs'

const query = '(max-width: 767px)'
function subscribe(notify: () => void) {
  const media = window.matchMedia?.(query)
  media?.addEventListener('change', notify)
  return () => media?.removeEventListener('change', notify)
}

/** 선택한 값이 없을 때만 화면 너비를 따른다. 자동 전환은 계정에 저장하지 않는다. */
export function useProjectsView(view?: ProjectsView): ProjectsView {
  const narrow = useSyncExternalStore(subscribe, () => window.matchMedia?.(query).matches ?? false, () => false)
  return view ?? (narrow ? 'cards' : DEFAULT_PROJECTS_VIEW)
}
