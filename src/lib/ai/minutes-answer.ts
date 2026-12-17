import { generateAnswerStream, type ChatMessage } from './llm'
import type { ChatImage } from './chat/images'
import { hasEmbeddings } from './provider'
import { embedTexts } from './embeddings'
import { passesSimilarity } from './similarity'
import { extractSearchKeywords } from './intent'
import { healMissingMinuteEmbeddings } from './minutes-ingest'
import { createServerClient } from '@/lib/supabase/server'
import { aiAvailable } from '@/lib/modules/aiAvailable'
import { getHiddenProjectIds } from '@/lib/authz/visibility'
import { ilikeOrPattern } from '@/lib/domain/minutes'
import type { TeamCode } from '@/lib/domain/types'
import { productNameFor } from '@/lib/settings/displayBranding'
import { ANSWER_LANGUAGE_RULE } from './answerLanguage'

/** 제품 이름은 그 회의록·보관함의 워크스페이스가 정한 값(branding.product_name) — 라우트가 관문에서 확인한 workspaceId 로 읽는다(productNameFor) */
const docSystem = (productName: string) => `너는 ${productName} 의 회의록 어시스턴트야. 아래 [회의록] 본문만 근거로 간결하게 답한다.
규칙:
- ${ANSWER_LANGUAGE_RULE}
- [회의록]에 없는 내용은 모른다고 말한다. 임의로 지어내지 않는다.
- 요약·결정사항·액션아이템·참석자 추출 요청에는 불릿(•)으로 구조화해 답한다.
- 날짜·숫자·담당자는 본문 표기를 그대로 사용한다.
- 핵심부터, 군더더기 없이.`

const archiveSystem = (productName: string) => `너는 ${productName} 의 회의록 보관함 어시스턴트야. 아래 [검색된 회의록]과 [키워드 정확 일치]만 근거로 답한다.
규칙:
- ${ANSWER_LANGUAGE_RULE}
- 근거에 없는 내용은 모른다고 말한다.
- 어느 회의록(일자·담당·제목)에서 나온 내용인지 밝히며 답한다.
- 여러 회의록에 걸치면 회의록별로 불릿(•)으로 정리한다.`

const DEGRADED_NOTICE = '⚠ AI 응답이 잠시 원활하지 않아 검색 결과만 알려드려요. 잠시 후 다시 물어보세요.\n\n'

const trimHistory = (h: ChatMessage[]) => h.slice(-8)
/** 보관함 벡터 근거 — 거른 뒤 남기는 개수와, 거르기 전에 받는 개수(범위 밖이 상위를 차지해도 근거가 0 이 되지 않게) */
const ARCHIVE_VECTOR_KEEP = 8
const ARCHIVE_VECTOR_FETCH = 24

interface MinuteMatch {
  minuteId: string; content: string; minuteDate: string; teamCode: string; title: string; similarity: number
}

/** 회의록 한 줄 머리 `일자 · 팀 · 제목` — 팀 없는 회의록(team_code 빈 값, 0052)은 팀 칸을 뺀다(빈 칸이 `일자 ·  · 제목` 으로 남지 않게) */
export function minuteHead(r: { minuteDate: string; teamCode: string; title: string }): string {
  return [r.minuteDate, r.teamCode, r.title].filter(part => part !== '').join(' · ')
}

function sourcesFooter(rows: { minuteId: string; minuteDate: string; teamCode: string; title: string }[]): string {
  if (!rows.length) return ''
  const seen = new Set<string>()
  const lines: string[] = []
  for (const r of rows) {
    if (seen.has(r.minuteId)) continue
    seen.add(r.minuteId)
    lines.push(`- ${minuteHead(r)} (/minutes/${r.minuteId})`)
  }
  return `\n\n---\n출처:\n${lines.join('\n')}`
}

function textStream(text: string): ReadableStream<Uint8Array> {
  const enc = new TextEncoder()
  return new ReadableStream({ start(c) { c.enqueue(enc.encode(text)); c.close() } })
}

/** LLM 스트림 + 폴백 + 후미(footer) 부기 — doc/archive 공용. */
function llmOrFallbackStream(
  system: string, history: ChatMessage[], message: string,
  fallbackText: string, footer: string, useLLM: boolean, images?: ChatImage[],
): Promise<ReadableStream<Uint8Array>> {
  return (async () => {
    const enc = new TextEncoder()
    if (useLLM) {
      const userMsg: ChatMessage = { role: 'user', content: message, ...(images?.length ? { images } : {}) }
      const iter = await generateAnswerStream(system, [...trimHistory(history), userMsg])
      if (iter) {
        return new ReadableStream<Uint8Array>({
          async start(controller) {
            let any = false
            try {
              for await (const chunk of iter) { any = true; controller.enqueue(enc.encode(chunk)) }
            } catch (e) {
              console.error('[minutes] 스트리밍 오류:', e)
              if (any) controller.enqueue(enc.encode('\n\n⚠ 답변이 도중에 끊겼어요. 다시 시도해 주세요.'))
            }
            if (!any) controller.enqueue(enc.encode(DEGRADED_NOTICE + fallbackText))
            if (footer) controller.enqueue(enc.encode(footer))
            controller.close()
          },
        })
      }
    }
    return textStream(fallbackText + footer)
  })()
}

