import { wbsItemHref } from '@/lib/ai/chat/deep-links'
import type { DayCal } from '@/lib/domain/progress'
import { computeDependencySchedule } from '@/lib/domain/dependencySchedule'
import { computeTree } from '@/lib/domain/rollup'
import type { ComputedItem, Status, TeamCode } from '@/lib/domain/types'
import type {
  ChangeActorRole,
  WbsChangeField,
  WbsRepository,
  WbsRepositoryItem,
  WbsProjectSnapshot,
  WbsSupplementalRepository,
} from '@/lib/repositories/types'
import {
  checkProjectAccess,
  invalidArgument,
  isRecord,
  readLimit,
  readOptionalString,
  readRequiredString,
  repositoryFailure,
  repositoryScopeViolation,
  shortExcerpt,
  requestToday,
  validDateRange,
} from './common'
import type { BotSource, ReadOnlyBotTool, ToolExecutionContext, ToolExecutionResult, ToolResult } from './types'
import { teamOrderMap } from '@/lib/domain/teams'
import { customSearchLines } from '@/lib/domain/customFields'
import type { ToolTeamSource } from './teamSource'
import type { ToolFieldSource } from './fieldSource'
import type { ToolLevelSource } from './levelSource'
import { wbsDisplayTitle } from '@/lib/domain/wbsTitle'

const WBS_CAPABILITY = 'wbs:read' as const

export interface WbsToolItemRecord {
  id: string
  projectId: string
  parentId: string | null
  // Task 3에서 ComputedItem['level'] 필드가 제거될 예정이라 리터럴로 독립시켰다(depth에서 재생성).
  level: 'phase' | 'task' | 'activity'
  /** 그 깊이의 단계 이름(이 프로젝트의 설정 core.level_labels) — 결정적 답변이 깊이 키 대신 이 이름을 보인다. 이름을 못 구했거나
   *  단계 수보다 깊은 항목이면 싣지 않는다(마지막 이름을 빌려 쓰지 않는다 — 그 깊이의 이름이 아니다) */
  levelLabel?: string
  code: string
  name: string
  path: string
  biz: string | null
  deliverable: string | null
  /** 사용자 정의 필드(SP5c §3.6.9) — searchable 활성 필드의 `라벨: 값` 줄. 항목 상세 도구만, 값이 있을 때만 싣는다 */
  customFields?: string[]
  plannedStart: string | null
  plannedEnd: string | null
  plannedPct: number
  actualPct: number
  achievement: number | null
  status: Status
  owners: ComputedItem['owners']
  childIds: string[]
  updatedAt: string | null
}

export interface WbsDependencyRecord {
  id: string
  projectId: string
  type: 'FS' | 'SS'
  lagDays: number
  predecessorId: string
  predecessorName: string
  successorId: string
  successorName: string
  predecessorForecastEnd: string | null
  successorForecastStart: string | null
  successorForecastEnd: string | null
  successorDelayDays: number | null
  critical: boolean
}

export interface WbsChangeLogToolRecord {
  id: number
  projectId: string
  itemId: string
  itemCode: string
  itemName: string
  field: WbsChangeField
  oldValue: string | null
  newValue: string | null
  changedAt: string
  actorLabel: string | null
  actorTeam: TeamCode | null
  actorRole: ChangeActorRole | null
}

export interface WbsAttachmentToolRecord {
  id: string
  projectId: string
  itemId: string
  itemCode: string
  itemName: string
  fileName: string
  size: number | null
  mime: string | null
  createdAt: string
}

interface FlatItem {
  item: ComputedItem
  path: string
}

function isScopedWbsSnapshot(snapshot: WbsProjectSnapshot, projectId: string): boolean {
  return snapshot.projectId === projectId
    && snapshot.items.every(item => item.projectId === projectId)
    && snapshot.dependencies.every(dependency => dependency.projectId === projectId)
}

function flatten(items: ComputedItem[]): FlatItem[] {
  const out: FlatItem[] = []
  const visit = (nodes: ComputedItem[], parentPath: string) => {
    for (const item of nodes) {
      const label = wbsDisplayTitle(item.code, item.name)
      const path = parentPath ? `${parentPath} > ${label}` : label
      out.push({ item, path })
      visit(item.children, path)
    }
  }
  visit(items, '')
  return out
}

