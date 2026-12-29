// src/components/agents/portraitPool.ts — 수십 명 규모 프로젝트까지 확장 가능한 정적 실사 포트레이트 풀.
// 런타임 외부 API 호출·비용 0원. public/agent-portraits/*.webp 에 인물을 추가하고 PORTRAIT_POOL 에
// 한 줄만 등록하면 agentId(seed) FNV-1a 해시가 자동으로 전체 풀에 균등·결정적으로 배정한다.
import { fnv1a32, type AnimName, type CharacterName } from '@/lib/domain/seatState'

export interface PortraitProfile {
  /** 고유 인물 ID (예: p01 · p02 … p30). */
  id: string
  /** 기본 업무 포즈(필수). 나머지 표정 포즈는 있으면 쓰고 없으면 자연스럽게 기본 컷으로 폴백한다. */
  work: string
  relax?: string
  blocked?: string
  stale?: string
}

export const EMPTY_PORTRAIT = '/agent-portraits/empty.webp'

/**
 * 20대 여성 스튜디오 실사 인물 풀(340x310 3.3x 레티나 WebP, 장당 ~15KB).
 * seed 가 없는 구형 호출부·단위 테스트는 CharacterName(5종)마다 정해 둔 인물(LEGACY_ID)로 폴백한다.
 * 인원을 24~36명 이상으로 늘릴 때는 이 배열 끝에 항목만 추가하면 된다.
 */