/** 문서 모드 — 열려 있는 회의록 전문 주입. 회의록 없음/미접근 시 null. */
export async function streamDocAnswer(input: {
  minuteId: string; message: string; history: ChatMessage[]
  /** 그 회의록의 워크스페이스(라우트의 resolveScope 결과) — 프롬프트의 제품 이름에만 쓴다. 없으면 배포 기본 이름 */
  workspaceId?: string | null
  images?: ChatImage[]
}): Promise<ReadableStream<Uint8Array> | null> {
  const sb = await createServerClient() // RLS 적용
  const { data: r } = await sb.from('minutes')
    .select('id, minute_date, team_code, title, body_md')
    .eq('id', input.minuteId)
    .is('archived_at', null)
    .maybeSingle()
  if (!r) return null

  // AI 를 쓰지 않으면 프롬프트를 보내지 않는다 — 그때는 제품 이름을 읽으러 가지 않는다(productNameFor(null) = 배포 기본, 조회 없음)
  const useLLM = await aiAvailable({ minuteId: input.minuteId }, { module: 'minutes' })
  const system = `${docSystem(await productNameFor(useLLM ? input.workspaceId : null))}\n\n[회의록] ${minuteHead({ minuteDate: r.minute_date as string, teamCode: r.team_code as string, title: r.title as string })}\n${r.body_md as string}`
  // 폴백: 문서 내 키워드 일치 줄 발췌
  const keywords = extractSearchKeywords(input.message)
  const lines = (r.body_md as string).split('\n')
  const hits = keywords.length
    ? lines.filter(l => keywords.some(k => l.toLowerCase().includes(k))).slice(0, 8)
    : []
  const fallback = hits.length
    ? `문서에서 일치하는 줄이에요:\n${hits.map(h => `• ${h.trim()}`).join('\n')}`
    : 'AI 응답을 사용할 수 없어요. 본문을 직접 확인해 주세요.'
  return llmOrFallbackStream(system, input.history, input.message, fallback, '', useLLM, input.images)
}

/** 보관함 모드 — 벡터 검색 + 키워드 정확 일치, 출처 부기. 검색·AI 판정은 그 워크스페이스로(D26 — 라우트가 소속을 확인한 값).
 *  명단 밖 비공개 프로젝트의 회의록은 두 갈래 모두 버린다(FA1, CC1 — 회의록 목록·검색과 같은 규칙). 숨김 판정 실패는 던진다
 *  (라우트의 500 — 숨길 것을 못 숨긴 근거로 답하지 않는다). */
