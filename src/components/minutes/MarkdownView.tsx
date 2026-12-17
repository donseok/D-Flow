'use client'
import { Children, cloneElement, isValidElement, memo, useEffect, useMemo, useState, type CSSProperties, type ReactElement, type ReactNode } from 'react'
import ReactMarkdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { Maximize2 } from 'lucide-react'
import type { PluggableList } from 'unified'
import { remarkAnnotateBlocks, type BlockMarks } from '@/lib/minutes/blocks'
import { t } from '@/lib/i18n/dict'
import { Modal } from '@/components/ui/Modal'
import { TOUCH_TARGET } from '@/components/ui/touchTarget'

// mdast code 노드의 hProperties 는 <pre> 가 아니라 자식 <code> 에 떨어진다(remark-rehype 매핑 특성).
// pre 오버라이드가 이 키들을 pre/MermaidBlock 으로 "호이스팅"할 때 원본 <code> 에도 남아있으면
// data-mblock 이 두 번(래퍼+자식) 찍혀 서버 분할기와의 인덱스 파리티가 깨진다 — 그래서 호이스팅 후
// code 자식에서는 반드시 제거(이동)해야 한다.
const ANCHOR_KEYS = [
  'data-mblock', 'data-ins', 'data-hl', 'data-hl-count', 'data-issue-count', 'data-wbs-count',
  'data-active-selection',
] as const

let mermaidSeq = 0

type MermaidState =
  | { status: 'loading' }
  | { status: 'rendered'; svg: string; id: string }
  | { status: 'error' }

type CodeChildProps = { className?: string; children?: ReactNode } & Record<string, unknown>

function codeChildFrom(children: ReactNode): ReactElement<CodeChildProps> | null {
  const child = Children.toArray(children).find(isValidElement) as ReactElement<CodeChildProps> | undefined
  if (!child || child.type !== 'code') return null
  return child
}

function mermaidSourceFrom(child: ReactElement<CodeChildProps> | null): string | null {
  if (!child) return null
  if (!/\blanguage-mermaid\b/i.test(child.props.className ?? '')) return null
  return String(child.props.children ?? '').replace(/\n$/, '')
}

/** code 자식 props 에서 블록 앵커/마킹 data-* 만 추출 — pre/MermaidBlock 으로 호이스팅(스펙 §2.3). */
function anchorPropsFrom(child: ReactElement<CodeChildProps> | null): Record<string, unknown> {
  if (!child) return {}
  const out: Record<string, unknown> = {}
  for (const key of ANCHOR_KEYS) {
    const v = (child.props as Record<string, unknown>)[key]
    if (v !== undefined) out[key] = v
  }
  return out
}

/** 호이스팅 후 code 자식에서 앵커 data-* 를 제거한 복제본 — 중복 스탬프(pre+code) 방지. */
function stripAnchorProps(child: ReactElement<CodeChildProps>): ReactElement<CodeChildProps> {
  const clear: Record<string, undefined> = {}
  for (const key of ANCHOR_KEYS) clear[key] = undefined
  return cloneElement(child, clear)
}

/** mermaid 가 svg style 에 적는 원래 폭(max-width: NNNpx) — 없으면 viewBox 폭. 크게 보기 대화상자가 이 폭으로 그린다 */
export function mermaidNaturalWidth(svg: string): string | null {
  const head = svg.slice(0, svg.indexOf('>') + 1)
  const fromStyle = /max-width:\s*([\d.]+)px/.exec(head)
  if (fromStyle) return `${fromStyle[1]}px`
  const fromBox = /viewBox="[\d.-]+\s+[\d.-]+\s+([\d.]+)\s+[\d.]+"/.exec(head)
  return fromBox ? `${fromBox[1]}px` : null
}

/** 같은 svg 를 문서에 두 번 넣으면 id(마커·clipPath·스타일 선택자)가 겹친다 — url()·선택자로 참조되는 id 는 렌더 id 를 품으므로 그것을 모두 바꾼다.
 *  렌더 id 가 없는 id(일부 노드 id·sankey 그라디언트)는 그대로 겹치지만 내용이 같아 그림은 같다 */
export function reidMermaidSvg(svg: string, id: string, nextId: string): string {
  return svg.split(id).join(nextId)
}