function computedSnapshot(
  rows: WbsRepositoryItem[],
  baseDate: string | null,
  calendar: DayCal,
  context: ToolExecutionContext,
  teamCodes: readonly string[],
): { flat: FlatItem[]; updatedAtById: Map<string, string | null>; today: string } {
  const today = baseDate ?? requestToday(context.now, context.timezone)
  const computed = computeTree(rows, today, calendar, {
    subActTeamOrder: teamOrderMap(teamCodes),
  })
  return {
    flat: flatten(computed),
    updatedAtById: new Map(rows.map(row => [row.id, row.updatedAt])),
    today,
  }
}

function toRecord(
  flat: FlatItem, updatedAt: string | null, customFields: readonly string[] = [], levelLabels: readonly string[] | null = null,
): WbsToolItemRecord {
  const { item, path } = flat
  const levelLabel = levelLabels?.[item.depth]
  return {
    id: item.id,
    projectId: (item as ComputedItem & { projectId?: string }).projectId ?? '',
    parentId: item.parentId,
    // enum 키를 depth에서 재생성(클램프) — orchestrator의 DISPLAY_ENUMS가 동일하게 렌더해 출력 바이트 불변.
    level: (['phase', 'task', 'activity'] as const)[Math.min(item.depth, 2)],
    // level 바로 곁에 둔다 — orchestrator 가 <필드>Label 짝을 level 자리에서 대신 보인다
    ...(levelLabel ? { levelLabel } : {}),
    code: item.code,
    name: item.name,
    path,
    biz: item.biz,
    deliverable: item.deliverable,
    // 업무 내용 곁에 둔다 — 결정적 답변(LLM 없음)이 레코드의 앞 필드만 보이므로 끝에 두면 잘린다
    ...(customFields.length ? { customFields: [...customFields] } : {}),
    plannedStart: item.plannedStart,
    plannedEnd: item.plannedEnd,
    plannedPct: item.plannedPct,
    actualPct: item.rolledActualPct,
    achievement: item.achievement,
    status: item.status,
    owners: item.owners,
    childIds: item.children.map(child => child.id),
    updatedAt,
  }
}

/**
 * 그 프로젝트의 단계 이름(설정 core.level_labels). 못 읽으면 null — 이름 없이 깊이 키만 싣고(결정적 답변은 깊이 표기로 폴백) 사유를 로그에 남긴다.
 * 접근 판정·프로젝트 확인 뒤에만 부른다.
 */
async function levelLabelsOf(levels: ToolLevelSource, projectId: string): Promise<readonly string[] | null> {
  try { return await levels.projectLevelLabels(projectId) } catch (e) {
    console.error('[bot-tool] 단계 이름 조회 실패 — 라벨 없이 싣는다', { projectId, error: e instanceof Error ? e.message : String(e) })
    return null
  }
}

function itemSource(projectId: string, record: WbsToolItemRecord): BotSource {
  return {
    id: `wbs:${record.id}`,
    domain: 'wbs',
    entityType: 'wbs_item',
    entityId: record.id,
    projectId,
    title: wbsDisplayTitle(record.code, record.name),
    href: wbsItemHref(projectId, record.id),
    updatedAt: record.updatedAt,
    excerpt: shortExcerpt(record.path, record.biz, record.deliverable),
  }
}

function loadArgs(args: unknown): { projectId: string; raw: Record<string, unknown> } | null {
  if (!isRecord(args)) return null
  const projectId = readRequiredString(args.projectId)
  return projectId ? { projectId, raw: args } : null
}