export const PORTRAIT_POOL: readonly PortraitProfile[] = [
  {
    id: 'p01', // bot — 지우 (스카이블루 셔츠 · 화이트 헤드폰)
    work: '/agent-portraits/bot-work.webp',
    relax: '/agent-portraits/bot-relax.webp',
    blocked: '/agent-portraits/bot-blocked.webp',
  },
  {
    id: 'p02', // cat — 하린 (세이지 틸 가디건 · 슬림 안경 · 4종 포즈)
    work: '/agent-portraits/cat-work.webp',
    relax: '/agent-portraits/cat-relax.webp',
    blocked: '/agent-portraits/cat-blocked.webp',
    stale: '/agent-portraits/cat-stale.webp',
  },
  {
    id: 'p05', // human_f — 서연 (하이 포니테일 · 아이보리 블레이저 시크룩)
    work: '/agent-portraits/human_f-work.webp',
    relax: '/agent-portraits/human_f-relax.webp',
    blocked: '/agent-portraits/human_f-blocked.webp',
  },
  {
    id: 'p06', // 수아 (웨이브 중단발 · 크림 니트 가디건)
    work: '/agent-portraits/p06-work.webp',
    relax: '/agent-portraits/p06-relax.webp',
    blocked: '/agent-portraits/p06-blocked.webp',
  },
  {
    id: 'p08', // 지민 (블랙 칼단발 · 더스티 라벤더 셔츠 · 4종 포즈)
    work: '/agent-portraits/p08-work.webp',
    relax: '/agent-portraits/p08-relax.webp',
    blocked: '/agent-portraits/p08-blocked.webp',
    stale: '/agent-portraits/p08-stale.webp',
  },
  {
    id: 'p10', // 유진 (로우 번 · 테라코타 니트)
    work: '/agent-portraits/p10-work.webp',
    relax: '/agent-portraits/p10-relax.webp',
    blocked: '/agent-portraits/p10-blocked.webp',
  },
  {
    id: 'p12', // 예린 (애쉬 브라운 하이 번 · 버건디 리브드 터틀넥)
    work: '/agent-portraits/p12-work.webp',
    blocked: '/agent-portraits/p12-blocked.webp',
  },
  {
    id: 'p13', // 채원 (허니 브라운 롱 웨이브 · 네이비 스트라이프 니트)
    work: '/agent-portraits/p13-work.webp',
    blocked: '/agent-portraits/p13-blocked.webp',
  },
  {
    id: 'p14', // 소윤 (다크 브라운 숏컷 픽시 · 머스타드 니트 베스트 · 화이트 셔츠)
    work: '/agent-portraits/p14-work.webp',
    blocked: '/agent-portraits/p14-blocked.webp',
  },
  {
    id: 'p15', // 나연 (블랙 반묶음 집게핀 · 클리어 뿔테 안경 · 민트 블루 블라우스)
    work: '/agent-portraits/p15-work.webp',
    blocked: '/agent-portraits/p15-blocked.webp',
  },
  {
    id: 'p16', // 다은 (초코 브라운 사이드 브레이드 · 라이트 데님 재킷)
    work: '/agent-portraits/p16-work.webp',
    blocked: '/agent-portraits/p16-blocked.webp',
  },
  {
    id: 'p17', // 혜진 (블루블랙 허쉬컷 · 차콜 스웨트셔츠 · 베이지 헤드폰)
    work: '/agent-portraits/p17-work.webp',
    blocked: '/agent-portraits/p17-blocked.webp',
  },
  {
    id: 'p18', // 시은 (블랙 롱 스트레이트 · 실버 헤어핀 · 코랄 핑크 가디건)
    work: '/agent-portraits/p18-work.webp',
    blocked: '/agent-portraits/p18-blocked.webp',
  },
  {
    id: 'p19', // 보라 (딥 와인 브라운 레이어드 · 로열 블루 옥스포드 셔츠)
    work: '/agent-portraits/p19-work.webp',
    blocked: '/agent-portraits/p19-blocked.webp',
  },
  {
    id: 'p20', // 지안 (블랙 풀뱅 칼단발 · 크림 케이블 니트)
    work: '/agent-portraits/p20-work.webp',
    blocked: '/agent-portraits/p20-blocked.webp',
  },
  {
    id: 'p21', // 가은 (체스트넛 C컬 중단발 · 포레스트 그린 피케 니트)
    work: '/agent-portraits/p21-work.webp',
    blocked: '/agent-portraits/p21-blocked.webp',
  },
  {
    id: 'p22', // 연서 (밀크티 브라운 웨이브 단발 · 톨토이즈 안경 · 네이비 트위드 재킷)
    work: '/agent-portraits/p22-work.webp',
    blocked: '/agent-portraits/p22-blocked.webp',
  },
  {
    id: 'p23', // 아린 (에스프레소 로우 포니테일 · 오트밀 하프집 스웨트셔츠)
    work: '/agent-portraits/p23-work.webp',
    blocked: '/agent-portraits/p23-blocked.webp',
  },
  {
    id: 'p24', // 세아 (카라멜 브라운 반묶음 리본 · 버터 옐로우 가디건)
    work: '/agent-portraits/p24-work.webp',
    blocked: '/agent-portraits/p24-blocked.webp',
  },
  {
    id: 'p25', // 유나 (애쉬 블랙 롱 레이어드 · 골드 육각 안경 · 블랙 블레이저)
    work: '/agent-portraits/p25-work.webp',
    blocked: '/agent-portraits/p25-blocked.webp',
  },
  {
    id: 'p26', // 수빈 (다크 브라운 히피펌 · 세이지 그린 후드집업 · 이어버드)
    work: '/agent-portraits/p26-work.webp',
    blocked: '/agent-portraits/p26-blocked.webp',
  },
  {
    id: 'p27', // 효진 (다크 브라운 단발 C컬 · 베이지 헤어밴드 · 더스티 블루 니트)
    work: '/agent-portraits/p27-work.webp',
    blocked: '/agent-portraits/p27-blocked.webp',
  },
  {
    id: 'p28', // 민서 (블랙 롱 웨이브 · 네이비 체크 플란넬 오버셔츠)
    work: '/agent-portraits/p28-work.webp',
    blocked: '/agent-portraits/p28-blocked.webp',
  },
  {
    id: 'p29', // 은채 (모카 브라운 중단발 시스루뱅 · 로즈 베이지 블라우스)
    work: '/agent-portraits/p29-work.webp',
    blocked: '/agent-portraits/p29-blocked.webp',
  },
  {
    id: 'p30', // 주희 (다크 브라운 업두 · 블랙 원형 안경 · 네이비 케이블 베스트)
    work: '/agent-portraits/p30-work.webp',
    blocked: '/agent-portraits/p30-blocked.webp',
  },
  {
    id: 'p31', // 소라 (애쉬 브라운 숏단발 · 파우더 블루 맨투맨)
    work: '/agent-portraits/p31-work.webp',
    blocked: '/agent-portraits/p31-blocked.webp',
  },
  {
    id: 'p32', // 하은 (딥 브라운 롱 스트레이트 · 에메랄드 틸 니트 · 실버 헤드폰)
    work: '/agent-portraits/p32-work.webp',
    blocked: '/agent-portraits/p32-blocked.webp',
  },
  {
    id: 'p33', // 서현 (블랙 로우 번 · 사각 반무테 안경 · 올리브 카키 유틸리티 셔츠)
    work: '/agent-portraits/p33-work.webp',
    blocked: '/agent-portraits/p33-blocked.webp',
  },
  {
    id: 'p34', // 미소 (초코 브라운 풀뱅 롱 스트레이트 · 페리윙클 라일락 브이넥 니트)
    work: '/agent-portraits/p34-work.webp',
    blocked: '/agent-portraits/p34-blocked.webp',
  },
  {
    id: 'p35', // 채린 (코퍼 브라운 반묶음 번 · 모브 플럼 가디건 · 아이보리 티)
    work: '/agent-portraits/p35-work.webp',
    blocked: '/agent-portraits/p35-blocked.webp',
  },
  {
    id: 'p36', // 다현 (다크 브라운 레이어드 단발 · 헤더 그레이 하프집 카라 니트 · 화이트 이어버드)
    work: '/agent-portraits/p36-work.webp',
    blocked: '/agent-portraits/p36-blocked.webp',
  },
  {
    id: 'p37', // 지혜 (딥 네이비블랙 울프컷 · 다크브론즈 원형 안경 · 슬레이트 블루 니트 베스트)
    work: '/agent-portraits/p37-work.webp',
    blocked: '/agent-portraits/p37-blocked.webp',
  },
  {
    id: 'p38', // 예지 (오번 브라운 컬리 중단발 · 톨토이즈 헤어핀 · 번트 시에나 모크넥 니트)
    work: '/agent-portraits/p38-work.webp',
    blocked: '/agent-portraits/p38-blocked.webp',
  },
  {
    id: 'p39', // 세영 (다크 에스프레소 칼단발 · 톨토이즈 사각 안경 · 크림·포레스트 스트라이프 럭비 니트)
    work: '/agent-portraits/p39-work.webp',
    blocked: '/agent-portraits/p39-blocked.webp',
  },
  {
    id: 'p40', // 현아 (제트블랙 하이 번 · 실버 헤드폰 · 차콜 플리스 집업 · 세이지 민트 티)
    work: '/agent-portraits/p40-work.webp',
    blocked: '/agent-portraits/p40-blocked.webp',
  },
  {
    id: 'p41', // 정원 (제트블랙 숏 픽시보브 · 블랙 반무테 안경 · 포레스트 올리브 맨투맨)
    work: '/agent-portraits/p41-work.webp',
    blocked: '/agent-portraits/p41-blocked.webp',
  },
  {
    id: 'p42', // 소민 (버건디 에스프레소 로우 포니테일 · 실버 이어커프 · 웜 카멜 카라 니트)
    work: '/agent-portraits/p42-work.webp',
    blocked: '/agent-portraits/p42-blocked.webp',
  },
  {
    id: 'p43', // 은서 (체리 브라운 레이어드 · 골드 원형 안경 · 버터크림 케이블 가디건 · 화이트 티)
    work: '/agent-portraits/p43-work.webp',
    blocked: '/agent-portraits/p43-blocked.webp',
  },
  {
    id: 'p44', // 지유 (다크 애쉬 C컬 중단발 · 진주 이어링 · 딥 틸 보트넥 니트)
    work: '/agent-portraits/p44-work.webp',
    blocked: '/agent-portraits/p44-blocked.webp',
  },
  {
    id: 'p45', // 하영 (체스트넛 시스루뱅 단발 · 실버 메탈 안경 · 파스텔 피치 옥스포드 셔츠)
    work: '/agent-portraits/p45-work.webp',
    blocked: '/agent-portraits/p45-blocked.webp',
  },
]