export async function streamArchiveAnswer(input: {
  workspaceId: string
  message: string; history: ChatMessage[]
  /** folderIds: 선택 폴더의 하위 트리 전체(자기 포함) — 라우트가 검증·확장을 끝낸 값. */
  filters: { team?: TeamCode | null; from?: string | null; to?: string | null; folderIds?: string[] | null }
  images?: ChatImage[]
}): Promise<ReadableStream<Uint8Array>> {
  const sb = await createServerClient()
  // 숨김 판정을 검색 전에 — 실패면 여기서 던져 아무 근거도 읽지 않는다(fail-closed)
  const hidden = await getHiddenProjectIds()
  const visible = (projectId: unknown) => projectId == null || (typeof projectId === 'string' && !hidden.has(projectId))
  await healMissingMinuteEmbeddings() // 회의록 단위 갭 회수(쿨다운·dedupe 내장, 절대 throw 안 함)

  // 1) 벡터 검색
  let matches: MinuteMatch[] = []
  if (hasEmbeddings()) {
    const vecs = await embedTexts([input.message], 'RETRIEVAL_QUERY')
    if (vecs?.[0]?.length) {
      const { data, error } = await sb.rpc('match_minute_documents', {
        // 범위(워크스페이스·숨김 프로젝트 제외)는 SQL 안에서 거른 뒤 순위를 매긴다(0022 — 여러 워크스페이스 소속자의 회수율, 스펙 §9 ⑦).
        // 유사도 컷오프로 빠지는 몫이 있어 넉넉히 받아 자른다(CC6). 아래 워크스페이스·숨김 재확인은 이중 방어로 남긴다
        query_embedding: vecs[0], match_count: ARCHIVE_VECTOR_FETCH,
        p_workspace_id: input.workspaceId,
        p_exclude_project_ids: [...hidden],
        p_team: input.filters.team ?? null,
        p_date_from: input.filters.from ?? null,
        p_date_to: input.filters.to ?? null,
        p_folder_ids: input.filters.folderIds ?? null,
      })
      if (error) console.error('[minutes] match_minute_documents 실패:', error.message)
      const found = ((data as Record<string, unknown>[] | null) ?? [])
        .filter(m => passesSimilarity(m.similarity as number)) // AI 어시스턴트 검색과 동일 컷오프(similarity.ts 단일 출처)
        .map(m => ({
          minuteId: m.minute_id as string, content: m.content as string,
          minuteDate: m.minute_date as string, teamCode: m.team_code as string,
          title: m.title as string, similarity: m.similarity as number,
        }))
      // 벡터 RPC 는 워크스페이스 인자가 없다 — 찾은 회의록이 그 워크스페이스의 것인지 한 번 더 읽어 거른다(조회 실패면 버린다 — fail-closed).
      // 같은 조회로 프로젝트를 받아 명단 밖 비공개 프로젝트의 회의록도 버린다(CC1)
      if (found.length) {
        const ids = [...new Set(found.map(m => m.minuteId))]
        const own = await sb.from('minutes').select('id, project_id').in('id', ids).eq('workspace_id', input.workspaceId)
        if (own.error) console.error('[minutes] 보관함 검색 워크스페이스 확인 실패 — 벡터 결과를 버린다:', own.error.message)
        const keep = new Set(own.error ? [] : ((own.data ?? []) as { id: string; project_id: unknown }[])
          .filter(r => visible(r.project_id)).map(r => r.id))
        matches = found.filter(m => keep.has(m.minuteId)).slice(0, ARCHIVE_VECTOR_KEEP)
      }
    }
  }

  // 2) 키워드 정확 일치(제목/본문 ILIKE) — "X 들어간 회의록" 대응
  const keywords = extractSearchKeywords(input.message)
  let keywordRows: { minuteId: string; minuteDate: string; teamCode: string; title: string }[] = []
  if (keywords.length) {
    const pat = ilikeOrPattern(keywords[0])
    let q = sb.from('minutes').select('id, minute_date, team_code, title, project_id')
      .eq('workspace_id', input.workspaceId)
      .is('archived_at', null)
      .or(`title.ilike.${pat},body_md.ilike.${pat}`)
      .order('minute_date', { ascending: false }).limit(10)
    if (input.filters.team) q = q.eq('team_code', input.filters.team)
    if (input.filters.folderIds) q = q.in('folder_id', input.filters.folderIds)
    const { data, error } = await q
    // 근거 하나가 빠진 답은 낼 수 있다 — 대신 '일치 없음'으로 위장하지 않게 원인을 남긴다(3원칙)
    if (error) console.error('[minutes] 보관함 키워드 조회 실패 — 키워드 근거 없이 답한다:', error.message)
    keywordRows = (data ?? []).filter(r => visible(r.project_id)).map(r => ({
      minuteId: r.id as string, minuteDate: r.minute_date as string,
      teamCode: r.team_code as string, title: r.title as string,
    }))
  }

  // 3) 컨텍스트 조립
  const blocks: string[] = []
  if (keywordRows.length) {
    blocks.push(`[키워드 정확 일치: "${keywords[0]}"]\n${keywordRows
      .map(r => `- ${minuteHead(r)}`).join('\n')}`)
  }
  if (matches.length) {
    blocks.push(`[검색된 회의록]\n${matches
      .map(m => `[회의록: ${minuteHead(m)}]\n${m.content}`).join('\n---\n')}`)
  }
  const useLLM = await aiAvailable({ workspaceId: input.workspaceId }, { module: 'minutes' })
  const system = `${archiveSystem(await productNameFor(useLLM ? input.workspaceId : null))}\n\n${blocks.length ? blocks.join('\n\n') : '[검색된 회의록]\n(없음)'}`

  // 4) 폴백 + 출처
  const sourceRows = [...keywordRows, ...matches]
  const footer = sourcesFooter(sourceRows)
  const fallback = sourceRows.length
    ? `관련 회의록이에요:\n${[...new Set(sourceRows.map(r => `• ${minuteHead(r)}`))].join('\n')}`
    : '관련 회의록을 찾지 못했어요. 담당·기간 필터를 넓히거나 다른 표현으로 물어보세요.'
  return llmOrFallbackStream(system, input.history, input.message, fallback, footer, useLLM, input.images)
}
