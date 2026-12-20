import type { ComputedItem } from '@/lib/domain/types'

/** WBS 항목에 적용 가능한 쓰기 명령 액션 */
export type CommandAction = 'set_actual' | 'set_dates' | 'complete'

/** 사용자 발화에서 파싱한 명령 정보 */
export interface ParsedCommand {
  /** 적용할 액션 */
  action: CommandAction
  /** 사용자가 말한 대상 표현 (WBS 검색 쿼리) */
  targetQuery: string
  /** set_actual 전용: 실적 퍼센티지 (0~100) */
  actualPct?: number
  /** set_dates 전용: 계획 시작일 (YYYY-MM-DD 형식 또는 null) */
  plannedStart?: string | null
  /** set_dates 전용: 계획 종료일 (YYYY-MM-DD 형식 또는 null) */
  plannedEnd?: string | null
}

/** 명령 대상으로 후보된 WBS 항목 */
export interface CommandCandidate {
  /** WBS 항목 고유 ID */
  id: string
  /** 항목명 */
  name: string
  /** 상위 페이즈명 */
  phaseName: string
  /** 담당자 텍스트 표현 */
  ownersText: string
  /** 원시 actualPct 값 (낙관적 잠금용) */
  currentActual: number | null
  /** 표시용 실적 (Math.round 적용값) */
  displayActual: number
  /** 계획 시작일 (YYYY-MM-DD 또는 null) */
  plannedStart: string | null
  /** 계획 종료일 (YYYY-MM-DD 또는 null) */
  plannedEnd: string | null
  /** 있으면 상위 작업 — 그 아래 최하위 작업 수(화면이 "(하위 N개)"를 붙인다). 최하위는 없다 */
  leafCount?: number
}

/** 상위 작업을 펼칠 때 바꿀 수 없는 최하위의 까닭 — 남의 팀 담당(멤버) · 흐름·위임 잠금(100 금지) */
export type BlockReason = 'not_owner' | 'locked'

/** 펼친 상위 작업 */
export interface BulkParent { id: string; name: string; leafCount: number }

/** 펼친 제안의 한 줄 — 바뀔 최하위 작업과 바뀐 뒤 실적 */
export interface BulkRow extends CommandCandidate { after: number }

/**
 * 상위 작업 명령을 최하위로 펼친 제안(set_actual·complete 만). 상위 작업의 실적은 하위에서 계산되므로 직접 바꾸지 않는다.
 * rows — 바꿀 줄, unchanged — 이미 목표 값이라 뺀 줄 수, blocked — 바꿀 수 없어 뺀 줄(까닭)
 */
export type BulkProposal = {
  kind: 'bulk'
  action: 'set_actual' | 'complete'
  parent: BulkParent
  actualPct: number
  rows: BulkRow[]
  unchanged: number
  blocked: { id: string; name: string; reason: BlockReason }[]
}

/** 한 번에 펼칠 최하위 작업 상한 — 넘으면 펼치지 않고 범위를 좁혀 달라고 한다 */
export const BULK_LEAF_LIMIT = 200

/** 날짜를 바꿀 최하위를 되물을 때 싣는 최하위 수 상한(나머지는 leafCount 로 "외 N개") */
export const PICK_LEAF_LIMIT = 20

/** 최하위 하나를 pct 로 바꿀 수 있는지 — 바꿀 수 없으면 까닭, 있으면 null. 라우트가 행위자로 만들어 넘긴다(이 모듈들은 순수) */
export type LeafJudge = (leaf: ComputedItem, pct: number) => BlockReason | null

/** 명령 파싱 후 생성되는 제안 또는 오류 결과 */
export type CommandProposal =
  | {
      /** 적용 가능한 제안 */
      kind: 'proposal'
      /** 적용할 액션 */
      action: CommandAction
      /** 대상 WBS 항목 */
      target: CommandCandidate
      /** 서버 액션에 전달할 원시 값 (표시 문자열 역파싱 금지) */
      params: {
        actualPct?: number
        plannedStart?: string | null
        plannedEnd?: string | null
      }
      /** 각 필드별 변경 사항 (이전값/이후값/라벨) */
      changes: {
        field: 'actual_pct' | 'planned_start' | 'planned_end'
        label: string
        before: string
        after: string
      }[]
    }
  | {
      /** 대상이 모호한 경우: 여러 후보 제시 */
      kind: 'disambiguate'
      targetQuery: string
      candidates: CommandCandidate[]
    }
  | {
      /** 대상이 존재하지 않음 */
      kind: 'not_found'
      targetQuery: string
    }
  | {
      /** 명령이 아닌 일반 질문/조회 */
      kind: 'not_command'
    }
  | {
      /** 파싱 중 발생한 오류 */
      kind: 'error'
      message: string
    }
  | BulkProposal
  | {
      /** 펼칠 최하위가 BULK_LEAF_LIMIT 를 넘음 — 적용하지 않는다 */
      kind: 'too_many'
      parent: BulkParent
    }
  | {
      /** 날짜 명령이 상위를 가리킴 — 날짜를 붓지 않고 바꿀 최하위를 되묻는다(최대 PICK_LEAF_LIMIT 건, 나머지는 parent.leafCount 로) */
      kind: 'pick_leaf'
      parent: BulkParent
      leaves: CommandCandidate[]
    }