export function createFindWbsItemsTool(
  repository: WbsRepository, teams: ToolTeamSource, levels: ToolLevelSource,
): ReadOnlyBotTool<WbsToolItemRecord> {
  return {
    name: 'find_wbs_items',
    requiredCapability: WBS_CAPABILITY,
    async execute(args, context) {
      const parsed = loadArgs(args)
      if (!parsed) return invalidArgument()
      const query = readOptionalString(parsed.raw.query)
      const team = readOptionalString(parsed.raw.team, 30)
      const limit = readLimit(parsed.raw.limit)
      const status = readOptionalString(parsed.raw.status, 30)
      const from = readOptionalString(parsed.raw.from, 10)
      const to = readOptionalString(parsed.raw.to, 10)
      const dateMode = readOptionalString(parsed.raw.dateMode, 20)
      if (
        query === null || team === null || limit === null || status === null
        || from === null || to === null || dateMode === null
      ) return invalidArgument()
      if (status && !(['not_started', 'in_progress', 'delayed', 'done'] as string[]).includes(status)) {
        return invalidArgument('알 수 없는 WBS 상태입니다.')
      }
      if ((from === undefined) !== (to === undefined)) {
        return invalidArgument('WBS 일정 조회에는 시작일과 종료일이 모두 필요합니다.')
      }
      if (from && to && !validDateRange(from, to)) {
        return invalidArgument('WBS 일정 범위가 올바르지 않습니다.')
      }
      if (dateMode && !(['overlap', 'starts', 'ends'] as string[]).includes(dateMode)) {
        return invalidArgument('알 수 없는 WBS 일정 조회 방식입니다.')
      }
      if (dateMode && (!from || !to)) {
        return invalidArgument('WBS 일정 조회 방식에는 시작일과 종료일이 필요합니다.')
      }
      const denied = checkProjectAccess(context, parsed.projectId, WBS_CAPABILITY)
      if (denied) return denied
      // 팀 목록은 접근 판정 뒤에 읽는다 — 먼저 보면 볼 수 없는 프로젝트의 팀 구성이 검증 결과로 샌다.
      const teamCodes = await teams.projectTeamCodes(parsed.projectId)
      if (team && !teamCodes.includes(team)) {
        return invalidArgument('알 수 없는 담당팀입니다.')
      }

      const repoResult = await repository.getProjectSnapshot(parsed.projectId)
      if (!repoResult.ok) return repositoryFailure(repoResult)
      if (!repoResult.data) {
        return {
          ok: true,
          result: {
            status: 'ok', facts: { projectFound: false, totalMatched: 0, returned: 0 },
            records: [], sources: [], asOf: context.now, truncated: false, warnings: [],
          },
        }
      }
      if (!isScopedWbsSnapshot(repoResult.data, parsed.projectId)) return repositoryScopeViolation()

      const snapshot = computedSnapshot(
        repoResult.data.items,
        repoResult.data.baseDate,
        repoResult.data.calendar,
        context,
        teamCodes,
      )
      const needle = query?.toLocaleLowerCase('ko-KR')
      const matches = snapshot.flat.filter(({ item, path }) => {
        if (status && item.status !== status) return false
        if (team && !item.owners.some(owner => owner.team === team as TeamCode)) return false
        if (from && to) {
          const mode = dateMode ?? 'overlap'
          if (mode === 'starts' && (!item.plannedStart || item.plannedStart < from || item.plannedStart > to)) return false
          if (mode === 'ends' && (!item.plannedEnd || item.plannedEnd < from || item.plannedEnd > to)) return false
          if (
            mode === 'overlap'
            && (!item.plannedStart || !item.plannedEnd || item.plannedStart > to || item.plannedEnd < from)
          ) return false
        }
        if (!needle) return true
        return [item.code, item.name, item.biz, item.deliverable, path]
          .filter(Boolean)
          .some(value => String(value).toLocaleLowerCase('ko-KR').includes(needle))
      })
      const selected = matches.slice(0, limit)
      // 돌려줄 항목이 있을 때만 읽는다
      const levelLabels = selected.length ? await levelLabelsOf(levels, parsed.projectId) : null
      const records = selected.map(flat => {
        const record = toRecord(flat, snapshot.updatedAtById.get(flat.item.id) ?? null, [], levelLabels)
        record.projectId = parsed.projectId
        return record
      })
      const truncated = matches.length > records.length
      return {
        ok: true,
        result: {
          status: truncated ? 'partial' : 'ok',
          facts: {
            projectFound: true,
            totalMatched: matches.length,
            returned: records.length,
            calculationDate: snapshot.today,
            ...(from && to ? { rangeFrom: from, rangeTo: to, dateMode: dateMode ?? 'overlap' } : {}),
          },
          records,
          sources: records.map(record => itemSource(parsed.projectId, record)),
          asOf: context.now,
          truncated,
          warnings: truncated ? [`검색 결과 ${matches.length}건 중 ${records.length}건만 반환했습니다.`] : [],
        },
      }
    },
  }
}

