'use client'

import { Fragment } from 'react'
import Link from 'next/link'
import { parseChatText, type ChatInline } from '@/lib/ai/agent/chat-text'
import { linkifyMinutePaths } from '@/components/minutes/linkify'

function InlineRuns({ runs, linkMinutes }: { runs: readonly ChatInline[]; linkMinutes?: boolean }) {
  return (
    <>
      {runs.map((run, idx) => {
        if (run.kind === 'bold') return <strong key={idx} className="font-semibold text-fg">{run.text}</strong>
        // 도움말 근거 링크 — 파서가 내부 /help 경로만 link 로 낸다(회의록 경로 링크와 같은 모양)
        if (run.kind === 'link') {
          return <Link key={idx} href={run.href} className="font-medium text-action underline underline-offset-2">{run.text}</Link>
        }
        if (run.kind === 'code') {
          return (
            <code key={idx} className="rounded bg-surface-subtle px-1.5 py-0.5 font-mono text-[12px] text-fg">
              {run.text}
            </code>
          )
        }
        return <Fragment key={idx}>{linkMinutes ? linkifyMinutePaths(run.text) : run.text}</Fragment>
      })}
    </>
  )
}

export function ChatText({ text, linkMinutes }: { text: string; linkMinutes?: boolean }) {
  const blocks = parseChatText(text)
  if (blocks.length === 0) return null
  return (
    <div className="space-y-2.5 text-[13px] leading-relaxed [overflow-wrap:anywhere]">
      {blocks.map((b, i) => {
        if (b.kind === 'pre') {
          return (
            <pre key={i} className="overflow-x-auto rounded-(--radius-control) border border-border bg-canvas p-2.5 font-mono text-xs leading-5 text-fg">
              {b.text}
            </pre>
          )
        }
        if (b.kind === 'table') {
          return (
            <div key={i} className="overflow-x-auto rounded-(--radius-control) border border-border bg-surface">
              <table className="w-full border-collapse text-left text-xs tabular-nums">
                <thead className="bg-surface-subtle text-fg">
                  <tr>
                    {b.head.map((cell, ci) => (
                      <th key={ci} className="whitespace-nowrap border-b border-border px-2.5 py-1.5 text-meta font-semibold text-fg">
                        <InlineRuns runs={cell} linkMinutes={linkMinutes} />
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {b.rows.map((row, ri) => (
                    <tr key={ri} className="border-b border-border/80 transition-colors last:border-b-0 hover:bg-surface-hover/60">
                      {row.map((cell, ci) => (
                        <td key={ci} className="px-2.5 py-1.5 align-top text-fg-secondary [word-break:keep-all]">
                          <InlineRuns runs={cell} linkMinutes={linkMinutes} />
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        }
        if (b.kind === 'ul' || b.kind === 'ol') {
          const Tag = b.kind
          return (
            <Tag key={i} className={`${b.kind === 'ul' ? 'list-disc' : 'list-decimal'} space-y-1 pl-4 marker:text-fg-muted`}>
              {b.items.map((item, li) => (
                <li key={li}><InlineRuns runs={item} linkMinutes={linkMinutes} /></li>
              ))}
            </Tag>
          )
        }
        return (
          <p key={i} className="whitespace-pre-wrap">
            {b.lines.map((line, li) => (
              <Fragment key={li}>
                {li > 0 && <br />}
                <InlineRuns runs={line} linkMinutes={linkMinutes} />
              </Fragment>
            ))}
          </p>
        )
      })}
    </div>
  )
}
