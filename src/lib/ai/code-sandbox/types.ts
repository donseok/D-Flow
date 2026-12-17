export interface SandboxLimits {
  /** 화면 함수 대기 시간을 제외한 순수 계산 시간(ms). */
  computeMs?: number
  /** 실행 전체 시간(ms). */
  totalMs?: number
  /** 이름별 상한이 없는 함수들의 합계 호출 상한. */
  maxCalls?: number
  /** 함수 이름별 호출 상한. */
  maxCallsByName?: Readonly<Record<string, number>>
}

export const SANDBOX_DEFAULT_LIMITS: Required<Omit<SandboxLimits, 'maxCallsByName'>> = {
  computeMs: 5_000,
  totalMs: 60_000,
  maxCalls: 200,
}

export type SandboxFailureKind = 'timeout' | 'limit' | 'error' | 'aborted' | 'unavailable'

export type SandboxResult =
  | { ok: true; value: unknown }
  | { ok: false; kind: SandboxFailureKind; error: string }

export interface SandboxChannel {
  post(message: unknown): void
  onMessage(cb: (message: unknown) => void): void
  close(): void
}

export interface RunInSandboxOptions {
  functions: readonly string[]
  call: (name: string, args: unknown[]) => unknown | Promise<unknown>
  signal?: AbortSignal
  limits?: SandboxLimits
  openChannel?: () => Promise<SandboxChannel>
}