/** list_wbs_leaves 한 번에 돌려주는 최하위 작업 상한 */
export const WBS_LEAF_LIMIT = 200
const WBS_LEAF_CANDIDATE_LIMIT = 10

export interface WbsLeafRecord {
  id: string
  code: string
  name: string
  path: string
  status: Status
  /** 롤업 값(반올림) */
  actualPct: number
  plannedStart: string | null
  plannedEnd: string | null
  /** 담당 팀 코드 */
  owners: string[]
}

function leafCountOf(item: ComputedItem): number {
  return item.children.length === 0 ? 1 : item.children.reduce((sum, child) => sum + leafCountOf(child), 0)
}

function collectLeaves(item: ComputedItem, out: ComputedItem[]): void {
  if (item.children.length === 0) out.push(item)
  else for (const child of item.children) collectLeaves(child, out)
}

/**
 * 고른 작업(itemId, 없으면 query) 아래의 모든 최하위 작업 — 화면의 접힌 줄과 무관하게 서버 스냅샷 전체를 본다.
 * query 는 코드·이름·'코드 이름' 제목에서 찾고(대소문자 무시) 상위 작업도 후보다. 셋 중 하나가 query(앞뒤 공백 뺌)와 꼭 같은 작업이
 * 하나뿐이면 부분 일치가 여럿이어도 그 작업이다(「설계」 아래 「화면설계」·「상세설계」가 있어도 「설계」). 그 밖에 후보가 둘 이상이면
 * 고르지 않고 되묻도록 records 없이 candidates 만 돌려준다(자손이 경로에 부모 이름을 품고 있다는 이유로 후보가 되지는 않는다).
 */
