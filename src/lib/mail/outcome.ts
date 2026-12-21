import type { DictKey } from '@/lib/i18n/dict'
import type { SkipReason } from '@/lib/mail/recipients'

export interface MeetingNotifyResult {
  ok: boolean
  /** 전송 자체가 불가능했던 사유(사용자에게 그대로 보여줄 수 있는 한국어 문장). */
  error?: string
  /** 메일이 나간 참석자 이름. */
  sentTo: string[]
  /** 제외된 참석자와 이유. */
  skipped: { name: string; reason: SkipReason }[]
}

export type NotifyOutcome =
  /** 전원 성공 — 모달을 닫고 토스트만 띄운다. */
  | { kind: 'toast'; message: string }
  /** 사용자가 읽고 넘겨야 하는 결과 — 모달을 붙잡아 둔다. */
  | { kind: 'panel'; tone: 'warn' | 'error'; message: string }

function fill(template: string, vars: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (_, k: string) => vars[k] ?? '')
}

type T = (key: DictKey) => string

/** 결과 문구 다섯 — 무엇을 저장했는지(회의·변화관리 글)만 다르고 판정은 같다. 제외 사유(meet.notify.reason.*)는 공용이다. */
export interface NotifyCopy {
  failed: DictKey; unknown: DictKey; noneSent: DictKey; sent: DictKey; partial: DictKey
}
export const MEETING_NOTIFY_COPY: NotifyCopy = {
  failed: 'meet.notify.failed', unknown: 'meet.notify.unknown', noneSent: 'meet.notify.noneSent',
  sent: 'meet.notify.sent', partial: 'meet.notify.partial',
}
export const CHANGE_NOTIFY_COPY: NotifyCopy = {
  failed: 'changes.notify.failed', unknown: 'changes.notify.unknown', noneSent: 'changes.notify.noneSent',
  sent: 'changes.notify.sent', partial: 'changes.notify.partial',
}

/**
 * 발송 결과 → 화면 표시 방식.
 * 토스트는 3.5초 뒤 사라지므로 성공에만 쓰고, 나쁜 소식은 패널로 남긴다.
 */
export function describeNotifyResult(res: MeetingNotifyResult, t: T, copy: NotifyCopy = MEETING_NOTIFY_COPY): NotifyOutcome {
  if (!res.ok) {
    return {
      kind: 'panel',
      tone: 'error',
      message: res.error
        ? fill(t(copy.failed), { error: res.error })
        : t(copy.unknown),
    }
  }

  if (res.sentTo.length === 0) {
    return { kind: 'panel', tone: 'warn', message: t(copy.noneSent) }
  }

  if (res.skipped.length === 0) {
    return { kind: 'toast', message: fill(t(copy.sent), { n: String(res.sentTo.length) }) }
  }

  // `as DictKey` 를 붙이지 않는다. 이 템플릿 리터럴이 DictKey 에 그대로 assignable 해야
  // SkipReason 에 새 사유를 추가하고 사전 항목을 빠뜨렸을 때 컴파일 에러로 잡힌다.
  // 캐스트를 달면 그 에러가 지워지고, 대신 사용자 화면에 'meet.notify.reason.bounced'
  // 같은 원문 키가 그대로 찍힌다. 나중에 타입 에러가 나면 캐스트로 덮지 말고 사전에 키를 추가할 것.
  const names = res.skipped
    .map(s => `${s.name}(${t(`meet.notify.reason.${s.reason}`)})`)
    .join(', ')
  return {
    kind: 'panel',
    tone: 'warn',
    message: fill(t(copy.partial), { n: String(res.sentTo.length), names }),
  }
}