/** 그림 크게 보기 — 폰에서는 그림이 본문 폭으로 줄어 글자가 3~6px 가 됐다(2026-12-17 반응형 점검). 원래 크기로 그리고 상자 안에서 밀어 본다 */
function MermaidZoom({ svg, id, onClose }: { svg: string; id: string; onClose: () => void }) {
  const html = useMemo(() => reidMermaidSvg(svg, id, `${id}-zoom`), [svg, id])
  const width = mermaidNaturalWidth(svg)
  return (
    <Modal open onClose={onClose} title={t('min.mermaid.zoomTitle')} size="lg">
      <div
        className="minutes-mermaid-zoom overflow-auto"
        style={width ? ({ '--mermaid-natural-w': width } as CSSProperties) : undefined}
        dangerouslySetInnerHTML={{ __html: html }}
      />
    </Modal>
  )
}

function MermaidBlock({ source, anchorProps }: { source: string; anchorProps: Record<string, unknown> }) {
  const [state, setState] = useState<MermaidState>({ status: 'loading' })
  const [zoomed, setZoomed] = useState(false)
  // 또박또박(원본 앱)과 같은 내장 테마(default)로 그린다 — 제품이 라이트 전용이다.
  // themeVariables 로 앱 팔레트를 덮으면 mindmap 섹션 색이 거기서 파생돼 원본과 달라진다.

  useEffect(() => {
    let cancelled = false
    async function renderDiagram() {
      setState({ status: 'loading' })
      try {
        const mermaid = (await import('mermaid')).default
        // htmlLabels 는 기본값(HTML 라벨)을 쓴다. false(SVG 텍스트)면 mindmap 라벨이 노드 중심에서
        // 시작해 오른쪽으로 밀린다(mermaid 11 이 가로 이동 없이 text-anchor 에 기대는데 mindmap 엔 안 붙음).
        // HTML 라벨의 스크립트·on* 속성은 strict 에서 mermaid 가 DOMPurify 로 걷어낸다.
        mermaid.initialize({
          startOnLoad: false,
          securityLevel: 'strict',
          suppressErrorRendering: true,
          theme: 'default',
        })
        const id = `minute-mermaid-${++mermaidSeq}`
        const { svg } = await mermaid.render(id, source)
        if (!cancelled) setState({ status: 'rendered', svg, id })
      } catch {
        if (!cancelled) setState({ status: 'error' })
      }
    }
    void renderDiagram()
    return () => { cancelled = true }
  }, [source])

  // 앵커 속성은 세 렌더 경로 모두에 포워딩 — SSR(loading)·성공·실패 어디서든 앵커 유지(스펙 §2.3)
  if (state.status === 'rendered') {
    // 단추는 그림 아래 오른쪽 줄에 둔다 — 그림 위에 겹쳐 두면 넓은 그림의 끝 노드를 가렸다. button 이라 회의록 보기의 블록 팝오버(링크·단추 제외)로
    // 가지 않고, 그림을 누르면 지금처럼 팝오버가 열린다
    return (
      <div {...anchorProps} className="minutes-mermaid" aria-label="Mermaid diagram">
        <div className="minutes-mermaid-canvas" dangerouslySetInnerHTML={{ __html: state.svg }} />
        <div className="mt-1.5 flex justify-end">
          <button
            type="button"
            onClick={() => setZoomed(true)}
            aria-label={t('min.mermaid.zoom')}
            className={`inline-flex h-8 items-center gap-1.5 rounded-(--radius-control) px-2.5 text-xs font-medium text-fg-secondary transition hover:bg-surface-hover hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-focus ${TOUCH_TARGET}`}
          >
            <Maximize2 className="h-3.5 w-3.5" aria-hidden />
            {t('min.mermaid.zoomShort')}
          </button>
        </div>
        {zoomed && <MermaidZoom svg={state.svg} id={state.id} onClose={() => setZoomed(false)} />}
      </div>
    )
  }
  if (state.status === 'error') {
    return (
      <pre {...anchorProps}>
        <code className="language-mermaid">{source}</code>
      </pre>
    )
  }
  return <div {...anchorProps} className="minutes-mermaid minutes-mermaid-loading" aria-label="Mermaid diagram loading" />
}

