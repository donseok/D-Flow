import styles from './lockReasons.module.css'

/** 잠긴 단추의 사유를 행 아래 작은 글로 — 터치 기기에서만 보인다(lockReasons.module.css). 같은 사유는 한 번만, 없으면 그리지 않는다.
 *  단추의 title(풍선 글)은 그대로 둔다 — PC 와 시험이 그것을 쓴다. */
export function LockReasons({ reasons }: { reasons: Array<string | null | undefined | false> }) {
  const list = [...new Set(reasons.filter((r): r is string => !!r))]
  if (!list.length) return null
  return (
    <div data-lock-reasons className={styles.reasons}>
      {list.map(r => <p key={r} className="text-meta leading-snug text-fg-muted">{r}</p>)}
    </div>
  )
}