export function createListWbsLeavesTool(
  repository: WbsRepository, teams: ToolTeamSource,
): ReadOnlyBotTool<WbsLeafRecord> {
  return {
    name: 'list_wbs_leaves',
    requiredCapability: WBS_CAPABILITY,
    async execute(args, context) {
      const parsed = loadArgs(args)
      if (!parsed) return invalidArgument()
      const itemId = readOptionalString(parsed.raw.itemId, 64)
      const query = readOptionalString(parsed.raw.query)
      if (itemId === null || query === null) return invalidArgument()
      if (!itemId && !query) return invalidArgument('최하위 작업을 읽을 작업(itemId) 또는 검색어(query)가 필요합니다.')
      const denied = checkProjectAccess(context, parsed.projectId, WBS_CAPABILITY)
      if (denied) return denied
      // 팀 목록은 접근 판정 뒤에 읽는다(find_wbs_items 와 같은 순서)
      const teamCodes = await teams.projectTeamCodes(parsed.projectId)

      const repoResult = await repository.getProjectSnapshot(parsed.projectId)
      if (!repoResult.ok) return repositoryFailure(repoResult)
      const asOf = context.now
      if (!repoResult.data) {
        return {
          ok: true,
          result: {
            status: 'ok', facts: { projectFound: false }, records: [], sources: [], asOf, truncated: false, warnings: [],
          },
        }
      }
      if (!isScopedWbsSnapshot(repoResult.data, parsed.projectId)) return repositoryScopeViolation()

      const snapshot = computedSnapshot(
        repoResult.data.items, repoResult.data.baseDate, repoResult.data.calendar, context, teamCodes,
      )
      const noTarget = (warning: string): ToolExecutionResult<WbsLeafRecord> => ({
        ok: true,
        result: {
          status: 'ok', facts: { projectFound: true, leafCount: 0, returned: 0 },
          records: [], sources: [], asOf, truncated: false, warnings: [warning],
        },
      })

      let target: FlatItem | undefined
      if (itemId) {
        target = snapshot.flat.find(({ item }) => item.id === itemId)
        if (!target) return noTarget('고른 작업을 이 프로젝트에서 찾지 못했습니다.')
      } else {
        const needle = (query as string).trim().toLocaleLowerCase('ko-KR')
        const keysOf = (item: ComputedItem) => [item.code, item.name, wbsDisplayTitle(item.code, item.name)]
          .map(value => value.trim().toLocaleLowerCase('ko-KR'))
        const matches = snapshot.flat.filter(({ item }) => keysOf(item).some(value => value.includes(needle)))
        if (matches.length === 0) return noTarget('검색어에 맞는 작업을 찾지 못했습니다.')
        // 꼭 같은 작업이 하나면 그 작업 — 짧은 상위 이름이 자기를 품은 하위 이름들 때문에 되묻기로 빠지지 않게
        const exact = matches.filter(({ item }) => keysOf(item).includes(needle))
        if (exact.length === 1) target = exact[0]
        else if (matches.length > 1) {
          // candidates 는 배열 — ToolResult.facts 의 스칼라 타입에 안 맞지만 이 도구는 플래너 카탈로그 밖(포털 조회 전용)이라 사실 목록을 거치지 않는다
          const candidates = matches.slice(0, WBS_LEAF_CANDIDATE_LIMIT).map(({ item }) => ({
            id: item.id, code: item.code || null, name: item.name, leafCount: leafCountOf(item),
          }))
          return {
            ok: true,
            result: {
              status: 'ok',
              facts: { projectFound: true, ambiguous: true, candidates } as unknown as ToolResult<WbsLeafRecord>['facts'],
              records: [], sources: [], asOf, truncated: false,
              warnings: [`검색어에 맞는 작업이 ${matches.length}개입니다. 어느 작업인지 고르세요.`],
            },
          }
        } else target = matches[0]
      }

      const leaves: ComputedItem[] = []
      collectLeaves(target.item, leaves)
      const pathOf = new Map(snapshot.flat.map(({ item, path }) => [item.id, path]))
      const selected = leaves.slice(0, WBS_LEAF_LIMIT)
      const records: WbsLeafRecord[] = selected.map(item => ({
        id: item.id,
        code: item.code,
        name: item.name,
        path: pathOf.get(item.id) ?? item.name,
        status: item.status,
        actualPct: Math.round(item.rolledActualPct),
        plannedStart: item.plannedStart,
        plannedEnd: item.plannedEnd,
        owners: [...new Set(item.owners.map(owner => owner.team))],
      }))
      const truncated = leaves.length > records.length
      return {
        ok: true,
        result: {
          status: truncated ? 'partial' : 'ok',
          facts: {
            projectFound: true, targetId: target.item.id, targetName: target.item.name,
            leafCount: leaves.length, returned: records.length,
          },
          records,
          sources: selected.map(item => ({
            id: `wbs:${item.id}`,
            domain: 'wbs' as const,
            entityType: 'wbs_item',
            entityId: item.id,
            projectId: parsed.projectId,
            title: wbsDisplayTitle(item.code, item.name),
            href: wbsItemHref(parsed.projectId, item.id),
            updatedAt: snapshot.updatedAtById.get(item.id) ?? null,
            excerpt: shortExcerpt(pathOf.get(item.id) ?? item.name),
          })),
          asOf,
          truncated,
          warnings: truncated ? [`최하위 작업 ${leaves.length}건 중 ${records.length}건만 반환했습니다.`] : [],
        },
      }
    },
  }
}

/** 사용자 정의 값을 못 읽은 항목의 경고 — 값 없음으로 답하지 않는다(표시 = 로깅) */
const WARN_CUSTOM_UNREADABLE = '이 작업의 추가 정보(사용자 정의 필드)를 읽지 못해 표시하지 않았습니다.'

