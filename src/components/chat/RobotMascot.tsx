/* eslint-disable @next/next/no-img-element */

export const ASSISTANT_AVATAR_SRC = '/assistant/avatar.webp'

// AI 도우미 아바타 — 단아한 20대 한국 여성 스튜디오 실사 포트레이트(256x256 WebP).
// 크기는 className(h-_, w-_)으로 조절하고 label 은 호출자가 준다(ASSISTANT_NAME.ko).
export function RobotMascot({ className, label }: { className?: string; label: string }) {
  const hasRounded = /\brounded(?:$|-)/.test(className ?? '')
  return (
    <img
      src={ASSISTANT_AVATAR_SRC}
      alt={label}
      decoding="async"
      draggable={false}
      className={`${hasRounded ? '' : 'rounded-full '}object-cover object-top select-none ${className ?? ''}`.trim()}
    />
  )
}
