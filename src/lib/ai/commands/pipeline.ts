// src/lib/ai/commands/pipeline.ts
// 큐 감지 → 파싱(결정형/LLM) → 대상 매칭 → 제안 생성까지 잇는 순수 오케스트레이터.
// 라우트와 테스트가 공유한다 — 라우트는 인증/데이터 로드 후 이 함수를 호출하는 얇은 접착층.
import type { ComputedItem } from '@/lib/domain/types'
import type { CommandProposal, LeafJudge } from './types'
import { isCommandUtterance } from './cue'
import { parseCommand } from './parse'
import { collectTargets, matchCandidates } from './match'
import { buildProposal } from './propose'

export async function runCommandPipeline(
  message: string,
  items: ComputedItem[],
  /** 그 프로젝트 tz 의 오늘(YYYY-MM-DD) — 연도를 말하지 않은 날짜를 파서가 이 해로 푼다 */
  today: string,
  /** 최하위를 바꿀 수 있는지의 판정 — 라우트가 행위자로 만든다. 상위 명령을 펼칠 때 바꿀 수 없는 줄을 미리 거른다 */
  judge: LeafJudge,
  targetId?: string,
): Promise<CommandProposal> {
  if (!isCommandUtterance(message)) return { kind: 'not_command' }
  const cmd = await parseCommand(message, today)
  if (!cmd) {
    return {
      kind: 'error',
      message: '명령을 이해하지 못했어요. 예: "<작업명> 실적 80으로 올려줘"',
    }
  }
  // 상위 작업도 후보다 — 상위가 맞으면 buildProposal 이 그 아래 최하위로 펼친다(상위 실적은 직접 바꾸지 않는다)
  const { candidates, leavesOf } = collectTargets(items)
  const matches = targetId ? candidates.filter(c => c.id === targetId) : matchCandidates(cmd.targetQuery, candidates)
  return buildProposal(cmd, matches, { leavesOf, judge })
}