export function createGetWbsItemDetailTool(
  repository: WbsRepository, teams: ToolTeamSource, fields: ToolFieldSource, levels: ToolLevelSource,
): ReadOnlyBotTool<WbsToolItemRecord> {
  return {
    name: 'get_wbs_item_detail',
    requiredCapability: WBS_CAPABILITY,
    async execute(args, context) {
      const parsed = loadArgs(args)
      const itemId = parsed ? readRequiredString(parsed.raw.itemId) : null
      if (!parsed || !itemId) return invalidArgument()
      const denied = checkProjectAccess(context, parsed.projectId, WBS_CAPABILITY)
      if (denied) return denied

      const repoResult = await repository.getProjectSnapshot(parsed.projectId)
      if (!repoResult.ok) return repositoryFailure(repoResult)
      if (!repoResult.data) return emptyWbsDetail(context, false)
      if (!isScopedWbsSnapshot(repoResult.data, parsed.projectId)) return repositoryScopeViolation()
      const snapshot = computedSnapshot(
        repoResult.data.items, repoResult.data.baseDate, repoResult.data.calendar, context,
        await teams.projectTeamCodes(parsed.projectId),
      )
      const flat = snapshot.flat.find(value => value.item.id === itemId)
      if (!flat) return emptyWbsDetail(context, true)
      // 필드 정의는 접근 판정·항목 확인 뒤에 읽는다. 조회 실패·키 손상은 던져 도구 실패가 된다("필드 없음"으로 풀지 않는다).
      // 값 서식은 화면·색인과 같은 한 벌(customSearchLines → formatCustomValue)이다
      const defs = await fields.projectFields(parsed.projectId, 'wbs_item')
      const custom = flat.item.custom
      const customUnreadable = custom === null && defs.some(def => def.active && def.searchable)
      const lines = custom ? customSearchLines(defs, custom) : []
      const record = toRecord(flat, snapshot.updatedAtById.get(itemId) ?? null, lines, await levelLabelsOf(levels, parsed.projectId))
      record.projectId = parsed.projectId
      return {
        ok: true,
        result: {
          status: customUnreadable ? 'partial' : 'ok',
          facts: { projectFound: true, itemFound: true, calculationDate: snapshot.today },
          records: [record],
          sources: [itemSource(parsed.projectId, record)],
          asOf: context.now,
          truncated: false,
          warnings: customUnreadable ? [WARN_CUSTOM_UNREADABLE] : [],
        },
      }
    },
  }
}

function emptyWbsDetail(
  context: ToolExecutionContext,
  projectFound: boolean,
): ToolExecutionResult<WbsToolItemRecord> {
  return {
    ok: true,
    result: {
      status: 'ok', facts: { projectFound, itemFound: false }, records: [], sources: [],
      asOf: context.now, truncated: false, warnings: [],
    },
  }
}

