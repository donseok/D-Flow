import type { ScreenAdapter } from './types'

/**
 * 화면별 어댑터 저장소. 구독이 없어 등록·해제가 React 리렌더를 일으키지 않는다.
 * globalThis 에 보관해 번들 청크가 나뉘어도 단일 저장소를 공유한다.
 */
export interface ScreenOpsStore {
  register(owner: symbol, getAdapter: () => ScreenAdapter): () => void
  current(): ScreenAdapter | null
  all(): ScreenAdapter[]
}

export function createScreenOpsStore(): ScreenOpsStore {
  const entries = new Map<symbol, () => ScreenAdapter>()
  return {
    register(owner, getAdapter) {
      entries.set(owner, getAdapter)
      return () => { entries.delete(owner) }
    },
    current() {
      const list = [...entries.values()]
      if (list.length === 0) return null
      return list[list.length - 1]()
    },
    all() {
      return [...entries.values()].map(fn => fn())
    },
  }
}

const GLOBAL_KEY = '__dflowScreenOpsStore__'
const host = globalThis as unknown as { [GLOBAL_KEY]?: ScreenOpsStore }

export const screenOpsStore: ScreenOpsStore = host[GLOBAL_KEY] ?? (host[GLOBAL_KEY] = createScreenOpsStore())
