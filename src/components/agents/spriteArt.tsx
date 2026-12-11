// src/components/agents/spriteArt.tsx — 상태별 벡터 VFX 오버레이와 모션 클래스 매핑.
// 실사 인물 풀 선택은 portraitPool.ts 가 맡고, 여기서는 13종 상태에 맞춘 순수 패스 VFX 배지를 그린다.
import type { AnimName } from '@/lib/domain/seatState'
import s from './sprite.module.css'

/** 상태별 프레임 위 선명한 벡터 VFX·배지 오버레이(viewBox 0 0 118 108, 순수 패스 — <text> 없음). */
export function StateFx({ anim }: { anim: AnimName }) {
  switch (anim) {
    case 'typing':
      return (
        <g>
          {/* 우하단 라이브 코딩 시그널 캡슐 */}
          <rect x="82" y="80" width="26" height="17" rx="8.5" fill="#101828" fillOpacity="0.86" stroke="#5BD7E7" strokeWidth="1.5" />
          <path d="M91.5 85.2 L88.3 88.5 L91.5 91.8 M98.5 85.2 L101.7 88.5 L98.5 91.8" fill="none" stroke="#5BD7E7" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
          <circle cx="95" cy="88.5" r="1.25" fill="#FFFFFF" className={s.livePulse} />
        </g>
      )

    case 'design':
      return (
        <g>
          {/* 우하단 바이올렛 설계 펜 배지 */}
          <circle cx="96" cy="87" r="11.5" fill="#7C3AED" stroke="#FFFFFF" strokeWidth="2" />
          <path d="M91.5 91.5 L93.2 86.8 L98.6 81.4 L101.6 84.4 L96.2 89.8 Z" fill="none" stroke="#FFFFFF" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" />
        </g>
      )

    case 'verify':
      return (
        <g>
          {/* 우하단 에메랄드 검증 돋보기 배지 */}
          <circle cx="96" cy="87" r="11.5" fill="#10B981" stroke="#FFFFFF" strokeWidth="2" />
          <circle cx="94.5" cy="85.5" r="4.3" fill="none" stroke="#FFFFFF" strokeWidth="1.8" />
          <line x1="97.8" y1="88.8" x2="101.2" y2="92.2" stroke="#FFFFFF" strokeWidth="2" strokeLinecap="round" />
        </g>
      )

    case 'refactor':
      return (
        <g>
          {/* 반짝이는 4각 스파클 3개 */}
          <path d="M96 14 L97.6 18.4 L102 20 L97.6 21.6 L96 26 L94.4 21.6 L90 20 L94.4 18.4 Z" fill="#2DD4BF" stroke="#FFFFFF" strokeWidth="1.1" className={s.spark1} />
          <path d="M18 19 L19.2 22.4 L22.6 23.6 L19.2 24.8 L18 28.2 L16.8 24.8 L13.4 23.6 L16.8 22.4 Z" fill="#F5C451" stroke="#FFFFFF" strokeWidth="0.9" className={s.spark2} />
          <circle cx="96" cy="87" r="11.5" fill="#0D9488" stroke="#FFFFFF" strokeWidth="2" />
          <path d="M96 81.2 L97.5 85.2 L101.5 86.8 L97.5 88.4 L96 92.4 L94.5 88.4 L90.5 86.8 L94.5 85.2 Z" fill="#FFFFFF" />
        </g>
      )

    case 'idle_coffee':
      return (
        <g>
          {/* 피어오르는 부드러운 커피 김 2줄 + 우하단 따뜻한 머그 칩 */}
          <path d="M89 72 C87.2 68.5, 90.8 65.5, 89 62" fill="none" stroke="#FFFFFF" strokeWidth="2" strokeLinecap="round" className={s.steam1} />
          <path d="M95.5 72.5 C93.8 69, 97.4 66, 95.5 62.5" fill="none" stroke="#FFFFFF" strokeWidth="2" strokeLinecap="round" className={s.steam2} />
          <circle cx="96" cy="87" r="11.5" fill="#F0B068" stroke="#FFFFFF" strokeWidth="2" />
          <rect x="90.6" y="83" width="8.2" height="7.6" rx="1.8" fill="#FFFFFF" />
          <path d="M98.8 84.6 C101.4 84.6, 101.4 88.8, 98.8 88.8" fill="none" stroke="#FFFFFF" strokeWidth="1.6" strokeLinecap="round" />
        </g>
      )

    case 'idle_stretch':
      return (
        <g>
          <circle cx="96" cy="87" r="11.5" fill="#F0B068" stroke="#FFFFFF" strokeWidth="2" />
          <path d="M91.5 89.2 Q96 84 100.5 89.2" fill="none" stroke="#FFFFFF" strokeWidth="1.9" strokeLinecap="round" />
          <circle cx="93.2" cy="84.4" r="1.2" fill="#FFFFFF" />
          <circle cx="98.8" cy="84.4" r="1.2" fill="#FFFFFF" />
        </g>
      )

    case 'idle_look':
      return (
        <g>
          {/* 우하단 차분한 대기·감시 녹색 점 */}
          <circle cx="99" cy="89" r="5.5" fill="#3F8F58" stroke="#FFFFFF" strokeWidth="2" />
        </g>
      )

    case 'blocked':
      return (
        <g className={s.badgeFloat}>
          {/* 우상단 앰버 물음표 말풍선(순수 패스 ?) */}
          <rect x="85" y="10" width="24" height="23" rx="8.5" fill="#FFFBEB" stroke="#F59E0B" strokeWidth="2.1" />
          <path d="M90.5 32 L87 36.8 L94.8 33 Z" fill="#FFFBEB" stroke="#F59E0B" strokeWidth="1.8" strokeLinejoin="round" />
          <rect x="87" y="29.4" width="10" height="3.2" fill="#FFFBEB" />
          <path d="M94.2 18.6 C94.2 16.4, 96 15.2, 97.5 15.2 C99.3 15.2, 100.4 16.4, 100.4 17.9 C100.4 19.7, 97.3 20.4, 97.3 22.5" fill="none" stroke="#B45309" strokeWidth="2.35" strokeLinecap="round" />
          <circle cx="97.3" cy="26.4" r="1.45" fill="#B45309" />
        </g>
      )

    case 'stale':
      return (
        <g fill="none" strokeLinecap="round" strokeLinejoin="round">
          {/* 우상단 떠오르는 Zzz 3단계(흰색 외곽 후광 포함) */}
          <g className={s.zzz1}>
            <path d="M80 39 L85.5 39 L80 44.5 L85.5 44.5" stroke="#FFFFFF" strokeWidth="3.6" />
            <path d="M80 39 L85.5 39 L80 44.5 L85.5 44.5" stroke="#5DB1E5" strokeWidth="1.9" />
          </g>
          <g className={s.zzz2}>
            <path d="M88 28.5 L94.8 28.5 L88 35.3 L94.8 35.3" stroke="#FFFFFF" strokeWidth="3.9" />
            <path d="M88 28.5 L94.8 28.5 L88 35.3 L94.8 35.3" stroke="#3B82F6" strokeWidth="2.1" />
          </g>
          <g className={s.zzz3}>
            <path d="M97.5 17.5 L105.5 17.5 L97.5 25.5 L105.5 25.5" stroke="#FFFFFF" strokeWidth="4.2" />
            <path d="M97.5 17.5 L105.5 17.5 L97.5 25.5 L105.5 25.5" stroke="#2456E6" strokeWidth="2.35" />
          </g>
        </g>
      )

    case 'rejected':
      return (
        <g>
          {/* 우상단 식은땀 물방울 */}
          <g className={s.sweat}>
            <path d="M99 16 C99 16, 102.6 21.4, 102.6 23.8 C102.6 25.8, 101 27.4, 99 27.4 C97 27.4, 95.4 25.8, 95.4 23.8 C95.4 21.4, 99 16, 99 16 Z" fill="#FFFFFF" stroke="#FFFFFF" strokeWidth="2.4" />
            <path d="M99 16 C99 16, 102.6 21.4, 102.6 23.8 C102.6 25.8, 101 27.4, 99 27.4 C97 27.4, 95.4 25.8, 95.4 23.8 C95.4 21.4, 99 16, 99 16 Z" fill="#38BDF8" stroke="#0284C7" strokeWidth="1.25" />
          </g>
          {/* 우하단 코랄 반려 도장(순수 패스 ✕) */}
          <circle cx="96" cy="87" r="11.5" fill="#D8563E" stroke="#FFFFFF" strokeWidth="2" />
          <path d="M91.8 82.8 L100.2 91.2 M100.2 82.8 L91.8 91.2" stroke="#FFFFFF" strokeWidth="2.3" strokeLinecap="round" />
        </g>
      )

    case 'done':
      return (
        <g>
          {/* 우상단 에메랄드 완료 체크 메달 */}
          <circle cx="97" cy="21" r="11.2" fill="#10B981" stroke="#FFFFFF" strokeWidth="2.1" />
          <path d="M92 21.2 L95.4 24.6 L102.2 17.6" fill="none" stroke="#FFFFFF" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
        </g>
      )

    case 'waiting':
      return (
        <g>
          {/* 우하단 선행 대기 3점 캡슐 */}
          <rect x="78" y="80" width="30" height="16" rx="8" fill="#EAF0FF" stroke="#2456E6" strokeWidth="1.5" strokeDasharray="2.8 2" />
          <circle cx="87" cy="88" r="2" fill="#2456E6" className={s.waitDot1} />
          <circle cx="93" cy="88" r="2" fill="#2456E6" className={s.waitDot2} />
          <circle cx="99" cy="88" r="2" fill="#2456E6" className={s.waitDot3} />
        </g>
      )

    case 'empty':
      return (
        <g>
          {/* 우하단 잔잔한 스탠바이 LED 점 */}
          <circle cx="99" cy="89" r="4.2" fill="#FFFFFF" fillOpacity="0.9" />
          <circle cx="99" cy="89" r="2.4" fill="#5BD7E7" className={s.standbyLed} />
        </g>
      )

    default:
      return null
  }
}

/** 동작 이름 → CSS 애니메이션 상태 클래스 매핑. */
export const ANIM_CLASS: Record<AnimName, string> = {
  typing: s.animTyping,
  design: s.animDesign,
  verify: s.animVerify,
  refactor: s.animRefactor,
  idle_coffee: s.animCoffee,
  idle_stretch: s.animStretch,
  idle_look: s.animLook,
  blocked: s.animBlocked,
  stale: s.animStale,
  rejected: s.animRejected,
  done: s.animDone,
  waiting: s.animWaiting,
  empty: s.animEmpty,
}

export const SPRITE_CLASSES = s
