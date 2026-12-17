'use client'
import { useEffect, useRef } from 'react'
import type { UiPrefs } from '@/lib/domain/types'
import { computePrefsSync, type LocalPrefs } from '@/lib/prefs/sync'
import { queueUiPref } from '@/lib/prefs/debouncedSave'
import { dispatchSidebarToggle, SIDEBAR_CHOSEN_KEY, SIDEBAR_STORAGE_KEY } from '@/components/app/sidebarState'

/** 로컬 값을 LocalPrefs 로 읽는다 — 고른 적이 없으면 null(화면 폭이 정한다. false 로 읽어 백필하면 명시 펼침이 된다).
 *  적용 판단은 지금 상태(SIDEBAR_STORAGE_KEY)와, 백필은 이 브라우저에서 직접 고른 값(SIDEBAR_CHOSEN_KEY)과만 견준다 — 지금 상태는 서버 값을
 *  적용한 흔적일 수 있어서, 그것을 백필하면 버그로 저장된 "펼침"을 운영에서 지워도 되살아났다(2026-12-17) */
function readLocal(key: string): LocalPrefs {
  let sidebarCollapsed: boolean | null = null
  try {
    const v = localStorage.getItem(key)
    sidebarCollapsed = v === '1' ? true : v === '0' ? false : null
  } catch {}
  return { sidebarCollapsed }
}

/**
 * 로그인 시 서버 설정을 읽어 로컬 캐시/UI 를 reconcile 한다(로컬 우선 + 서버 동기화).
 * 서버 값이 있으면 UI에 적용, 없으면 로컬값을 서버에 백필. 렌더 출력 없음.
 *
 * 서버 설정은 레이아웃이 이미 서버에서 읽은 값을 prop 으로 받는다 — 종전처럼 마운트 후
 * 계정 설정 서버 액션(getAccountPrefs)을 다시 쏘면 완전 중복 왕복이다(2026-08-18 성능 감사). 서버 값은 계정 키만이다(SP3b D9).
 */
export function PrefsSync({ server }: { server: UiPrefs }) {
  const done = useRef(false)

  useEffect(() => {
    if (done.current) return
    done.current = true
    const { apply } = computePrefsSync(server, readLocal(SIDEBAR_STORAGE_KEY))
    const local = readLocal(SIDEBAR_CHOSEN_KEY)
    const { backfill } = computePrefsSync(server, local)
    // 적용: 각 설정의 기존 변경 경로 재사용(같은 값이면 computePrefsSync 가 이미 걸러냄).
    if (typeof apply.sidebarCollapsed === 'boolean') dispatchSidebarToggle(apply.sidebarCollapsed)   // 서버 값은 늘 명시 값(true·false)이다
    // 서버 값이 이 브라우저의 고른 값과 다르면(다른 기기에서 바꿨다) 고른 값을 지운다 — 남겨 두면 서버 값이 지워진 뒤 옛 선택을 백필한다(서버가 이긴다)
    if (typeof server.sidebarCollapsed === 'boolean' && local.sidebarCollapsed !== null && local.sidebarCollapsed !== server.sidebarCollapsed) {
      try { localStorage.removeItem(SIDEBAR_CHOSEN_KEY) } catch {}
    }
    // 서버에도 이 브라우저에도 고른 값이 없으면 화면 폭이 정한다 — 남은 지금 상태(예전에 적용한 서버 값)를 지워 레일 폭 계산이 같은 규칙을 따르게 한다
    if ((server.sidebarCollapsed === undefined || server.sidebarCollapsed === null) && local.sidebarCollapsed === null) {
      try { localStorage.removeItem(SIDEBAR_STORAGE_KEY) } catch {}
    }
    // 백필: 서버에 없던 키를 현재 로컬값으로 1회 저장(debounce 병합).
    if (Object.keys(backfill).length) queueUiPref(backfill)
    // 마운트 1회만. 로컬 상태는 readLocal 이 저장소에서 직접 읽음.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return null
}
