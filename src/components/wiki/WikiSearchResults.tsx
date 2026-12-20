'use client'
import { useEffect, useState, type ReactNode } from 'react'
import { ArrowRight, BookOpen, Sparkles } from 'lucide-react'
import { readableIndexText } from '@/lib/wiki/readableIndexText'
import { t, type DictKey} from '@/lib/i18n/dict'
import {
  highlightSegments,
  snippetOf,
  type SearchHit,
  type SearchViewState,
} from '@/lib/domain/searchView'

const SOURCE_KEYS: Record<string, DictKey> = {
  minutes: 'wiki.search2.source.minutes',
  issues: 'wiki.search2.source.issues',
  wbs: 'wiki.search2.source.wbs',
  announcements: 'wiki.search2.source.announcements',
  meetings: 'wiki.search2.source.meetings',
  weekly: 'wiki.search2.source.weekly',
}

// 목록에 번호를 붙이는 상한 — 요약의 [n] 인용과 1:1 로 대응해야 하므로 요약 요청도 이 수만 보낸다.
const MAX_BULLETS = 8
// route.ts(POST /api/wiki/summarize)의 MAX_SNIPPET_CHARS·MAX_TITLE_CHARS 와 맞춘 상한.
const SUMMARY_SNIPPET_CHARS = 500
const SUMMARY_TITLE_CHARS = 120

type SummaryState =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'done'; answer: string }
  | { kind: 'error' }

type CorpusState =
  | { kind: 'loading' }
  | { kind: 'done'; domains: Array<{ domain: string; docs: number }>; total: number }
  | { kind: 'error' }

function sourceLabel(domain: string): string {
  return SOURCE_KEYS[domain] ? t(SOURCE_KEYS[domain]) : domain
}

/** 질의 토큰 매칭 구간을 <mark> 로 감싼다 — 분할은 순수 함수(highlightSegments)가 한다. */
function marked(content: string, query: string): ReactNode[] {
  return highlightSegments(content, query).map((segment, index) =>
    segment.hit
      ? (
        <mark key={index} className="rounded-[3px] bg-warning/20 px-0.5 text-inherit shadow-[inset_0_-1px_0_var(--color-warning)]">
          {segment.text}
        </mark>
      )
      : <span key={index}>{segment.text}</span>,
  )
}

/**
 * 검색 결과 2분할 — 왼쪽은 고르는 목록, 오른쪽은 고른 것을 읽는 sticky 패널 하나.
 * 근거 필을 눌러 화면을 떠나는 대신 오른쪽만 갈아 끼우며 "이게 내가 찾던 건가" 를
 * 연속으로 판단하게 한다(2026-08-17 2분할 설계 U1). xl 미만은 1열로 접고 읽기 패널을
 * 숨긴다 — 그때는 각 항목의 원문 링크가 현재 동작(원문 이동)을 유지한다(C6).
 */