export function createGetWbsDependenciesTool(
  repository: WbsRepository,
  teams: ToolTeamSource,
): ReadOnlyBotTool<WbsDependencyRecord> {
  return {
    name: 'get_wbs_dependencies',
    requiredCapability: WBS_CAPABILITY,
    async execute(args, context) {
      const parsed = loadArgs(args)
      const itemId = parsed ? readOptionalString(parsed.raw.itemId) : null
      if (!parsed || itemId === null) return invalidArgument()
      const denied = checkProjectAccess(context, parsed.projectId, WBS_CAPABILITY)
      if (denied) return denied

      const repoResult = await repository.getProjectSnapshot(parsed.projectId)
      if (!repoResult.ok) return repositoryFailure(repoResult)
      if (!repoResult.data) return emptyDependencies(context, false, false)
      if (!isScopedWbsSnapshot(repoResult.data, parsed.projectId)) return repositoryScopeViolation()
      const snapshot = computedSnapshot(
        repoResult.data.items, repoResult.data.baseDate, repoResult.data.calendar, context,
        await teams.projectTeamCodes(parsed.projectId),
      )
      const byId = new Map(snapshot.flat.map(value => [value.item.id, value]))
      if (itemId && !byId.has(itemId)) return emptyDependencies(context, true, false)

      const schedule = computeDependencySchedule(
        snapshot.flat.map(({ item }) => ({
          id: item.id,
          plannedStart: item.plannedStart,
          plannedEnd: item.plannedEnd,
          actualPct: item.rolledActualPct,
        })),
        repoResult.data.dependencies,
        snapshot.today,
        repoResult.data.calendar,
      )
      const relevant = itemId
        ? repoResult.data.dependencies.filter(dep => dep.predecessorId === itemId || dep.successorId === itemId)
        : repoResult.data.dependencies
      const selected = relevant.slice(0, 50)
      const records: WbsDependencyRecord[] = selected.map(dep => {
        const predecessor = byId.get(dep.predecessorId)?.item
        const successor = byId.get(dep.successorId)?.item
        const predecessorSchedule = schedule.byId.get(dep.predecessorId)
        const successorSchedule = schedule.byId.get(dep.successorId)
        return {
          id: dep.id,
          projectId: parsed.projectId,
          type: dep.type,
          lagDays: dep.lagDays,
          predecessorId: dep.predecessorId,
          predecessorName: predecessor?.name ?? '',
          successorId: dep.successorId,
          successorName: successor?.name ?? '',
          predecessorForecastEnd: predecessorSchedule?.forecastEnd ?? null,
          successorForecastStart: successorSchedule?.forecastStart ?? null,
          successorForecastEnd: successorSchedule?.forecastEnd ?? null,
          successorDelayDays: successorSchedule?.delayDays ?? null,
          critical: schedule.criticalDependencyIds.has(dep.id),
        }
      })
      const sourceIds = new Set(selected.flatMap(dep => [dep.predecessorId, dep.successorId]))
      const sources = [...sourceIds].flatMap(id => {
        const flat = byId.get(id)
        if (!flat) return []
        const record = toRecord(flat, snapshot.updatedAtById.get(id) ?? null)
        record.projectId = parsed.projectId
        return [itemSource(parsed.projectId, record)]
      })
      const warnings: string[] = []
      if (schedule.cycleTaskIds.size) warnings.push('순환 의존성이 있어 일부 예상 일정을 계산하지 못했습니다.')
      if (schedule.invalidDependencyIds.size) warnings.push('유효하지 않은 의존성은 일정 계산에서 제외했습니다.')
      if (relevant.length > selected.length) warnings.push(`의존성 ${relevant.length}건 중 50건만 반환했습니다.`)
      // [RF5] 근무일 탐색 상한 — 일정 계산만 건너뛰고 답은 계속한다(데이터는 바뀌지 않는다)
      if (schedule.calendarError) warnings.push('근무일을 찾지 못해 일정 계산을 건너뛰었습니다 — 프로젝트 설정의 근무 요일·휴무 예외를 확인하세요.')
      const truncated = relevant.length > selected.length
      return {
        ok: true,
        result: {
          status: warnings.length || truncated ? 'partial' : 'ok',
          facts: {
            projectFound: true,
            itemFound: itemId ? true : null,
            dependencyCount: relevant.length,
            projectForecastEnd: schedule.projectForecastEnd,
            projectDelayDays: schedule.projectDelayDays,
            calculationDate: snapshot.today,
          },
          records,
          sources,
          asOf: context.now,
          truncated,
          warnings,
        },
      }
    },
  }
}

function emptyDependencies(
  context: ToolExecutionContext,
  projectFound: boolean,
  itemFound: boolean,
): ToolExecutionResult<WbsDependencyRecord> {
  return {
    ok: true,
    result: {
      status: 'ok', facts: { projectFound, itemFound, dependencyCount: 0 }, records: [], sources: [],
      asOf: context.now, truncated: false, warnings: [],
    },
  }
}

function scopedWbsSource(
  projectId: string,
  itemId: string,
  itemCode: string,
  itemName: string,
  updatedAt: string | null,
  excerpt?: string,
): BotSource {
  return {
    id: `wbs:${itemId}`,
    domain: 'wbs',
    entityType: 'wbs_item',
    entityId: itemId,
    projectId,
    title: itemCode ? `${itemCode} ${itemName}` : itemName,
    href: wbsItemHref(projectId, itemId),
    updatedAt,
    ...(excerpt ? { excerpt } : {}),
  }
}

