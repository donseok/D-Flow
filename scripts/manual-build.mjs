// 사용자 매뉴얼 원본(src/content/manual/NN-slug.md)을 JSON 으로 묶는다 — 배포 번들이 런타임 파일 읽기·파일 추적에 기대지 않게(스펙 2026-10-16 §4.1).
// 생성물은 커밋한다 — .json 인 이유: 본문의 시간대 예시(Asia/Seoul 등)가 코드의 고정 시간대를 막는 검사(tests/settings/no-runtime-constants, D45)에 .ts 로는 걸린다. 읽는 쪽은 chapters.generated.ts 의 한 줄 import 다.
// 화면 힌트 원천(장 머리말의 screens — 스펙 2026-12-18 §5.1)은 hints.generated.json 으로 따로 뺀다 — 본문 없이 머리말 보강만(브라우저로 가도 되는 크기·내용).
// tests/manual/content.test.ts·hints.test.ts 가 원본과 어긋나면 실패한다 → `npm run manual:build`.
import { readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import yaml from 'js-yaml'

export const MANUAL_DIR = 'src/content/manual'
export const GENERATED_FILE = 'src/content/manual/chapters.generated.json'
export const HINTS_FILE = 'src/content/manual/hints.generated.json'

/** @param {string} root */
function readManual(root) {
  const dir = join(root, MANUAL_DIR)
  const files = readdirSync(dir).filter((f) => f.endsWith('.md')).sort()
  return files.map((file) => ({ file, raw: readFileSync(join(dir, file), 'utf8') }))
}

/** @param {string} [root] */
export function renderGenerated(root = process.cwd()) {
  return JSON.stringify(readManual(root), null, 1) + '\n'
}

const FILE_RE = /^\d{2}-([a-z0-9]+(?:-[a-z0-9]+)*)\.md$/   // parse.ts 의 FILE_RE 와 같은 꼴
const FRONT_RE = /^---\n([\s\S]*?)\n---(?:\n|$)/            // parse.ts 의 머리말 꼴
const GUIDE_KEYS = ['task', 'steps']
const STEP_KEYS = ['say', 'target', 'label', 'wait', 'missing']
const SCREEN_KEYS = ['id', 'desc', 'keywords', 'notFor', 'next', 'tasks', 'terms', 'tests', 'guides']

/** @param {unknown} v */
const isObj = (v) => typeof v === 'object' && v !== null && !Array.isArray(v)

/**
 * 머리말 screens 한 항목 → 생성 JSON 한 항목. 빠진 선택 칸은 빈 값으로 채운다.
 * 값의 뜻(내비 id·절 제목·글자 수)은 여기서 보지 않는다 — validateHints(src/lib/manual/hints.ts)가 시험에서 본다.
 * 여기서는 모양만 본다: 모르는 칸(오타)이 조용히 빠지거나 문자열이 배열 자리에 들어가지 않게.
 * @param {string} file @param {string} chapter @param {unknown} s @param {number} i
 */
function normalizeScreen(file, chapter, s, i) {
  const where = `[manual:hints] ${file}: screens[${i}]`
  if (!isObj(s)) throw new Error(`${where} 는 칸 묶음이어야 한다`)
  for (const k of Object.keys(s)) if (!SCREEN_KEYS.includes(k)) throw new Error(`${where} 모르는 칸 ${k}`)
  /** @param {string} k */
  const str = (k) => {
    if (typeof s[k] !== 'string' || !s[k]) throw new Error(`${where} ${k} 는 비지 않은 글이어야 한다`)
    return s[k]
  }
  /** @param {string} k */
  const list = (k) => {
    const v = s[k] ?? []
    if (!Array.isArray(v)) throw new Error(`${where} ${k} 는 목록이어야 한다`)
    return v
  }
  /** @param {string} k @param {unknown[]} v */
  const strings = (k, v) => {
    if (!v.every((x) => typeof x === 'string')) throw new Error(`${where} ${k} 의 값은 글이어야 한다`)
    return v
  }
  /** @param {string} k @param {unknown[]} v @param {string[]} keys */
  const records = (k, v, keys) => v.map((x) => {
    if (!isObj(x) || Object.keys(x).length !== keys.length || !keys.every((kk) => typeof x[kk] === 'string')) {
      throw new Error(`${where} ${k} 의 항목은 { ${keys.join(', ')} } 꼴이어야 한다`)
    }
    return Object.fromEntries(keys.map((kk) => [kk, x[kk]]))
  })
  /** 각본 — 모양만 본다(칸 이름·글 여부). 길이·한도·task 일치는 validateHints */
  const guides = list('guides').map((g, gi) => {
    const gw = `${where} guides[${gi}]`
    if (!isObj(g)) throw new Error(`${gw} 는 칸 묶음이어야 한다`)
    for (const k of Object.keys(g)) if (!GUIDE_KEYS.includes(k)) throw new Error(`${gw} 모르는 칸 ${k}`)
    if (typeof g.task !== 'string' || !g.task) throw new Error(`${gw} task 는 비지 않은 글이어야 한다`)
    if (!Array.isArray(g.steps)) throw new Error(`${gw} steps 는 목록이어야 한다`)
    const steps = g.steps.map((st, si) => {
      const sw = `${gw} steps[${si}]`
      if (!isObj(st)) throw new Error(`${sw} 는 칸 묶음이어야 한다`)
      for (const k of Object.keys(st)) if (!STEP_KEYS.includes(k)) throw new Error(`${sw} 모르는 칸 ${k}`)
      for (const k of ['say', 'wait']) if (typeof st[k] !== 'string' || !st[k]) throw new Error(`${sw} ${k} 는 비지 않은 글이어야 한다`)
      for (const k of ['target', 'label', 'missing']) if (st[k] !== undefined && typeof st[k] !== 'string') throw new Error(`${sw} ${k} 는 글이어야 한다`)
      // 빠진 선택 칸은 키 없이 둔다(생성물이 조용히 늘지 않게). 순서는 STEP_KEYS 로 고정
      return Object.fromEntries(STEP_KEYS.filter((k) => st[k] !== undefined).map((k) => [k, st[k]]))
    })
    return { task: g.task, steps }
  })
  const terms = s.terms ?? {}
  if (!isObj(terms) || !Object.values(terms).every((x) => typeof x === 'string')) throw new Error(`${where} terms 는 { 낱말: 뜻 } 꼴이어야 한다`)
  return {
    id: str('id'), chapter, desc: str('desc'),
    keywords: strings('keywords', list('keywords')),
    notFor: records('notFor', list('notFor'), ['task', 'screen']),
    next: strings('next', list('next')),
    tasks: strings('tasks', list('tasks')),
    terms,
    tests: records('tests', list('tests'), ['q', 'section']),
    guides,
  }
}

/**
 * 장 머리말의 screens 를 장 순서·화면 순서대로 펼친 JSON. screens 가 없는 장은 건너뛴다.
 * FAILSAFE 스키마로 읽는다 — 모든 값이 글이 되어 `2026`·`true`·`null` 같은 낱말이 숫자·참거짓으로 바뀌지 않는다.
 * @param {string} [root]
 */
export function renderHints(root = process.cwd()) {
  const out = []
  for (const { file, raw } of readManual(root)) {
    const m = FILE_RE.exec(file)
    const fm = FRONT_RE.exec(raw.replace(/^﻿/, '').replace(/\r\n?/g, '\n'))
    if (!m || !fm) continue   // 이름·머리말 오류는 parseChapter 가 장 시험에서 잡는다
    let meta
    try {
      meta = yaml.load(fm[1], { schema: yaml.FAILSAFE_SCHEMA, filename: file })
    } catch (e) {
      throw new Error(`[manual:hints] ${file}: 머리말을 YAML 로 읽지 못했다 — ${e instanceof Error ? e.message : e}`)
    }
    if (!isObj(meta) || meta.screens === undefined || meta.screens === null) continue
    if (!Array.isArray(meta.screens)) throw new Error(`[manual:hints] ${file}: screens 는 목록이어야 한다`)
    meta.screens.forEach((s, i) => out.push(normalizeScreen(file, m[1], s, i)))
  }
  return JSON.stringify(out, null, 1) + '\n'
}

// 심볼릭 링크 경로(/tmp → /private/tmp 등)로 불러도 조용히 아무것도 안 하지 않게 둘 다 실경로로 맞댄다
if (process.argv[1] && realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1])) {
  writeFileSync(join(process.cwd(), GENERATED_FILE), renderGenerated())
  writeFileSync(join(process.cwd(), HINTS_FILE), renderHints())
  console.log(`[manual:build] ${GENERATED_FILE}·${HINTS_FILE} 를 다시 만들었습니다.`)
}