export function WikiSearchResults({ state, query, projectId }: {
  state: SearchViewState
  /** 검색창에 제출된 질의(타이핑 중 값이 아니다) — 매칭 중심 스니펫과 요약 요청에 쓴다. */
  query: string
  projectId: string
}) {
  const [summary, setSummary] = useState<SummaryState>({ kind: 'idle' })
  const [selected, setSelected] = useState<number | null>(null)
  const [corpus, setCorpus] = useState<CorpusState>({ kind: 'loading' })

  // 새 검색을 실행하면 이전 요약·선택은 지운다 — state 는 검색이 바뀔 때마다 새 객체다.
  useEffect(() => { setSummary({ kind: 'idle' }); setSelected(null) }, [state])

  // 검색 전 안내 패널용 코퍼스 집계 — 마운트에 한 번. 실패는 실패라고 보여준다(0건 위장 금지).
  useEffect(() => {
    let alive = true
    fetch(`/api/wiki/search?projectId=${encodeURIComponent(projectId)}`)
      .then(async res => (res.ok ? res.json() : null))
      .then((body: { domains?: unknown; total?: unknown } | null) => {
        if (!alive) return
        if (!body || !Array.isArray(body.domains)) { setCorpus({ kind: 'error' }); return }
        const domains = (body.domains as Array<Record<string, unknown>>)
          .filter(row => typeof row.domain === 'string' && typeof row.docs === 'number')
          .map(row => ({ domain: row.domain as string, docs: row.docs as number }))
        setCorpus({ kind: 'done', domains, total: typeof body.total === 'number' ? body.total : 0 })
      })
      .catch(() => { if (alive) setCorpus({ kind: 'error' }) })
    return () => { alive = false }
  }, [projectId])

  async function summarize(hits: SearchHit[]) {
    if (summary.kind === 'loading') return
    setSummary({ kind: 'loading' })
    try {
      const res = await fetch('/api/wiki/summarize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectId,
          q: query,
          sources: hits.slice(0, MAX_BULLETS).map((hit, index) => ({
            n: index + 1,
            title: hit.title.slice(0, SUMMARY_TITLE_CHARS),
            snippet: snippetOf(hit.content, 400, query).slice(0, SUMMARY_SNIPPET_CHARS),
            domain: sourceLabel(hit.domain),
          })),
        }),
      })
      if (!res.ok) { setSummary({ kind: 'error' }); return }
      const body = await res.json().catch(() => null) as { answer?: unknown } | null
      const answer = typeof body?.answer === 'string' ? body.answer : ''
      // 빈 답을 성공으로 위장하지 않는다(에러 처리 3원칙).
      if (!answer) { setSummary({ kind: 'error' }); return }
      setSummary({ kind: 'done', answer })
    } catch {
      setSummary({ kind: 'error' })
    }
  }

  // 화면에 보이는 본문은 코드 대신 이름으로(상태: in_progress → 진행중) — 요약 요청에 보내는 원문은 그대로다
  const hits = (state.kind === 'done' ? state.hits.slice(0, MAX_BULLETS) : []).map(hit => ({ ...hit, content: readableIndexText(hit.content) }))
  const selectedHit = selected !== null ? hits[selected] ?? null : null

  // 결과 두 열(왼쪽 목록 · 오른쪽 읽기 패널) — idle 여부로 감싸개만 갈린다(아래 두 갈래)
  const columns = (
    <>
      {/* ── 왼쪽: 결과 목록 ── */}
      <div className="min-w-0" aria-live="polite">
        {state.kind === 'idle' && (
          <div className="rounded-2xl border border-dashed border-border-input px-5 py-8 text-center text-sm text-fg-muted">
            {t(corpus.kind === 'done' && corpus.total === 0 ? 'wiki.search2.noIndex' : 'wiki.pane.placeholder')}
          </div>
        )}

        {state.kind === 'loading' && (
          <div className="rounded-2xl border border-border bg-surface p-4 shadow-[var(--shadow-md)]">
            <p className="text-sm text-fg-secondary">{t('wiki.ask.working')}</p>
          </div>
        )}

        {state.kind === 'error' && (
          <div className="rounded-2xl border border-border bg-surface p-4 shadow-[var(--shadow-md)]">
            <p className="text-sm text-danger">{t('wiki.search2.error')}</p>
          </div>
        )}

        {state.kind === 'done' && state.hits.length === 0 && (
          <div className="rounded-2xl border border-border bg-surface p-4 shadow-[var(--shadow-md)]">
            {state.degraded && (
              <p className="mb-2 text-sm text-fg-secondary">{t('wiki.search2.degraded')}</p>
            )}
            <p className="text-sm text-fg-secondary">{t(state.titleOnly ? 'wiki.search2.noTitle' : 'wiki.search2.empty')}</p>
          </div>
        )}

        {state.kind === 'done' && state.hits.length > 0 && (
          <ol className="flex flex-col gap-2">
              {hits.map((hit, index) => {
                const current = selected === index
                return (
                  <li key={`${hit.domain}:${hit.entityId}`} className="relative">
                    <button
                      type="button"
                      onClick={() => setSelected(index)}
                      aria-current={current}
                      className={`w-full rounded-xl border bg-surface px-3.5 py-3 pr-20 text-left transition ${
                        current
                          ? 'border-border-focus border-l-[3px] border-l-action shadow-[var(--shadow-sm)]'
                          : 'border-border hover:border-border-input hover:shadow-[var(--shadow-sm)]'
                      }`}
                    >
                      <span className="flex items-center gap-2">
                        <span className="shrink-0 text-xs font-semibold text-fg-muted">[{index + 1}]</span>
                        <span className="chip bg-action-soft text-action">{sourceLabel(hit.domain)}</span>
                        {hit.occurredOn && (
                          <span className="text-meta text-fg-muted">{hit.occurredOn}</span>
                        )}
                      </span>
                      <span className="mt-1 block truncate text-sm font-semibold text-fg">{hit.title}</span>
                      <span className="mt-0.5 line-clamp-2 [overflow-wrap:anywhere] text-[13px] leading-5 text-fg-secondary">
                        {marked(snippetOf(hit.content, 200, query), query)}
                      </span>
                    </button>
                    {/* 버튼 안에 링크를 중첩할 수 없어 형제로 띄운다 — xl 미만에서 원문 이동의 유일한 통로(C6). */}
                    <a
                      href={hit.href}
                      className="absolute right-3 top-3 inline-flex items-center gap-1 rounded-full border border-border px-2 py-0.5 text-meta font-medium text-action transition hover:border-border-focus"
                    >
                      {t('wiki.pane.source')}
                      <ArrowRight className="h-3 w-3" aria-hidden />
                    </a>
                  </li>
                )
              })}
          </ol>
        )}
      </div>

      {/* ── 오른쪽: 읽기 패널 (xl 전용, sticky) ── */}
      {/* 검색 카드는 PageFrame 의 고정 도구 줄(pinned)이다 — 붙을 때 그 줄 바로 아래(--frame-sticky-top, D54)에 붙는다.
          스크롤 전에는 왼쪽 첫 카드와 윗변이 정확히 맞는다. */}
      <aside className="hidden min-w-0 self-start xl:sticky xl:top-(--frame-sticky-top) xl:block">
        <div className="flex min-h-[380px] flex-col gap-3 rounded-2xl border border-border bg-surface p-5 text-fg shadow-[var(--shadow-md)]">
          {selectedHit
            ? (
              <>
                <div className="flex items-center gap-2 text-meta font-semibold text-fg-muted">
                  <BookOpen className="h-3.5 w-3.5" aria-hidden />
                  {t('wiki.pane.reading')}
                </div>
                {/* 원문 제목에는 끊을 곳 없는 파일 이름·주소가 들어올 수 있다 — 읽기 패널 폭에서 꺾는다(2026-12-17 반응형 점검) */}
                <h3 className="break-words text-base font-bold leading-6 text-fg">{selectedHit.title}</h3>
                <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-fg-muted">
                  <span>{sourceLabel(selectedHit.domain)}</span>
                  {selectedHit.occurredOn && <span>{selectedHit.occurredOn}</span>}
                  {selectedHit.matchedBy.length > 0 && <span>{selectedHit.matchedBy.join(' · ')}</span>}
                </div>
                <div className="border-t border-border" />
                <div className="max-h-[26rem] overflow-y-auto whitespace-pre-wrap [overflow-wrap:anywhere] text-[13.5px] leading-7 text-fg-secondary">
                  {marked(selectedHit.content, query)}
                </div>
                <div className="mt-auto pt-2">
                  <a href={selectedHit.href} className="btn btn-primary h-9 px-4 text-sm">
                    {t('wiki.pane.open')}
                    <ArrowRight className="h-4 w-4" aria-hidden />
                  </a>
                </div>
              </>
            )
            : (
              <>
                <div className="text-meta font-semibold text-fg-muted">
                  {t('wiki.pane.guide.eyebrow')}
                </div>
                {state.kind === 'done' && state.hits.length > 0 && (
                  <p className="text-sm text-fg">{t('wiki.pane.pick')}</p>
                )}
                <p className="text-sm leading-6 text-fg-secondary">{t('wiki.pane.guide.desc')}</p>
                {corpus.kind === 'error' && (
                  <p className="text-xs text-fg-muted">{t('wiki.pane.guide.statsFailed')}</p>
                )}
                {corpus.kind === 'done' && (
                  <div className="mt-1 flex flex-col gap-2">
                    {(() => {
                      const max = Math.max(1, ...corpus.domains.map(row => row.docs))
                      return corpus.domains.filter(row => row.docs > 0).map(row => (
                        <div key={row.domain} className="flex items-center gap-2.5 text-[13px]">
                          <span className="w-16 shrink-0 text-fg-secondary">{sourceLabel(row.domain)}</span>
                          <span className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-surface-subtle">
                            <span
                              className="block h-full rounded-full bg-action"
                              style={{ width: `${Math.max(4, Math.round((row.docs / max) * 100))}%` }}
                            />
                          </span>
                          <span className="w-14 shrink-0 text-right text-xs tabular-nums text-fg-muted">
                            {t('wiki.pane.guide.docs').replace('{n}', String(row.docs))}
                          </span>
                        </div>
                      ))
                    })()}
                  </div>
                )}
              </>
            )}
        </div>
      </aside>
    </>
  )

  return (
    <div className="mt-2 flex flex-col gap-2.5">
      {/* ── 상단 툴바·요약 — 두 열 위에 전폭으로 둔다 ──
          왼쪽 열 안에 있던 시절엔 이 줄(32px)만큼 결과 카드가 아래로 밀려, 같은 행에서
          시작해야 할 오른쪽 읽기 패널과 윗변이 어긋나 화면이 흔들려 보였다(사용자 지적).
          요약도 특정 결과가 아니라 결과 전체에 대한 것이므로 전폭이 제자리다. */}
      {state.kind === 'done' && state.hits.length > 0 && (
        <div className="flex items-center justify-between gap-2 px-0.5">
          {state.titleOnly ? <span className="text-xs text-fg-secondary">{t('wiki.search2.noIndex')}</span> : <button
            type="button"
            onClick={() => void summarize(state.hits)}
            disabled={summary.kind === 'loading'}
            className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border border-border-focus bg-action-soft px-3 text-xs font-semibold text-action transition hover:bg-action-soft/70 disabled:opacity-50"
          >
            <Sparkles className="h-3.5 w-3.5" aria-hidden />
            {t('wiki.search2.summarize')}
          </button>}
          {/* 건수 = 화면에 실제로 보이는 수(MAX_BULLETS 로 자른 hits) — 서버 후보(최대 20)가 아니다 */}
          <span className="text-xs text-fg-muted">
            {t('wiki.search2.count').replace('{n}', String(hits.length))}
          </span>
        </div>
      )}

      {state.kind === 'done' && state.hits.length > 0 && state.degraded && (
        <p className="px-0.5 text-xs text-fg-muted">{t('wiki.search2.degraded')}</p>
      )}

      {summary.kind === 'loading' && (
        <div className="rounded-xl border border-border bg-surface p-3.5">
          <p className="text-sm text-fg-secondary">{t('wiki.search2.summarizing')}</p>
        </div>
      )}
      {summary.kind === 'error' && (
        <div className="rounded-xl border border-border bg-surface p-3.5">
          <p className="text-sm text-danger">{t('wiki.search2.summarizeFailed')}</p>
        </div>
      )}
      {summary.kind === 'done' && (
        <div className="rounded-xl border border-border-focus bg-action-soft p-3.5">
          <p className="whitespace-pre-wrap [overflow-wrap:anywhere] text-sm leading-6 text-fg">{summary.answer}</p>
        </div>
      )}

      {/* idle 일 때 xl 미만에서는 아무것도 그리지 않는다(히어로 안내가 그 역할) —
          xl 에서만 오른쪽 안내 패널("무엇을 찾을 수 있나")을 보여준다(U2). 두 갈래 모두 정적 className 이다 — 안전망 클래스(xl:grid)와
          조건부 display 를 한 className 에 섞으면 안전망에 진다(D17 ②). 같은 자리의 같은 요소라 갈래가 바뀌어도 자식은 다시 마운트되지 않는다. */}
      {state.kind === 'idle'
        ? <div className="hidden items-start gap-4 xl:grid xl:grid-cols-[minmax(0,1fr)_minmax(360px,0.8fr)]">{columns}</div>
        : <div className="grid items-start gap-4 xl:grid xl:grid-cols-[minmax(0,1fr)_minmax(360px,0.8fr)]">{columns}</div>}
    </div>
  )
}