const components: Components = {
  a: ({ node, href, children, ...rest }) => {
    void node
    const isHash = typeof href === 'string' && href.startsWith('#')
    return isHash ? (
      <a href={href} {...rest}>{children}</a>
    ) : (
      <a href={href} target="_blank" rel="noopener noreferrer" {...rest}>{children}</a>
    )
  },
  ol: ({ node, children, style, ...rest }) => {
    void node
    // 번호 폭은 자릿수마다 늘어난다 — 마지막 번호의 자릿수를 넘겨 globals.css 가 그만큼 들여쓴다
    // (두 자리 번호가 hover 테두리·마킹 선 밖으로 튀어나오지 않게).
    const count = Children.toArray(children).filter(isValidElement).length
    const last = (rest.start ?? 1) + Math.max(count, 1) - 1
    const digits = String(Math.abs(last)).length
    return <ol {...rest} style={{ ...style, '--ol-digits': digits } as CSSProperties}>{children}</ol>
  },
  // 표 — 바깥 상자가 블록 앵커·마킹(data-mblock 등)을 받고 안쪽 상자가 옆으로 민다(globals.css .md-table). 표에 직접 두면 폰에서 칸이
  // 한두 글자 폭으로 눌리거나 화면 전체가 옆으로 밀렸고(2026-12-17 반응형 점검), 스크롤 상자에 앵커를 달면 위로 걸치는 배지가 잘린다.
  // 앵커는 옮길 뿐 둘로 찍지 않는다 — 서버 분할기와의 블록 번호 파리티(tests/minutes/stamp-parity)
  table: ({ node, children, ...rest }) => {
    void node
    const anchor: Record<string, unknown> = {}
    const own: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(rest)) ((ANCHOR_KEYS as readonly string[]).includes(key) ? anchor : own)[key] = value
    return <div {...anchor} className="md-table"><div className="md-table-scroll"><table {...own}>{children}</table></div></div>
  },
  pre: ({ node, children, ...rest }) => {
    void node
    const codeChild = codeChildFrom(children)
    const anchorProps = anchorPropsFrom(codeChild)
    const source = mermaidSourceFrom(codeChild)
    if (source !== null) return <MermaidBlock source={source} anchorProps={anchorProps} />
    const strippedChildren = codeChild ? stripAnchorProps(codeChild) : children
    return <pre {...rest} {...anchorProps}>{strippedChildren}</pre>
  },
}

/**
 * 본문 머리 강등(demoteHeadings) — 페이지가 자기 h1 을 가진 곳(회의록 상세·공유·위키)에서 본문 `#` 이 둘째 h1 이 되지 않게 한 칸씩 내린다.
 * `#`→h2 … `#####`→h6, `######` 은 h6 에 머문다. 시각은 원래 수준 그대로 — 한 칸 내린 수준 1~3 은 globals.css 의
 * `.md-h1`~`.md-h3`(원래 h1~h3 규칙과 같은 선언)을 달고, 4~6 은 h4~h6 이 같은 모양이라 클래스가 없다. data-mblock 같은 앵커는 rest 로 그대로.
 */
const DEMOTE_TAG = { h1: 'h2', h2: 'h3', h3: 'h4', h4: 'h5', h5: 'h6', h6: 'h6' } as const
const DEMOTE_CLASS: Partial<Record<keyof typeof DEMOTE_TAG, string>> = { h1: 'md-h1', h2: 'md-h2', h3: 'md-h3' }
function demotedHeading(level: keyof typeof DEMOTE_TAG): Components['h1'] {
  const Tag = DEMOTE_TAG[level]
  const cls = DEMOTE_CLASS[level]
  return function DemotedHeading({ node, children, className, ...rest }) {
    void node
    return <Tag {...rest} className={[className, cls].filter(Boolean).join(' ') || undefined}>{children}</Tag>
  }
}
const demotedComponents: Components = {
  ...components,
  h1: demotedHeading('h1'), h2: demotedHeading('h2'), h3: demotedHeading('h3'),
  h4: demotedHeading('h4'), h5: demotedHeading('h5'), h6: demotedHeading('h6'),
}

/** 회의록 md 렌더 — raw HTML 은 렌더하지 않음(rehype-raw 미사용, XSS 차단).
 *  marks 실변경 시에만 재파싱되도록 memo — 팝오버 개폐 등이 100k 재파싱을 유발하지 않게(스펙 §2.3). */
export const MarkdownView = memo(function MarkdownView({
  content, marks, demoteHeadings = false,
}: { content: string; marks?: BlockMarks; demoteHeadings?: boolean }) {
  // remarkAnnotateBlocks 는 unified 어태처 시그니처(marks 를 옵션으로 받는다) —
  // 여기서 미리 호출해 트랜스포머를 넘기면 unified.freeze() 가 그 트랜스포머를
  // 인자 없이 어태처로서 재호출해 tree 가 undefined 로 들어가 터진다(런타임 버그, 브리프
  // Step 5의 "타입 불일치 시 PluggableList 명시" 대응과 함께 [attacher, options] 튜플로 전달).
  const remarkPlugins = useMemo<PluggableList>(
    () => [remarkGfm, [remarkAnnotateBlocks, marks ?? {}]],
    [marks],
  )
  return (
    <div className="minutes-md">
      <ReactMarkdown
        remarkPlugins={remarkPlugins}
        components={demoteHeadings ? demotedComponents : components}
      >
        {content}
      </ReactMarkdown>
    </div>
  )
})