export function createGetWbsChangeLogTool(
  repository: WbsSupplementalRepository,
): ReadOnlyBotTool<WbsChangeLogToolRecord> {
  return {
    name: 'get_wbs_change_log',
    requiredCapability: WBS_CAPABILITY,
    async execute(args, context) {
      const parsed = loadArgs(args)
      const itemId = parsed ? readRequiredString(parsed.raw.itemId) : null
      const limit = parsed ? readLimit(parsed.raw.limit) : null
      if (!parsed || !itemId || limit === null) return invalidArgument()
      const denied = checkProjectAccess(context, parsed.projectId, WBS_CAPABILITY)
      if (denied) return denied

      const repoResult = await repository.getChangeLog(parsed.projectId, itemId, limit)
      if (!repoResult.ok) return repositoryFailure(repoResult)
      if (!repoResult.data) {
        return {
          ok: true,
          result: {
            status: 'ok', facts: { itemFound: false, returned: 0 }, records: [], sources: [],
            asOf: context.now, truncated: false, warnings: [],
          },
        }
      }

      const snapshot = repoResult.data
      if (
        snapshot.itemId !== itemId
        || snapshot.entries.some(entry => entry.wbsItemId !== itemId)
      ) return repositoryScopeViolation()
      const records: WbsChangeLogToolRecord[] = snapshot.entries.map(entry => ({
        ...entry,
        projectId: parsed.projectId,
        itemId: snapshot.itemId,
        itemCode: snapshot.itemCode,
        itemName: snapshot.itemName,
      }))
      const warnings = snapshot.truncated
        ? [`최근 변경 이력 ${limit}건만 반환했습니다.`]
        : []
      return {
        ok: true,
        result: {
          status: snapshot.truncated ? 'partial' : 'ok',
          facts: {
            itemFound: true,
            returned: records.length,
            latestChangeAt: records[0]?.changedAt ?? null,
          },
          records,
          sources: [scopedWbsSource(
            parsed.projectId,
            snapshot.itemId,
            snapshot.itemCode,
            snapshot.itemName,
            snapshot.itemUpdatedAt,
            shortExcerpt(...records.slice(0, 3).map(record =>
              `${record.field}: ${record.oldValue ?? '없음'} → ${record.newValue ?? '없음'}`,
            )),
          )],
          asOf: context.now,
          truncated: snapshot.truncated,
          warnings,
        },
      }
    },
  }
}

export function createListWbsAttachmentsTool(
  repository: WbsSupplementalRepository,
): ReadOnlyBotTool<WbsAttachmentToolRecord> {
  return {
    name: 'list_wbs_attachments',
    requiredCapability: WBS_CAPABILITY,
    async execute(args, context) {
      const parsed = loadArgs(args)
      const itemId = parsed ? readRequiredString(parsed.raw.itemId) : null
      const limit = parsed ? readLimit(parsed.raw.limit) : null
      if (!parsed || !itemId || limit === null) return invalidArgument()
      const denied = checkProjectAccess(context, parsed.projectId, WBS_CAPABILITY)
      if (denied) return denied

      const repoResult = await repository.listAttachmentMetadata(parsed.projectId, itemId, limit)
      if (!repoResult.ok) return repositoryFailure(repoResult)
      if (!repoResult.data) {
        return {
          ok: true,
          result: {
            status: 'ok', facts: { itemFound: false, returned: 0 }, records: [], sources: [],
            asOf: context.now, truncated: false, warnings: [],
          },
        }
      }

      const snapshot = repoResult.data
      if (
        snapshot.itemId !== itemId
        || snapshot.attachments.some(attachment => attachment.wbsItemId !== itemId)
      ) return repositoryScopeViolation()
      const records: WbsAttachmentToolRecord[] = snapshot.attachments.map(attachment => ({
        id: attachment.id,
        projectId: parsed.projectId,
        itemId: snapshot.itemId,
        itemCode: snapshot.itemCode,
        itemName: snapshot.itemName,
        fileName: attachment.fileName,
        size: attachment.size,
        mime: attachment.mime,
        createdAt: attachment.createdAt,
      }))
      const href = wbsItemHref(parsed.projectId, snapshot.itemId)
      const warnings = snapshot.truncated
        ? [`첨부파일 메타데이터 ${limit}건만 반환했습니다.`]
        : []
      return {
        ok: true,
        result: {
          status: snapshot.truncated ? 'partial' : 'ok',
          facts: { itemFound: true, returned: records.length },
          records,
          sources: records.map(record => ({
            id: `attachment:${record.id}`,
            domain: 'wbs',
            entityType: 'attachment',
            entityId: record.id,
            projectId: parsed.projectId,
            title: record.fileName,
            href,
            // deliverable_attachments has no updated_at. createdAt must not be
            // represented as a source update time.
            updatedAt: null,
            excerpt: shortExcerpt(
              record.mime,
              record.size === null ? undefined : `${record.size} bytes`,
              `등록 ${record.createdAt}`,
            ),
          })),
          asOf: context.now,
          truncated: snapshot.truncated,
          warnings,
        },
      }
    },
  }
}
