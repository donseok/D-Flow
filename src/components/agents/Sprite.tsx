// src/components/agents/Sprite.tsx — D-Flow 확장형 실사 20대 스튜디오 에이전트 렌더러.
// seed(agentId 등)가 주어지면 수십 명 규모로 확장 가능한 정적 풀(PORTRAIT_POOL)에서
// FNV-1a 해시로 결정적 배정하고, 없으면 기존 CharacterName(5종) 기준 인물로 폴백한다.
'use client'
import type { AnimName, CharacterName } from '@/lib/domain/seatState'
import { EMPTY_PORTRAIT, pickPortrait, portraitSrc } from './portraitPool'
import { ANIM_CLASS, SPRITE_CLASSES as s, StateFx } from './spriteArt'
import css from './seatmap.module.css'

/** 방향성이 있는 글자·기호(? · Zzz · ✕ · ✓)가 그려진 동작 — 오른쪽 줄에서 좌우 반전을 되돌린다. */
const HAS_GLYPH: ReadonlySet<AnimName> = new Set<AnimName>(['blocked', 'stale', 'rejected', 'done'])

/** 완료(done)는 움직이는 WAIT idle 과 구분되도록 차분히 멈춘 포즈를 쓴다. */
const STILL_ANIM: ReadonlySet<AnimName> = new Set<AnimName>(['done'])

export function Sprite({
  character,
  anim,
  seed,
  reduceMotion = false,
}: {
  character: CharacterName
  anim: AnimName
  /** 에이전트 고유 신원(예: seat.agent · desk.raw) — 있으면 전체 PORTRAIT_POOL 에서 결정적 배정. */
  seed?: string | null
  reduceMotion?: boolean
}) {
  const isStill = reduceMotion || STILL_ANIM.has(anim)
  const isEmpty = anim === 'empty'
  const profile = isEmpty ? null : pickPortrait(character, seed)
  const src = profile ? portraitSrc(profile, anim) : EMPTY_PORTRAIT

  return (
    <span
      data-sprite=""
      data-character={isEmpty ? 'empty' : character}
      data-portrait={profile ? profile.id : 'empty'}
      data-anim={anim}
      data-still={isStill ? '1' : undefined}
      data-glyph={HAS_GLYPH.has(anim) ? '1' : undefined}
      data-ghost={anim === 'waiting' ? '1' : undefined}
      className={`${css.sprite} ${s.wrap} ${ANIM_CLASS[anim]}`}
      aria-hidden="true"
    >
      <span className={s.frame}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={src} alt="" className={s.photo} decoding="async" draggable={false} />
        <span className={s.sheen} />
        <span className={s.glass} />
      </span>
      <svg viewBox="0 0 118 108" className={s.fx} role="presentation" focusable="false">
        <StateFx anim={anim} />
      </svg>
    </span>
  )
}