/** CharacterName(5종) → 인물. 남성 인물을 뺀 뒤(2026-12-23) dog·human_m 은 자세 사진이 많은 다른 인물이 맡는다. */
const LEGACY_ID: Record<CharacterName, string> = { bot: 'p01', cat: 'p02', dog: 'p08', human_m: 'p10', human_f: 'p05' }

/** 해시 뒤섞기(murmur3 fmix32) — w1·w2·w3 처럼 끝 글자만 다른 시드도 100인 풀에 고르게 흩어지게. */
function mixHash(s: string): number {
  let h = fnv1a32(s)
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b) >>> 0
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0
  return (h ^ (h >>> 16)) >>> 0
}

/**
 * seed(agentId 등 고유 신원)가 있으면 전체 PORTRAIT_POOL 에서 결정적으로 인물을 고른다.
 * 같은 에이전트는 평면도 · 상태 레인 · 에이전트 보기 어디서든 항상 같은 인물이다.
 * seed 가 비어 있으면 기존 CharacterName(5종) 기준 인물로 폴백한다.
 */
export function pickPortrait(character: CharacterName, seed?: string | null): PortraitProfile {
  const key = seed?.trim()
  if (key) return PORTRAIT_POOL[mixHash(key) % PORTRAIT_POOL.length]
  return PORTRAIT_POOL.find(p => p.id === LEGACY_ID[character]) ?? PORTRAIT_POOL[0]
}

/** 인물의 현재 동작에 가장 어울리는 실사 포트레이트 경로를 고른다. */
export function portraitSrc(profile: PortraitProfile, anim: AnimName): string {
  if (anim === 'empty') return EMPTY_PORTRAIT
  switch (anim) {
    case 'idle_coffee':
    case 'idle_stretch':
    case 'idle_look':
    case 'done':
      return profile.relax ?? profile.work
    case 'blocked':
      return profile.blocked ?? profile.relax ?? profile.work
    case 'stale':
      return profile.stale ?? profile.work
    default:
      return profile.work
  }
}
