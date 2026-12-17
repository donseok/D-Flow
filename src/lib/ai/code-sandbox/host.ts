import { SANDBOX_ATTRIBUTE, SANDBOX_FRAME_HTML } from './frame-source'
import {
  SANDBOX_DEFAULT_LIMITS,
  type RunInSandboxOptions,
  type SandboxChannel,
  type SandboxFailureKind,
  type SandboxResult,
} from './types'

const READY_TIMEOUT_MS = 5_000
const JUNK_MAX = 200

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e))

export function openSandboxFrame(): Promise<SandboxChannel> {
  return new Promise((resolve, reject) => {
    const frame = document.createElement('iframe')
    frame.setAttribute('sandbox', SANDBOX_ATTRIBUTE)
    frame.setAttribute('aria-hidden', 'true')
    frame.setAttribute('referrerpolicy', 'no-referrer')
    frame.tabIndex = -1
    frame.style.display = 'none'
    let listener: ((message: unknown) => void) | null = null
    let ready = false
    const close = () => {
      clearTimeout(timer)
      window.removeEventListener('message', handle)
      frame.remove()
      listener = null
    }
    const handle = (event: MessageEvent) => {
      if (event.source == null || event.source !== frame.contentWindow) return
      if (!ready) {
        if (!isRecord(event.data) || event.data.t !== 'ready') return
        ready = true
        clearTimeout(timer)
        resolve({
          post: message => frame.contentWindow?.postMessage(message, '*'),
          onMessage: cb => { listener = cb },
          close,
        })
        return
      }
      listener?.(event.data)
    }
    const timer = setTimeout(() => {
      close()
      reject(new Error('코드 실행 자리를 열지 못했습니다.'))
    }, READY_TIMEOUT_MS)
    window.addEventListener('message', handle)
    frame.srcdoc = SANDBOX_FRAME_HTML
    document.body.append(frame)
  })
}

export async function runInSandbox(code: string, opts: RunInSandboxOptions): Promise<SandboxResult> {
  const limits = { ...SANDBOX_DEFAULT_LIMITS, ...opts.limits }
  const { signal } = opts
  const aborted: SandboxResult = { ok: false, kind: 'aborted', error: '멈췄습니다.' }
  if (signal?.aborted) return aborted

  let channel: SandboxChannel
  try {
    channel = await (opts.openChannel ?? openSandboxFrame)()
  } catch (e) {
    return { ok: false, kind: 'unavailable', error: errorText(e) }
  }
  if (signal?.aborted) {
    channel.close()
    return aborted
  }

  const allowed = new Set(opts.functions)
  return new Promise<SandboxResult>(resolve => {
    let finished = false
    let calls = 0
    let pending = 0
    let junk = 0
    const countByName = new Map<string, number>()
    const seenIds = new Set<number>()
    let computeLeft = limits.computeMs
    let computeStart = 0
    let computeTimer: ReturnType<typeof setTimeout> | null = null

    const finish = (result: SandboxResult) => {
      if (finished) return
      finished = true
      if (computeTimer !== null) clearTimeout(computeTimer)
      clearTimeout(totalTimer)
      signal?.removeEventListener('abort', onAbort)
      channel.close()
      resolve(result)
    }
    const fail = (kind: SandboxFailureKind, error: string) => finish({ ok: false, kind, error })
    const startCompute = () => {
      if (finished) return
      computeStart = Date.now()
      computeTimer = setTimeout(
        () => fail('timeout', `계산이 ${limits.computeMs / 1000}초를 넘어 멈췄습니다.`),
        Math.max(0, computeLeft),
      )
    }
    const pauseCompute = () => {
      if (computeTimer === null) return
      clearTimeout(computeTimer)
      computeTimer = null
      computeLeft -= Date.now() - computeStart
    }
    const onAbort = () => finish(aborted)
    const totalTimer = setTimeout(() => fail('timeout', `실행이 ${limits.totalMs / 1000}초를 넘어 멈췄습니다.`), limits.totalMs)
    signal?.addEventListener('abort', onAbort, { once: true })

    const reply = (id: number, body: { ok: true; value: unknown } | { ok: false; error: string }) => {
      if (finished) return
      pending -= 1
      if (pending === 0) startCompute()
      try {
        channel.post({ t: 'ret', id, ...body })
      } catch (e) {
        channel.post({ t: 'ret', id, ok: false, error: `결과를 넘길 수 없습니다: ${errorText(e)}` })
      }
    }

    const dropped = () => {
      junk += 1
      if (junk > JUNK_MAX) fail('limit', '쓸 수 없는 메시지가 너무 많습니다.')
    }

    const handleCall = (message: Record<string, unknown>) => {
      const { id, name, args } = message
      if (typeof id !== 'number' || !Number.isSafeInteger(id) || seenIds.has(id) || typeof name !== 'string' || !Array.isArray(args)) {
        return dropped()
      }
      seenIds.add(id)
      const n = (countByName.get(name) ?? 0) + 1
      countByName.set(name, n)
      const byName = limits.maxCallsByName
      const max = byName && Object.prototype.hasOwnProperty.call(byName, name) ? byName[name] : undefined
      if (max !== undefined) {
        if (n > max) return fail('limit', `screen.${name} 을 ${max}번 넘게 불렀습니다.`)
      } else {
        calls += 1
        if (calls > limits.maxCalls) return fail('limit', `화면 함수를 ${limits.maxCalls}번 넘게 불렀습니다.`)
      }
      if (pending === 0) pauseCompute()
      pending += 1
      if (!allowed.has(name)) return reply(id, { ok: false, error: `쓸 수 없는 함수입니다: ${name}` })
      let work: Promise<unknown>
      try {
        work = Promise.resolve(opts.call(name, args))
      } catch (e) {
        work = Promise.reject(e)
      }
      work.then(
        value => reply(id, { ok: true, value }),
        e => reply(id, { ok: false, error: errorText(e) }),
      )
    }

    channel.onMessage(message => {
      if (finished) return
      if (!isRecord(message)) return dropped()
      if (message.t === 'call') handleCall(message)
      else if (message.t === 'done') {
        if (pending > 0) return fail('error', '끝나지 않은 화면 함수 호출이 있습니다. 모두 await 하세요.')
        if (message.json === undefined) return finish({ ok: true, value: undefined })
        if (typeof message.json !== 'string') return dropped()
        try {
          finish({ ok: true, value: JSON.parse(message.json) })
        } catch {
          fail('error', '결과를 읽을 수 없습니다.')
        }
      } else if (message.t === 'fail') {
        fail('error', typeof message.error === 'string' ? message.error.slice(0, 2_000) : '오류')
      } else if (message.t === 'unavailable') {
        fail('unavailable', typeof message.error === 'string' ? message.error.slice(0, 500) : '실행할 수 없습니다.')
      } else {
        dropped()
      }
    })
    startCompute()
    channel.post({ t: 'run', code, functions: [...opts.functions] })
  })
}
