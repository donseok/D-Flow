#!/usr/bin/env node
// scripts/responsive-audit.mjs — 실제 화면을 폭마다 띄워 반응형 깨짐을 찾는다. 로컬 전용(원격 주소는 거절한다).
//
// 왜: 화면이 깨지는 회귀는 build·lint·vitest 로 잡히지 않는다(2026-07-27 사고 — CLAUDE.md 「브랜치」). 눈으로 봐야 하는데
//     화면 40여 개 × 폭 16개를 사람이 매번 볼 수는 없다. 그래서 "깨졌다"의 뜻 가운데 기계가 잴 수 있는 것을 잰다.
//       fail  가로 넘침(본문 main 이나 문서가 옆으로 스크롤된다) · 잘린 조작 요소(overflow:hidden 인 조상 밖이라 닿을 수 없다)
//             · 화면 밖에 걸친 겹침창(대화상자·메뉴·풍선) · 눌린 글(두어 자 폭으로 세로로 쌓인다) · 다른 요소에 덮인 조작 요소
//       warn  상자 밖으로 삐져나온 글 · 세로로 잘린 글 · 작은 터치 영역 · 확대를 부르는 입력 글자 크기(16px 미만) · 화면을 덮는 고정 줄
//     기계가 못 재는 것(어색한 줄바꿈·정렬)은 함께 남기는 화면 그림을 사람이나 에이전트가 본다.
//     창 크기 바꾸기(--mode resize): 넓게 연 화면을 새로 고치지 않고 줄였다 늘렸다 하면서, 같은 폭으로 새로 연 화면과 배치가 같은지 본다 —
//     다르면 스크립트가 한 번 잰 폭이 창을 따라오지 않는다는 뜻이다.
//
// 앞서 필요한 것: 로컬 스택(npm run db:start)과 앱(NEXT_PUBLIC_APP_URL=http://localhost:3101 npm run dev -- -p 3101), 로컬 계정 하나.
// 사용:
//   AUDIT_EMAIL=… AUDIT_PASSWORD=… node scripts/responsive-audit.mjs [옵션]
//     --base <주소>          앱 주소(기본 http://localhost:3101, env AUDIT_BASE_URL). 로컬 주소만 받는다
//     --out <폴더>           결과 폴더(기본 임시 폴더). results.json · summary.md · shots/*.png
//     --only <id,id…>        대상 id 에 이 글자가 들어간 것만(예: p-wbs,ws-home)
//     --widths <w,w…>        폭 id 만(예: 360,390,1440). 기본은 전부. 1920s(1920×480, 낮고 넓은 창)는 여기서 고를 때만 잰다
//     --mode load|resize|both  기본 load
//     --shots viewport|tall|none  기본 viewport(보이는 화면). tall 은 본문 전체를 한 장 더
//     --states <파일.json>   눌러서 여는 상태(대화상자 등) 목록 — [{ id, target, steps:[{click|clickText|press|wait|eval}] }]
//     --targets <파일.json>  대상 추가·덮어쓰기 — [{ id, path, auth? }]
//     --project <id> --workspace <slug> --minute <id> --topic <id> --chapter <이름>  주소의 빈칸을 직접 정한다(없으면 목록 화면에서 찾는다)
//     --gutter <px>          본문 오른쪽을 이만큼 좁힌다 — 스크롤바가 자리를 차지하는 윈도우 화면 흉내(기본 0, 윈도우는 15)
//     --concurrency <n>      동시에 여는 탭 수(기본 3)
//     --chrome <경로>        크롬 실행 파일(env CHROME_PATH)
// 비밀번호는 env 로만 받고 출력·결과 파일에 남기지 않는다. 화면을 누르는 단계(--states)는 여는 것까지만 한다 — 저장·삭제 단추를 누르는 단계를 적지 않는다.
// 종료 코드: 0 fail 없음 / 1 fail 있음 / 2 실행 오류(앱이 안 떠 있다, 로그인 실패 등 — 화면 판정이 아니다)
import { spawn } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { classifySupabaseUrl } from './lib/targets.mjs'

// ───────────────────────── 대상과 폭 ─────────────────────────
/** 화면 목록 — 주소의 {빈칸}은 실행 때 채운다. 못 채운 대상은 건너뛰고 그 사실을 적는다(조용히 빼지 않는다). */
export const TARGETS = [
  { id: 'login', path: '/login', auth: false },
  { id: 'login-forgot', path: '/login/forgot', auth: false },
  { id: 'login-reset', path: '/login/reset', auth: false },
  { id: 'ws-home', path: '/w/{slug}' },
  { id: 'ws-my-work', path: '/w/{slug}/my-work' },
  { id: 'ws-projects', path: '/w/{slug}/projects' },
  { id: 'ws-portfolio', path: '/w/{slug}/portfolio' },
  { id: 'ws-minutes', path: '/w/{slug}/minutes' },
  { id: 'ws-minute', path: '/w/{slug}/minutes/{minuteId}' },
  { id: 'ws-meetings', path: '/w/{slug}/meetings' },
  { id: 'ws-agents', path: '/w/{slug}/agents' },
  { id: 'ws-accounts', path: '/w/{slug}/admin/accounts' },
  { id: 'ws-teams', path: '/w/{slug}/admin/teams' },
  { id: 'ws-settings', path: '/w/{slug}/settings' },
  { id: 'ws-integrations', path: '/w/{slug}/settings/integrations' },
  { id: 'ws-usage', path: '/w/{slug}/usage' },
  { id: 'p-dashboard', path: '/p/{projectId}/dashboard' },
  { id: 'p-wbs', path: '/p/{projectId}/wbs' },
  { id: 'p-wbs-timeline', path: '/p/{projectId}/wbs?view=timeline' },
  { id: 'p-wbs-board', path: '/p/{projectId}/wbs?view=board' },
  { id: 'p-weekly', path: '/p/{projectId}/weekly' },
  { id: 'p-issues', path: '/p/{projectId}/issues' },
  { id: 'p-meetings', path: '/p/{projectId}/meetings' },
  { id: 'p-members', path: '/p/{projectId}/members' },
  { id: 'p-attendance', path: '/p/{projectId}/attendance' },
  { id: 'p-announcements', path: '/p/{projectId}/announcements' },
  { id: 'p-wiki', path: '/p/{projectId}/wiki' },
  { id: 'p-wiki-topic', path: '/p/{projectId}/wiki/topics/{topicId}' },
  { id: 'p-agents', path: '/p/{projectId}/agents' },
  { id: 'p-agents-office', path: '/p/{projectId}/agents/office' },
  { id: 'p-import', path: '/p/{projectId}/import' },
  { id: 'p-settings', path: '/p/{projectId}/settings' },
  { id: 'account', path: '/account' },
  { id: 'help', path: '/help' },
  { id: 'help-chapter', path: '/help/{chapter}' },
  { id: 'admin-llm', path: '/admin/llm-config' },
  { id: 'admin-platform-admins', path: '/admin/platform-admins' },
  { id: 'admin-workspaces', path: '/admin/workspaces' },
  { id: 'admin-ui-states', path: '/admin/ui-states' },
  { id: 'invite', path: '/invite/{inviteToken}', auth: false },
  { id: 'share-minute', path: '/share/minutes/{shareToken}', auth: false },
]

/** 폭 — 휴대폰(세로·가로)·태블릿·데스크톱. mobile 은 터치·모바일 뷰포트 흉내. */
export const VIEWPORTS = [
  { id: '320', w: 320, h: 568, mobile: true },
  { id: '360', w: 360, h: 740, mobile: true },
  { id: '390', w: 390, h: 844, mobile: true },
  { id: '430', w: 430, h: 932, mobile: true },
  { id: '844l', w: 844, h: 390, mobile: true },
  { id: '600', w: 600, h: 960, mobile: true },
  { id: '768', w: 768, h: 1024, mobile: true },
  { id: '820', w: 820, h: 1180, mobile: true },
  { id: '1024', w: 1024, h: 768 },
  { id: '1180', w: 1180, h: 820 },
  { id: '1280', w: 1280, h: 800 },
  { id: '1366', w: 1366, h: 768 },
  { id: '1440', w: 1440, h: 900 },
  { id: '1536', w: 1536, h: 864 },
  { id: '1920', w: 1920, h: 1080 },
  { id: '2560', w: 2560, h: 1440 },
]

/** --widths 로 고를 때만 재는 폭 — 전부 재기에는 넣지 않는다. 1920s: 아주 낮고 넓은 창 — 설정 도움말 칸(껍데기 81rem 부터)이 보이는 폭에서 낮은 창 규칙(높이 30rem 이하)을 본다(2026-12-17) */
export const EXTRA_VIEWPORTS = [
  { id: '1920s', w: 1920, h: 480 },
]

/** 창 크기 바꾸기 순서 — 넓게 열고, 줄였다가, 다시 늘린다(양방향). 높이는 고정해 폭만의 영향을 본다. */
export const RESIZE_STEPS = [1920, 1536, 1366, 1280, 1180, 1024, 900, 768, 600, 430, 360, 430, 768, 1024, 1280, 1440, 1920]
const RESIZE_HEIGHT = 900

// ───────────────────────── 화면 안에서 도는 코드 ─────────────────────────
// 아래 함수들은 문자열로 바뀌어 브라우저에서 실행된다 — 바깥 변수를 쓰지 않는다.

/** 새 문서마다 먼저 실행 — 움직임을 끄고(잴 때 흔들리지 않게) 개발 도구 표시를 숨긴다. */
function initInPage(gutter) {
  const css = `*,*::before,*::after{animation-duration:0s!important;animation-delay:0s!important;transition-duration:0s!important;transition-delay:0s!important;scroll-behavior:auto!important;caret-color:transparent!important}
nextjs-portal{display:none!important}` + (gutter > 0 ? `\n#main-content{margin-right:${gutter}px!important}` : '')
  const add = () => { const s = document.createElement('style'); s.setAttribute('data-responsive-audit', ''); s.textContent = css; (document.head || document.documentElement).appendChild(s) }
  if (document.head) add(); else document.addEventListener('DOMContentLoaded', add, { once: true })
}

/** 화면이 가만해질 때까지 — 글꼴이 오고, DOM 이 quietMs 동안 바뀌지 않는다(최대 maxMs). */
function settleInPage(quietMs, maxMs) {
  return new Promise((done) => {
    const start = performance.now()
    let last = start
    const mo = new MutationObserver(() => { last = performance.now() })
    if (document.documentElement) mo.observe(document.documentElement, { childList: true, subtree: true, attributes: true, characterData: true })   // 문서가 바뀌는 순간에는 없을 수 있다
    const fonts = document.fonts && document.fonts.ready ? document.fonts.ready : Promise.resolve()
    let fontsReady = false
    fonts.then(() => { fontsReady = true }, () => { fontsReady = true })
    const tick = () => {
      const now = performance.now()
      if ((fontsReady && now - last >= quietMs) || now - start >= maxMs) {
        mo.disconnect()
        let finished = false
        const finish = () => { if (!finished) { finished = true; done(now - start < maxMs) } }
        requestAnimationFrame(() => requestAnimationFrame(finish))
        setTimeout(finish, 400)          // 프레임이 오지 않아도(가려진 탭) 멈추지 않는다
      } else setTimeout(tick, 60)
    }
    tick()
  })
}

/** 한 화면을 잰다. 돌려주는 값은 작게 유지한다(목록마다 상한). */
function auditInPage(opts) {
  const vw = window.innerWidth, vh = window.innerHeight
  const docEl = document.documentElement
  const main = document.querySelector('main#main-content') || document.querySelector('main')
  const LIMIT = opts.limit || 10
  const styleCache = new WeakMap()
  const cs = (el) => { let s = styleCache.get(el); if (!s) { s = getComputedStyle(el); styleCache.set(el, s) } return s }
  const clsOf = (el) => (typeof el.className === 'string' ? el.className : (el.getAttribute('class') || '')).replace(/\s+/g, ' ').trim()
  const describe = (el, extra) => {
    const parts = []
    for (let n = el, i = 0; n && n.nodeType === 1 && i < 4; n = n.parentElement, i++) {
      let s = n.tagName.toLowerCase()
      if (n.id) s += '#' + n.id
      for (const a of n.attributes) {
        if (!a.name.startsWith('data-') || a.name === 'data-state' || a.name === 'data-responsive-audit') continue
        s += '[' + a.name + (a.value ? '="' + a.value.slice(0, 28) + '"' : '') + ']'
        if (s.length > 90) break
      }
      parts.unshift(s)
    }
    const r = el.getBoundingClientRect()
    const text = (el.getAttribute('aria-label') || el.innerText || el.getAttribute('placeholder') || el.getAttribute('title') || '').replace(/\s+/g, ' ').trim().slice(0, 50)
    return Object.assign({ path: parts.join(' > '), cls: clsOf(el).slice(0, 200), text, x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) }, extra || {})
  }
  const hiddenByAttr = (el) => !!el.closest('[aria-hidden="true"],[inert],[hidden],[data-responsive-audit]')
  const hiddenVisually = (el) => !!el.closest('[inert],[hidden],[data-responsive-audit]')   // 눈에 보이는가(aria-hidden 은 보인다)
  const visible = (el) => {
    const r = el.getBoundingClientRect()
    if (r.width < 1 || r.height < 1) return false
    if (typeof el.checkVisibility === 'function') return el.checkVisibility({ opacityProperty: true, visibilityProperty: true })
    const s = cs(el)
    return s.display !== 'none' && s.visibility === 'visible' && Number(s.opacity) !== 0
  }
  // 조상 정보 — 가로로 자르거나 스크롤하는 가장 가까운 조상, 화면에 고정된 조상
  const clipCache = new WeakMap()
  const clipAncestor = (el) => {
    const p = el.parentElement
    if (!p || p === document.body || p === docEl) return null
    if (clipCache.has(p)) return clipCache.get(p)
    let found = null
    if (p !== main) { const ox = cs(p).overflowX; found = ox !== 'visible' ? p : clipAncestor(p) }
    clipCache.set(p, found)
    return found
  }
  const fixedCache = new WeakMap()
  const fixedRoot = (el) => {
    if (!el || el === document.body || el === docEl) return null
    if (fixedCache.has(el)) return fixedCache.get(el)
    const found = cs(el).position === 'fixed' ? el : fixedRoot(el.parentElement)
    fixedCache.set(el, found)
    return found
  }
  const INTERACTIVE = 'button,a[href],input:not([type="hidden"]),select,textarea,summary,[role="button"],[role="tab"],[role="menuitem"],[role="switch"],[role="checkbox"],[role="radio"],[role="option"],[tabindex]:not([tabindex="-1"])'
  const mainRect = main ? main.getBoundingClientRect() : null
  const mainRight = main ? mainRect.left + main.clientLeft + main.clientWidth : vw
  const mainLeft = main ? mainRect.left : 0
  const modal = [...document.querySelectorAll('[aria-modal="true"],dialog[open]')].filter((el) => visible(el) && !hiddenByAttr(el)).pop() || null

  const all = [...document.body.querySelectorAll('*')]
  // 역할(role)이 없는 떠 있는 패널 — 바깥 누름 배경(화면을 거의 다 덮는 고정 단추)과 함께 열린, 배경보다 위에 뜬 고정 요소(달력 「+N건」 팝오버 등).
  // 겹침창으로 본다: 그 아래 화면이 덮인 것은 의도이고, 패널 자신이 화면 밖에 걸치면 문제다
  const zOf = (el) => { const z = parseInt(cs(el).zIndex, 10); return Number.isFinite(z) ? z : 0 }
  const backdrops = [...document.body.querySelectorAll('button,[role="button"]')].filter((el) => {
    if (cs(el).position !== 'fixed' || hiddenByAttr(el) || !visible(el)) return false
    const r = el.getBoundingClientRect()
    return r.width * r.height >= vw * vh * 0.8
  })
  const floating = []
  if (backdrops.length) {
    const zMin = Math.min(...backdrops.map(zOf))
    for (const el of all) {
      if (backdrops.includes(el) || cs(el).position !== 'fixed' || zOf(el) <= zMin) continue
      if (hiddenByAttr(el) || !visible(el) || floating.some((f) => f.contains(el))) continue
      const r = el.getBoundingClientRect()
      // 화면 밖에 통째로 숨겨 둔 것(초점을 받을 때만 내려오는 「본문 바로가기」 등)은 떠 있는 패널이 아니다
      if (r.bottom <= 0 || r.top >= vh || r.right <= 0 || r.left >= vw) continue
      if (r.width * r.height < vw * vh * 0.8) floating.push(el)
    }
  }
  // 고정(fixed) 요소는 조상의 overflow 에 잘리지 않는다 — 그 사이(자르는 조상 포함)에 고정 요소의 기준 상자를 만드는 조상(transform·filter·contain·
  // 컨테이너 등)이 없으면. 없으면 화면 기준으로 잰다
  const makesFixedBox = (n) => {
    const s = cs(n)
    return s.transform !== 'none' || s.perspective !== 'none' || s.filter !== 'none' || (s.backdropFilter && s.backdropFilter !== 'none') ||
      /paint|layout|strict|content/.test(s.contain || '') || (s.containerType && s.containerType !== 'normal') || /transform|perspective|filter/.test(s.willChange || '')
  }
  const escapesClip = (fixedEl, clipEl) => {
    if (!fixedEl || !clipEl || !clipEl.contains(fixedEl) || clipEl === fixedEl) return false
    for (let n = fixedEl.parentElement; n && n !== document.body; n = n.parentElement) { if (makesFixedBox(n)) return false; if (n === clipEl) break }
    return true
  }
  const wide = []                       // 본문·화면을 옆으로 넓히는 요소
  const wideSet = new Set()
  const clipped = []                    // 닿을 수 없게 잘린 조작 요소
  const squashed = []                   // 눌린 글
  const spill = []                      // 상자 밖으로 삐져나온 글
  const vclip = []                      // 세로로 잘린 글
  const scrollers = []                  // 일부러 둔 가로 스크롤 상자(정보)
  for (const el of all) {
    const tag = el.tagName
    if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'NEXTJS-PORTAL' || tag === 'NOSCRIPT' || tag === 'TEMPLATE') continue
    if (hiddenVisually(el) || !visible(el)) continue
    const r = el.getBoundingClientRect()
    const s = cs(el)
    const fixed = fixedRoot(el)
    let clip = clipAncestor(el)
    if (clip && escapesClip(fixed, clip)) clip = null
    // ① 가로 넘침 — 자르는 조상이 없는데 본문(또는 화면)의 오른쪽·왼쪽을 벗어난다
    if (!clip) {
      const inMain = !fixed && main && main.contains(el) && el !== main
      const right = inMain ? mainRight : vw
      const left = inMain ? mainLeft : 0
      // 왼쪽으로 완전히 나간 요소(화면 밖에 둔 측정용 글 등)는 스크롤을 만들지 않는다 — 걸쳐 있을 때만 센다
      const leftOver = r.right > left + 1 ? left - r.left : 0
      const over = Math.max(r.right - right, leftOver)
      if (over > 1.5) { wide.push({ el, over }); wideSet.add(el) }
    } else {
      // ② 잘림 — 자르는 조상이 스크롤되지 않는데(hidden·clip) 조작 요소가 그 밖에 있다
      const cst = cs(clip)
      if ((cst.overflowX === 'hidden' || cst.overflowX === 'clip') && el.matches(INTERACTIVE) && !el.disabled) {
        const cr = clip.getBoundingClientRect()
        const cut = Math.max(r.right - (cr.left + clip.clientLeft + clip.clientWidth), cr.left - r.left)
        if (cut > Math.min(12, r.width * 0.35)) clipped.push({ el, over: cut })
      }
    }
    // 정보 — 가로 스크롤 상자
    if (el !== main && (s.overflowX === 'auto' || s.overflowX === 'scroll') && el.scrollWidth > el.clientWidth + 1 && scrollers.length < 40) scrollers.push({ el, over: el.scrollWidth - el.clientWidth })
    // 글을 직접 가진 요소
    let direct = ''
    for (const n of el.childNodes) if (n.nodeType === 3) direct += n.nodeValue
    direct = direct.replace(/\s+/g, ' ').trim()
    // 화면 낭독기 전용 글(sr-only — 1px 상자)은 보이는 글이 아니다
    if (direct.length >= 2 && s.writingMode.startsWith('horizontal') && el.clientWidth > 1 && el.clientHeight > 1) {
      const fs = parseFloat(s.fontSize) || 14
      // ③ 눌린 글 — 글이 두어 자 폭으로 세 줄 넘게 쌓였다. 상자 폭이 아니라 글자가 실제로 그려진 줄을 센다
      //    (단추 안의 글처럼 상자는 넓은데 옆 요소에 밀려 글만 눌리는 경우가 있다)
      if (direct.replace(/\s/g, '').length >= 4) {
        const tops = new Set()
        let widest = 0
        for (const n of el.childNodes) {
          if (n.nodeType !== 3 || !n.nodeValue.trim()) continue
          const range = document.createRange()
          range.selectNodeContents(n)
          for (const q of range.getClientRects()) { if (q.width < 1) continue; tops.add(Math.round(q.top)); if (q.width > widest) widest = q.width }
        }
        if (tops.size >= 3 && widest <= fs * 2.3) squashed.push({ el, over: tops.size })
      }
      // 삐져나온 글 — 줄바꿈을 막았는데 상자가 좁고, 자르지도 않는다(그림(SVG) 안의 글은 제 좌표계라 뺀다)
      if (!el.closest('svg') && s.display !== 'inline' && el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 3 && s.overflowX === 'visible' && (s.whiteSpace === 'nowrap' || s.whiteSpace === 'pre')) spill.push({ el, over: el.scrollWidth - el.clientWidth })
      // 세로로 잘린 글 — 높이를 고정하고 숨겼다(줄 수 제한·말줄임은 뺀다)
      if ((s.overflowY === 'hidden' || s.overflowY === 'clip') && el.scrollHeight > el.clientHeight + 3 && s.webkitLineClamp === 'none' && s.textOverflow !== 'ellipsis' && el.clientHeight > 0) vclip.push({ el, over: el.scrollHeight - el.clientHeight })
    }
  }
  // 넘침의 뿌리(가장 바깥)와 잎(원인에 가까운 가장 안쪽)
  const hasWideDescendant = new Set()
  for (const { el } of wide) for (let n = el.parentElement; n && !hasWideDescendant.has(n); n = n.parentElement) hasWideDescendant.add(n)
  const wideLeaves = wide.filter(({ el }) => !hasWideDescendant.has(el)).sort((a, b) => b.over - a.over)
  const wideRoots = wide.filter(({ el }) => !wideSet.has(el.parentElement)).sort((a, b) => b.over - a.over)

  // ④ 화면 밖에 걸친 겹침창
  const overlays = []
  for (const el of new Set([...document.querySelectorAll('[role="dialog"],[aria-modal="true"],dialog[open],[role="menu"],[role="listbox"],[role="tooltip"],[data-popover],[data-rail-panel],[data-toast]'), ...floating])) {
    if (hiddenByAttr(el) || !visible(el)) continue
    const r = el.getBoundingClientRect()
    const offX = Math.max(-r.left, r.right - vw)
    let offY = Math.max(-r.top, r.bottom - vh)
    if (offY > 1.5) {                    // 세로는 안에서 스크롤되면 괜찮다
      for (let n = el; n && n !== document.body; n = n.parentElement) {
        const oy = cs(n).overflowY
        if ((oy === 'auto' || oy === 'scroll') && n.scrollHeight > n.clientHeight) { offY = 0; break }
      }
    }
    if (offX > 1.5 || offY > 1.5) overlays.push({ el, over: Math.round(Math.max(offX, offY)), axis: offX > 1.5 ? 'x' : 'y' })
  }

  // ⑤ 다른 요소에 덮인 조작 요소(보이는 화면 안에서만) · 작은 터치 영역 · 확대를 부르는 입력
  const covered = [], small = [], zoomInputs = []
  // 겹침창이 열려 있으면 그 아래의 화면을 덮는 것은 겹침창의 일이다 — 겹침창 안의 조작 요소만 본다
  const openOverlays = [...document.querySelectorAll('[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"],[data-rail-panel]')].filter((el) => visible(el) && !hiddenByAttr(el)).concat(floating)
  const scope = modal || (openOverlays.length ? null : document.body)
  const candidates = scope ? [...scope.querySelectorAll(INTERACTIVE)] : openOverlays.flatMap((o) => [...o.querySelectorAll(INTERACTIVE)])
  for (const el of candidates) {
    if (hiddenByAttr(el) || !visible(el) || el.disabled) continue
    const r = el.getBoundingClientRect()
    // 화면을 거의 다 덮는 조작 요소는 겹침창의 배경(바깥 누름으로 닫기)이다 — 패널에 덮이는 것이 정상이다
    if (r.width * r.height >= vw * vh * 0.8) continue
    const s = cs(el)
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2
    // 가운데 점이 스크롤·자르는 조상의 보이는 상자 안에 있어야 "보이는데 덮였다"가 된다(밖이면 그냥 밀려나 있는 것)
    let inView = cx >= 0 && cx <= vw && cy >= 0 && cy <= vh
    for (let n = el.parentElement; inView && n && n !== document.body; n = n.parentElement) {
      const ns = cs(n)
      if (ns.overflowX === 'visible' && ns.overflowY === 'visible') continue
      const nr = n.getBoundingClientRect()
      if (cx < nr.left || cx > nr.right || cy < nr.top || cy > nr.bottom) inView = false
    }
    if (inView && s.pointerEvents !== 'none') {
      const top = document.elementFromPoint(cx, cy)
      if (top && top !== el && !el.contains(top) && !top.contains(el) && !top.closest('nextjs-portal')) {
        const lab = top.closest('label')
        // 붙어 있는 줄(sticky·fixed)이 덮은 것은 스크롤하면 벗어난다 — 더 밀 수 없는 쪽에서만 문제다:
        // 맨 위에서는 위에 붙은 줄이, 맨 아래에서는 아래에 붙은 줄이 덮은 것만 센다
        let bar = null
        for (let n = top; n && n !== document.body; n = n.parentElement) { const pos = cs(n).position; if (pos === 'sticky' || pos === 'fixed') { bar = n; break } }
        let counts = true
        // 옆에 붙은 열(sticky left·right — 넓은 표의 이름·조작 열)이 덮은 칸은 표를 옆으로 밀면 드러난다 — 그 쪽 끝까지 밀었을 때만 센다
        const bs = bar ? cs(bar) : null
        const sideways = !!bs && bs.position === 'sticky' && bs.top === 'auto' && bs.bottom === 'auto' && (bs.left !== 'auto' || bs.right !== 'auto')
        if (bar && !bar.contains(el) && sideways) {
          let hx = null
          for (let n = bar.parentElement; n && n !== document.body; n = n.parentElement) { const ox = cs(n).overflowX; if ((ox === 'auto' || ox === 'scroll') && n.scrollWidth > n.clientWidth) { hx = n; break } }
          if (hx) counts = bs.right !== 'auto' ? hx.scrollLeft + hx.clientWidth >= hx.scrollWidth - 1 : hx.scrollLeft <= 1
        } else if (bar && !bar.contains(el)) {
          const br = bar.getBoundingClientRect()
          const side = br.top + br.height / 2 < vh / 2 ? 'top' : 'bottom'
          let sc = null
          for (let n = bar.parentElement; n && n !== document.body; n = n.parentElement) { const oy = cs(n).overflowY; if ((oy === 'auto' || oy === 'scroll') && n.scrollHeight > n.clientHeight) { sc = n; break } }
          sc = sc || main || document.scrollingElement
          const atTop = !sc || sc.scrollTop <= 1
          const atBottom = !sc || sc.scrollTop + sc.clientHeight >= sc.scrollHeight - 1
          counts = side === 'top' ? atTop : atBottom
        }
        // 화면을 거의 다 덮는 고정 요소(투명한 배경 단추 — 팝오버 바깥 누름으로 닫기)가 덮은 것은 팝오버가 열린 동안의 의도다
        if (counts) {
          const tr = top.getBoundingClientRect()
          if (tr.width * tr.height >= vw * vh * 0.8 && fixedRoot(top)) counts = false
        }
        if (counts && !(lab && (lab.contains(el) || lab.htmlFor === el.id))) covered.push({ el, by: top })
      }
    }
    if (opts.mobile) {
      const before = getComputedStyle(el, '::before')
      const widened = before.position === 'absolute' && parseFloat(before.width) >= 40 && parseFloat(before.height) >= 40
      const inlineLink = el.tagName === 'A' && s.display === 'inline'
      // 체크 상자·라디오는 감싼 label 전체가 누르는 자리다 — label 의 크기로 잰다
      const lab = (el.type === 'checkbox' || el.type === 'radio' || el.type === 'file') ? el.closest('label') : null
      const hit = lab ? lab.getBoundingClientRect() : r
      if (!widened && !inlineLink && (hit.width < 24 || hit.height < 24)) small.push({ el, over: Math.round(Math.min(hit.width, hit.height)) })
      if ((el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') && !['checkbox', 'radio', 'range', 'file', 'color', 'button', 'submit'].includes(el.type) && parseFloat(s.fontSize) < 16) zoomInputs.push({ el, over: parseFloat(s.fontSize) })
    }
  }

  // ⑥ 화면을 덮는 고정 줄 — 위쪽에 붙은 sticky·fixed 의 합친 높이
  let stickyCover = 0
  if (!modal) {
    const bands = []
    for (const el of all) {
      const p = cs(el).position
      if (p !== 'sticky' && p !== 'fixed') continue
      if (hiddenByAttr(el) || !visible(el)) continue
      if (el.closest('[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"],[role="tooltip"],[data-popover]')) continue
      if (floating.some((f) => f.contains(el))) continue
      const r = el.getBoundingClientRect()
      // body 에 바로 붙은(포털) 고정 요소는 눌러서 연 떠 있는 목록·풍선이다(명단의 팀 고르기 등) — 화면 폭을 다 덮는 것이 아니면 고정 줄이 아니다
      if (p === 'fixed' && el.parentElement === document.body && r.width < vw * 0.95) continue
      if (r.width < vw * 0.5 || r.top > vh * 0.6 || r.bottom <= 0 || r.height > vh * 0.95) continue
      bands.push([Math.max(0, r.top), Math.min(vh, r.bottom)])
    }
    bands.sort((a, b) => a[0] - b[0])
    let end = -1
    for (const [a, b] of bands) { if (b <= end) continue; stickyCover += b - Math.max(a, end); end = b }
  }

  const top = (list, n) => list.slice(0, n).map((x) => describe(x.el, { over: Math.round(x.over), by: x.by ? describe(x.by).path + ' .' + describe(x.by).cls.slice(0, 60) : undefined, axis: x.axis }))
  const mainOverflow = main ? main.scrollWidth - main.clientWidth : 0
  const docOverflow = Math.max(docEl.scrollWidth, document.body.scrollWidth) - docEl.clientWidth
  // 창 크기 바꾸기 비교용 — id·data-* 가 붙은 요소의 가로 위치와 폭
  const sig = {}
  if (opts.signature) {
    let n = 0
    for (const el of all) {
      if (n >= 260) break
      if (hiddenByAttr(el) || !visible(el)) continue
      let key = el.id ? '#' + el.id : ''
      if (!key) for (const a of el.attributes) if (a.name.startsWith('data-') && a.name !== 'data-state' && a.value.length < 40) { key = el.tagName.toLowerCase() + '[' + a.name + '=' + a.value + ']'; break }
      if (!key || sig[key]) continue
      const r = el.getBoundingClientRect()
      // 가로 스크롤 상자 안이면 스크롤 위치를 더해 배치만 비교한다 — 창을 줄였다 늘린 뒤 간트가 다른 날짜에 머무는 것은 배치가 틀린 것이 아니다
      let scrollX = 0
      let pinned = false
      // 옆으로 고정된 것(sticky left·right — 고정 열)만 스크롤 위치를 더하지 않는다. 위에 붙은 머리 줄(sticky top)은 옆으로는 내용과 함께 밀린다
      for (let p = el; p && p !== document.body; p = p.parentElement) { const ps = cs(p); if (ps.position === 'sticky' && (ps.left !== 'auto' || ps.right !== 'auto')) { pinned = true; break } }
      if (!pinned) for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) if (p.scrollLeft) scrollX += p.scrollLeft
      sig[key] = [Math.round(r.left + scrollX), Math.round(r.width)]
      n++
    }
  }
  return {
    url: location.pathname + location.search,
    title: document.title,
    hiddenTab: document.visibilityState !== 'visible',
    vw, vh,
    frame: (document.querySelector('[data-frame]') || { getAttribute: () => null }).getAttribute('data-frame'),
    mainWidth: main ? main.clientWidth : null,
    mainOverflow, docOverflow,
    mainScrollHeight: main ? main.scrollHeight : docEl.scrollHeight,
    modalOpen: !!modal,
    overlayOpen: !!modal || openOverlays.length > 0,
    counts: { wide: wide.length, clipped: clipped.length, overlays: overlays.length, squashed: squashed.length, covered: covered.length, spill: spill.length, vclip: vclip.length, small: small.length, zoomInputs: zoomInputs.length, scrollers: scrollers.length },
    wideLeaves: top(wideLeaves, LIMIT), wideRoots: top(wideRoots, 4),
    clipped: top(clipped.sort((a, b) => b.over - a.over), LIMIT),
    overlays: top(overlays, LIMIT),
    squashed: top(squashed.sort((a, b) => b.over - a.over), LIMIT),
    covered: top(covered, LIMIT),
    spill: top(spill.sort((a, b) => b.over - a.over), LIMIT),
    vclip: top(vclip.sort((a, b) => b.over - a.over), LIMIT),
    small: top(small.sort((a, b) => a.over - b.over), 6),
    zoomInputs: top(zoomInputs, 4),
    scrollers: top(scrollers.sort((a, b) => b.over - a.over), 6),
    stickyCover: Math.round(stickyCover), stickyRatio: Math.round((stickyCover / vh) * 100) / 100,
    signature: opts.signature ? sig : undefined,
  }
}

/** 보이는 글자로 조작 요소를 찾아 누른다(정확히 같은 글 우선, 없으면 포함). 못 찾으면 false. */
function clickTextInPage(text) {
  const norm = (s) => (s || '').replace(/\s+/g, ' ').trim()
  const els = [...document.querySelectorAll('button,a,[role="button"],[role="tab"],[role="menuitem"],summary,label')].filter((el) => {
    const r = el.getBoundingClientRect()
    return r.width > 0 && r.height > 0 && !el.closest('[aria-hidden="true"],[inert],[hidden]')
  })
  const labelOf = (el) => norm(el.getAttribute('aria-label') || el.innerText || el.getAttribute('title'))
  const hit = els.find((el) => labelOf(el) === text) || els.find((el) => labelOf(el).includes(text))
  if (!hit) return false
  hit.scrollIntoView({ block: 'center', inline: 'center' })
  hit.click()
  return true
}

// ───────────────────────── 크롬과 CDP ─────────────────────────
const CHROME_CANDIDATES = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
]
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
class RunError extends Error {}

async function launchChrome(chromePath) {
  const bin = chromePath || process.env.CHROME_PATH || CHROME_CANDIDATES.find((p) => existsSync(p))
  if (!bin || !existsSync(bin)) throw new RunError('크롬을 찾지 못했다 — --chrome <경로> 나 CHROME_PATH 로 알려 준다')
  const profile = mkdtempSync(join(tmpdir(), 'dflow-audit-chrome-'))
  const proc = spawn(bin, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check',
    '--disable-extensions', '--disable-background-networking', '--disable-sync', '--mute-audio', '--window-size=1280,800', 'about:blank'], { stdio: 'ignore' })
  const portFile = join(profile, 'DevToolsActivePort')
  for (let i = 0; i < 150 && !existsSync(portFile); i++) await sleep(100)
  if (!existsSync(portFile)) { proc.kill(); throw new RunError('크롬이 디버깅 포트를 열지 않았다') }
  const [port, path] = readFileSync(portFile, 'utf8').trim().split('\n')
  const close = () => { try { proc.kill() } catch { /* 이미 끝났다 */ } try { rmSync(profile, { recursive: true, force: true }) } catch { /* 남아도 임시 폴더다 */ } }
  // 도중에 멈춰도(Ctrl+C·kill) 크롬을 남기지 않는다
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.once(sig, () => { close(); process.exit(2) })
  return { wsUrl: `ws://127.0.0.1:${port}${path}`, close }
}

class Cdp {
  constructor(ws) {
    this.ws = ws; this.seq = 0; this.pending = new Map(); this.listeners = new Map()
    ws.addEventListener('message', (ev) => {
      const m = JSON.parse(typeof ev.data === 'string' ? ev.data : Buffer.from(ev.data).toString('utf8'))
      if (m.id !== undefined) {
        const p = this.pending.get(m.id); if (!p) return
        this.pending.delete(m.id); clearTimeout(p.timer)
        if (m.error) p.reject(new Error(`${p.method}: ${m.error.message}`)); else p.resolve(m.result)
      } else {
        for (const fn of this.listeners.get(`${m.sessionId || ''}:${m.method}`) || []) fn(m.params)
      }
    })
  }
  static connect(url) {
    return new Promise((res, rej) => {
      const ws = new WebSocket(url)
      ws.addEventListener('open', () => res(new Cdp(ws)), { once: true })
      ws.addEventListener('error', () => rej(new RunError('크롬에 연결하지 못했다')), { once: true })
    })
  }
  send(method, params = {}, sessionId, timeoutMs = 60_000) {
    const id = ++this.seq
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`${method}: 응답 없음(${timeoutMs}ms)`)) }, timeoutMs)
      this.pending.set(id, { resolve, reject, timer, method })
      this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }))
    })
  }
  on(sessionId, method, fn) {
    const key = `${sessionId || ''}:${method}`
    if (!this.listeners.has(key)) this.listeners.set(key, new Set())
    this.listeners.get(key).add(fn)
    return () => this.listeners.get(key).delete(fn)
  }
  once(sessionId, method, timeoutMs) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { off(); reject(new Error(`${method}: 오지 않았다(${timeoutMs}ms)`)) }, timeoutMs)
      const off = this.on(sessionId, method, (p) => { clearTimeout(timer); off(); resolve(p) })
    })
  }
}

/** 탭 하나 — 뷰포트·이동·실행·그림. 네트워크가 잠잠해지는 것도 여기서 센다. */
async function openPage(cdp, { contextId, gutter }) {
  // 탭마다 창을 따로 연다 — 같은 창의 가려진 탭은 화면을 그리지 않는다(requestAnimationFrame·ResizeObserver 가 멈춘다).
  // 그러면 앱이 스스로 재는 배치(고정 머리 높이 등)가 반영되지 않고, 화면이 가만해지기를 기다리는 것도 끝나지 않는다.
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank', newWindow: true, ...(contextId ? { browserContextId: contextId } : {}) })
  const { sessionId: sid } = await cdp.send('Target.attachToTarget', { targetId, flatten: true })
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true }, sid)
  await cdp.send('Page.enable', {}, sid)
  await cdp.send('Runtime.enable', {}, sid)
  await cdp.send('Network.enable', {}, sid)
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: `(${initInPage.toString()})(${Number(gutter) || 0})` }, sid)
  const inflight = new Map()
  let lastNet = Date.now()
  cdp.on(sid, 'Network.requestWillBeSent', (p) => { if (p.type !== 'EventSource' && p.type !== 'WebSocket' && p.type !== 'Ping') { inflight.set(p.requestId, { at: Date.now(), url: p.request.url, type: p.type }); lastNet = Date.now() } })
  const done = (p) => { if (inflight.delete(p.requestId)) lastNet = Date.now() }
  cdp.on(sid, 'Network.loadingFinished', done)
  cdp.on(sid, 'Network.loadingFailed', done)
  const evaluate = async (expression, timeoutMs = 60_000) => {
    const r = await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, sid, timeoutMs)
    if (r.exceptionDetails) throw new Error(`화면 안 실행 오류: ${r.exceptionDetails.exception?.description || r.exceptionDetails.text}`)
    return r.result.value
  }
  const page = {
    sid,
    async setViewport(vp) {
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: vp.w, height: vp.h, deviceScaleFactor: 1, mobile: !!vp.mobile }, sid)
      await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: !!vp.mobile }, sid)
      // 터치만 켜면 미디어 질의는 여전히 마우스(hover: hover·pointer: fine)라 폰 전용 규칙(잠긴 사유 글·큰 누름 자리 등)을 재지 못했다(2026-12-17)
      await cdp.send('Emulation.setEmulatedMedia', { features: vp.mobile ? [{ name: 'hover', value: 'none' }, { name: 'pointer', value: 'coarse' }, { name: 'any-hover', value: 'none' }, { name: 'any-pointer', value: 'coarse' }] : [] }, sid)
    },
    /** 네트워크가 quietMs 동안 잠잠(오래 걸리는 요청 20초 넘은 것은 기다리지 않는다) → DOM 이 가만. 다 못 기다렸으면 false */
    async settle(maxMs = 20_000) {
      const start = Date.now()
      let quiet = false
      while (Date.now() - start < maxMs) {
        for (const [id, req] of inflight) if (Date.now() - req.at > 20_000) inflight.delete(id)
        if (inflight.size === 0 && Date.now() - lastNet >= 500) { quiet = true; break }
        await sleep(100)
      }
      if (!quiet && process.env.AUDIT_DEBUG) console.error(`\n[settle] 기다리다 그만둠 — 남은 요청: ${[...inflight.values()].map((q) => `${q.type} ${q.url.slice(0, 110)} (${Date.now() - q.at}ms)`).join(' | ') || '없음(요청이 계속 이어짐)'}`)
      const domQuiet = await evaluate(`(${settleInPage.toString()})(300, 4000)`)
      return quiet && domQuiet
    },
    async goto(url, timeoutMs = 150_000) {
      // 개발 서버(next dev)는 큰 화면을 처음 컴파일하다 스스로 다시 뜨기도 한다 — 연결이 끊긴 이동은 잠깐 뒤 다시 한다
      for (let attempt = 0; ; attempt++) {
        inflight.clear(); lastNet = Date.now()
        const loaded = cdp.once(sid, 'Page.loadEventFired', timeoutMs)
        loaded.catch(() => {})   // 이동 자체가 실패해 아래에서 기다리지 않게 돼도 처리 안 된 거부로 실행 전체가 죽지 않게(기다리는 쪽은 그대로 거부를 받는다)
        const nav = await cdp.send('Page.navigate', { url }, sid, timeoutMs)
        if (!nav.errorText) { await loaded; return page.settle() }
        loaded.catch(() => {})
        if (attempt >= 5 || !/ERR_(EMPTY_RESPONSE|CONNECTION_REFUSED|CONNECTION_RESET|CONNECTION_CLOSED|SOCKET_NOT_CONNECTED)/.test(nav.errorText)) throw new Error(`${url}: ${nav.errorText}`)
        await sleep(4000)
      }
    },
    evaluate,
    async screenshot(file) {
      const { data } = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false }, sid)
      writeFileSync(file, Buffer.from(data, 'base64'))
    },
    async press(key) {
      const code = { Escape: 27, Enter: 13, Tab: 9, ArrowDown: 40, ArrowUp: 38, ArrowLeft: 37, ArrowRight: 39, ' ': 32 }[key] || 0
      const text = key === 'Enter' ? '\r' : key === ' ' ? ' ' : undefined      // 글자가 실려야 keypress 가 나간다(Enter 로 폼 제출 등)
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code: key === ' ' ? 'Space' : key, windowsVirtualKeyCode: code, ...(text ? { text } : {}) }, sid)
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code: key === ' ' ? 'Space' : key, windowsVirtualKeyCode: code }, sid)
    },
    async insertText(text) { await cdp.send('Input.insertText', { text }, sid) },
    async close() { await cdp.send('Target.closeTarget', { targetId }).catch(() => {}) },
  }
  return page
}

// ───────────────────────── 실행 ─────────────────────────
function parseArgs(argv) {
  const a = { base: process.env.AUDIT_BASE_URL || 'http://localhost:3101', mode: 'load', shots: 'viewport', concurrency: 3, gutter: 0 }
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i]
    if (!k.startsWith('--')) throw new RunError(`모르는 인자: ${k}`)
    const v = argv[++i]
    if (v === undefined) throw new RunError(`${k} 에 값이 없다`)
    a[k.slice(2)] = v
  }
  a.concurrency = Math.max(1, Math.min(8, Number(a.concurrency) || 3))
  a.gutter = Math.max(0, Number(a.gutter) || 0)
  if (!['load', 'resize', 'both'].includes(a.mode)) throw new RunError('--mode 는 load · resize · both')
  if (!['viewport', 'tall', 'none'].includes(a.shots)) throw new RunError('--shots 는 viewport · tall · none')
  return a
}

/** 로컬 주소만 — 로그인 정보를 원격 배포에 보내지 않는다(e2e 러너와 같은 판정). */
function localBase(value) {
  const url = String(value ?? '').trim().replace(/\/$/, '')
  if (classifySupabaseUrl(url, {}) !== 'local') throw new RunError(`앱 주소가 로컬이 아니다(${JSON.stringify(url)}) — 이 점검은 로컬에서만 돈다`)
  return url
}

async function login(page, base, email, password) {
  await page.goto(`${base}/login`)
  const has = await page.evaluate(`!!document.querySelector('input[type="email"]') && !!document.querySelector('input[type="password"]')`)
  if (!has) throw new RunError('로그인 화면에서 입력 칸을 찾지 못했다')
  await page.evaluate(`document.querySelector('input[type="email"]').focus()`)
  await page.insertText(email)
  await page.evaluate(`document.querySelector('input[type="password"]').focus()`)
  await page.insertText(password)
  await page.evaluate(`document.querySelector('input[type="password"]').form.requestSubmit()`)
  for (let i = 0; i < 300; i++) {
    await sleep(200)
    const path = await page.evaluate('location.pathname').catch(() => '/login')
    if (!path.startsWith('/login')) { await page.settle(); return }
  }
  const shown = await page.evaluate(`(document.querySelector('[role="alert"]') || { innerText: '' }).innerText.trim().slice(0, 120)`).catch(() => '')
  throw new RunError(`로그인하지 못했다${shown ? ` — 화면의 안내: "${shown}"` : ''} — AUDIT_EMAIL · AUDIT_PASSWORD 와 로컬 스택을 확인한다`)
}

/** 주소의 빈칸을 채운다 — 인자가 없으면 목록 화면의 고리에서 첫 번째 것을 고른다. */
async function discover(page, base, a) {
  const hrefs = async (path, pattern) => {
    await page.goto(`${base}${path}`)
    const list = await page.evaluate(`[...document.querySelectorAll('a[href]')].map((x) => x.getAttribute('href'))`)
    return [...new Set(list.map((h) => (h.match(pattern) || [])[1]).filter(Boolean))]
  }
  const p = { slug: a.workspace, projectId: a.project, minuteId: a.minute, topicId: a.topic, chapter: a.chapter, inviteToken: process.env.AUDIT_INVITE_TOKEN, shareToken: process.env.AUDIT_SHARE_TOKEN }
  if (!p.slug) { await page.goto(`${base}/`); p.slug = ((await page.evaluate('location.pathname')).match(/^\/w\/([^/]+)/) || [])[1] }
  if (p.slug && !p.projectId) p.projectId = (await hrefs(`/w/${p.slug}/projects`, /^\/p\/([0-9a-f-]{36})/))[0]
  if (p.slug && !p.minuteId) p.minuteId = (await hrefs(`/w/${p.slug}/minutes`, /\/minutes\/([0-9a-f-]{36})/))[0]
  if (p.projectId && !p.topicId) p.topicId = (await hrefs(`/p/${p.projectId}/wiki`, /\/wiki\/topics\/([0-9a-f-]{36})/))[0]
  if (!p.chapter) p.chapter = (await hrefs('/help', /^\/help\/([a-z0-9-]+)/))[0]
  return p
}

const fill = (path, params) => {
  const missing = []
  const out = path.replace(/\{(\w+)\}/g, (_, k) => { if (!params[k]) missing.push(k); return params[k] || '' })
  return { path: out, missing }
}

/** 판정 — fail 은 화면이 깨진 것, warn 은 볼 필요가 있는 것. */
export function verdictOf(r) {
  const fail = [], warn = []
  if (r.problem) fail.push(`화면 오류: ${r.problem}`)
  if (r.hiddenTab) warn.push('가려진 탭에서 쟀다(값을 믿을 수 없다)')
  if (r.mainOverflow > 1) fail.push(`본문이 옆으로 ${r.mainOverflow}px 넘친다`)
  if (r.docOverflow > 1) fail.push(`문서가 옆으로 ${r.docOverflow}px 넘친다`)
  if (r.counts.overlays) fail.push(`화면 밖에 걸친 겹침창 ${r.counts.overlays}`)
  if (r.counts.clipped) fail.push(`잘린 조작 요소 ${r.counts.clipped}`)
  if (r.counts.squashed) fail.push(`눌린 글 ${r.counts.squashed}`)
  if (r.counts.covered) fail.push(`덮인 조작 요소 ${r.counts.covered}`)
  if (r.counts.spill) warn.push(`삐져나온 글 ${r.counts.spill}`)
  if (r.counts.vclip) warn.push(`세로로 잘린 글 ${r.counts.vclip}`)
  if (r.counts.small) warn.push(`작은 터치 영역 ${r.counts.small}`)
  if (r.counts.zoomInputs) warn.push(`16px 미만 입력 ${r.counts.zoomInputs}`)
  if (r.stickyRatio > 0.45) warn.push(`고정 줄이 화면의 ${Math.round(r.stickyRatio * 100)}%`)
  if (r.settled === false) warn.push('화면이 가만해지기 전에 쟀다')
  return { fail, warn }
}

/** 같은 폭에서 새로 연 화면과 크기를 바꿔 도착한 화면의 배치 차이. */
export function signatureDiff(fresh, resized) {
  const moved = []
  let missing = 0, extra = 0
  for (const [key, [x, w]] of Object.entries(fresh)) {
    const other = resized[key]
    if (!other) { missing++; continue }
    if (Math.abs(other[0] - x) > 2 || Math.abs(other[1] - w) > 2) moved.push({ key, fresh: [x, w], resized: other })
  }
  for (const key of Object.keys(resized)) if (!fresh[key]) extra++
  return { moved: moved.slice(0, 12), movedCount: moved.length, missing, extra }
}

async function runStep(page, step) {
  if (step.click) {
    const ok = await page.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(step.click)}); if (!el) return false; el.scrollIntoView({ block: 'center', inline: 'center' }); el.click(); return true })()`)
    if (!ok) throw new Error(`누를 것을 찾지 못했다: ${step.click}`)
  } else if (step.clickText) {
    const ok = await page.evaluate(`(${clickTextInPage.toString()})(${JSON.stringify(step.clickText)})`)
    if (!ok) throw new Error(`누를 것을 찾지 못했다: "${step.clickText}"`)
  } else if (step.press) {
    await page.press(step.press)
  } else if (step.eval) {
    await page.evaluate(step.eval)
  } else if (step.wait !== undefined) {
    if (typeof step.wait === 'number') await sleep(step.wait)
    else {
      let found = false
      for (let i = 0; i < 50 && !found; i++) { found = await page.evaluate(`!!document.querySelector(${JSON.stringify(step.wait)})`); if (!found) await sleep(100) }
      if (!found) throw new Error(`기다린 것이 나타나지 않았다: ${step.wait}`)
    }
  } else throw new Error(`모르는 단계: ${JSON.stringify(step)}`)
}

async function measure(page, vp, { signature = false, mobile = !!vp.mobile } = {}) {
  for (let i = 0; i < 50 && !(await page.evaluate('!!document.body && document.readyState !== "loading"').catch(() => false)); i++) await sleep(100)
  const r = await page.evaluate(`(${auditInPage.toString()})(${JSON.stringify({ mobile, signature, limit: 10 })})`)
  // 맨 아래까지 밀고 덮인 조작 요소를 한 번 더 센다(아래에 붙은 저장 줄이 마지막 칸을 영영 가리는 경우) — 잰 뒤 제자리로.
  // 겹침창이 열려 있으면 하지 않는다 — 스크롤하면 닫히는 팝오버(달력 「+N건」)가 화면 그림에서 사라졌다
  if (!r.overlayOpen && r.mainScrollHeight > vp.h) {
    const bottom = await page.evaluate(`(async () => {
      const m = document.querySelector('main#main-content') || document.scrollingElement
      const y = m.scrollTop; m.scrollTop = m.scrollHeight
      await new Promise((f) => requestAnimationFrame(() => requestAnimationFrame(f)))
      const out = (${auditInPage.toString()})(${JSON.stringify({ mobile, signature: false, limit: 6, pass: 'bottom' })})
      m.scrollTop = y
      await new Promise((f) => requestAnimationFrame(f))
      return { covered: out.covered, count: out.counts.covered }
    })()`)
    if (bottom.count) { r.covered = r.covered.concat(bottom.covered.map((c) => Object.assign(c, { at: 'bottom' }))).slice(0, 12); r.counts.covered += bottom.count }
  }
  const problem = await page.evaluate(`(() => { const t = document.body.innerText || ''; if (document.querySelector('[data-scope-error]')) return 'scope-error'; if (/Application error|Unhandled Runtime Error/.test(t)) return 'runtime-error'; return '' })()`)
  return Object.assign(r, { problem: problem || undefined })
}

async function shoot(page, vp, file, tall, mainScrollHeight) {
  await page.screenshot(file)
  if (!tall || !mainScrollHeight || mainScrollHeight <= vp.h + 8) return
  const h = Math.min(6000, mainScrollHeight + 80)
  await page.setViewport({ ...vp, h })
  await page.evaluate(`(${settleInPage.toString()})(200, 2000)`)
  await page.screenshot(file.replace(/\.png$/, '.tall.png'))
  await page.setViewport(vp)
}

async function main() {
  const a = parseArgs(process.argv.slice(2))
  const base = localBase(a.base)
  const email = process.env.AUDIT_EMAIL, password = process.env.AUDIT_PASSWORD
  if (!email || !password) throw new RunError('AUDIT_EMAIL · AUDIT_PASSWORD 가 필요하다(로컬 계정)')
  const outDir = resolve(a.out || mkdtempSync(join(tmpdir(), 'dflow-responsive-audit-')))
  mkdirSync(join(outDir, 'shots'), { recursive: true })
  const only = a.only ? a.only.split(',').map((s) => s.trim()).filter(Boolean) : null
  const widthIds = a.widths ? a.widths.split(',').map((s) => s.trim()) : null
  const viewports = widthIds ? [...VIEWPORTS, ...EXTRA_VIEWPORTS].filter((v) => widthIds.includes(v.id)) : VIEWPORTS
  if (viewports.length === 0) throw new RunError(`--widths 에 맞는 폭이 없다 — 쓸 수 있는 것: ${[...VIEWPORTS, ...EXTRA_VIEWPORTS].map((v) => v.id).join(',')}`)
  let targets = TARGETS.slice()
  if (a.targets) for (const t of JSON.parse(readFileSync(a.targets, 'utf8'))) { const i = targets.findIndex((x) => x.id === t.id); if (i >= 0) targets[i] = t; else targets.push(t) }
  const states = a.states ? JSON.parse(readFileSync(a.states, 'utf8')) : []

  const chrome = await launchChrome(a.chrome)
  const results = [], skipped = [], errors = []
  const liveFile = join(outDir, 'results.jsonl')
  writeFileSync(liveFile, '')
  const keep = (r) => { r.verdict = verdictOf(r); results.push(r); appendFileSync(liveFile, JSON.stringify(r) + '\n') }
  const fault = (e) => { errors.push(e); process.stderr.write(`\n! ${e.target}${e.state ? ' / ' + e.state : ''}${e.viewport ? ' @' + e.viewport : ''}: ${e.error}\n`) }
  try {
    const cdp = await Cdp.connect(chrome.wsUrl)
    const authed = await openPage(cdp, { gutter: a.gutter })
    await authed.setViewport({ w: 1280, h: 800 })
    await login(authed, base, email, password)
    const params = await discover(authed, base, a)
    await authed.close()
    const { browserContextId: publicCtx } = await cdp.send('Target.createBrowserContext', {})

    // 할 일 목록 — 대상 × (폭 불러오기 | 창 크기 바꾸기), 그리고 상태
    const jobs = []
    for (const t of targets) {
      if (only && !only.some((s) => t.id.includes(s))) continue
      const { path, missing } = fill(t.path, params)
      if (missing.length) { skipped.push({ id: t.id, reason: `주소의 빈칸을 채우지 못했다: ${missing.join(', ')}` }); continue }
      const tStates = states.filter((s) => s.target === t.id)
      if (a.mode !== 'resize') jobs.push({ kind: 'load', t, path, states: tStates })
      if (a.mode !== 'load') jobs.push({ kind: 'resize', t, path })
    }
    for (const s of states) if (!targets.some((t) => t.id === s.target)) skipped.push({ id: s.id, reason: `상태의 대상이 없다: ${s.target}` })

    const worker = async () => {
      const pages = { true: null, false: null }
      const pageFor = async (auth) => { const k = String(auth); if (!pages[k]) pages[k] = await openPage(cdp, { gutter: a.gutter, contextId: auth ? undefined : publicCtx }); return pages[k] }
      for (let job = jobs.shift(); job; job = jobs.shift()) {
        const page = await pageFor(job.t.auth !== false)
        try {
          if (job.kind === 'load') {
            for (const vp of viewports) {
              const t0 = Date.now()
              try {
                await page.setViewport(vp)
                const settled = await page.goto(`${base}${job.path}`)
                const r = await measure(page, vp)
                const shot = a.shots === 'none' ? null : join('shots', `${job.t.id}__${vp.id}.png`)
                if (shot) await shoot(page, vp, join(outDir, shot), a.shots === 'tall', r.mainScrollHeight)
                keep(Object.assign(r, { kind: 'load', target: job.t.id, state: null, viewport: vp.id, settled, shot, ms: Date.now() - t0 }))
              } catch (e) {
                if (e instanceof RunError) throw e
                fault({ target: job.t.id, viewport: vp.id, error: String(e.message || e) })
                continue
              }
              for (const st of job.states) {
                if (st.widths && !st.widths.includes(vp.id)) continue
                try {
                  await page.goto(`${base}${job.path}`)
                  // 바쁜 개발 서버에서는 화면이 그려진 뒤에도 React 가 처리기를 붙이기 전에 누름이 떨어질 수 있다 —
                  // 기다리는 요소가 안 나타나면 바로 앞의 누름을 1초 뒤 다시 한다(최대 두 번)
                  for (let i = 0; i < st.steps.length; i++) {
                    const step = st.steps[i]
                    for (let attempt = 0; ; attempt++) {
                      try { await runStep(page, step); break } catch (e) {
                        const prev = st.steps[i - 1]
                        if (typeof step.wait !== 'string' || !prev || prev.wait !== undefined || attempt >= 2) throw e
                        await sleep(1000)
                        await runStep(page, prev)
                      }
                    }
                    await page.evaluate(`(${settleInPage.toString()})(250, 4000)`)
                  }
                  const sr = await measure(page, vp)
                  const sshot = a.shots === 'none' ? null : join('shots', `${job.t.id}__${st.id}__${vp.id}.png`)
                  if (sshot) await page.screenshot(join(outDir, sshot))
                  keep(Object.assign(sr, { kind: 'state', target: job.t.id, state: st.id, viewport: vp.id, settled: true, shot: sshot }))
                } catch (e) { fault({ target: job.t.id, state: st.id, viewport: vp.id, error: String(e.message || e) }) }
              }
              process.stderr.write('.')
            }
          } else {
            // 창 크기 바꾸기 — 먼저 폭마다 새로 열어 기준을 잡고, 한 번 연 화면을 줄였다 늘린다
            const widths = [...new Set(RESIZE_STEPS)]
            const fresh = {}
            for (const w of widths) {
              const vp = { w, h: RESIZE_HEIGHT }
              await page.setViewport(vp)
              await page.goto(`${base}${job.path}`)
              fresh[w] = await measure(page, vp, { signature: true, mobile: false })
            }
            await page.setViewport({ w: RESIZE_STEPS[0], h: RESIZE_HEIGHT })
            await page.goto(`${base}${job.path}`)
            for (let i = 1; i < RESIZE_STEPS.length; i++) {
              const w = RESIZE_STEPS[i]
              const vp = { w, h: RESIZE_HEIGHT }
              await page.setViewport(vp)
              await sleep(250)
              await page.evaluate(`(${settleInPage.toString()})(300, 4000)`)
              const r = await measure(page, vp, { signature: true, mobile: false })
              const diff = signatureDiff(fresh[w].signature, r.signature)
              const overflowDelta = r.mainOverflow - fresh[w].mainOverflow
              const shot = a.shots === 'none' || (diff.movedCount === 0 && overflowDelta <= 1) ? null : join('shots', `${job.t.id}__resize-${i}-${RESIZE_STEPS[i - 1]}to${w}.png`)
              if (shot) await page.screenshot(join(outDir, shot))
              delete r.signature
              keep(Object.assign(r, { kind: 'resize', target: job.t.id, state: `${RESIZE_STEPS[i - 1]}→${w}`, viewport: String(w), settled: true, shot, resize: { diff, overflowDelta, freshOverflow: fresh[w].mainOverflow } }))
            }
            process.stderr.write('~')
          }
        } catch (e) {
          if (e instanceof RunError) throw e
          fault({ target: job.t.id, kind: job.kind, error: String(e.message || e) })
        }
      }
      for (const p of Object.values(pages)) if (p) await p.close()
    }
    await Promise.all(Array.from({ length: a.concurrency }, worker))
    process.stderr.write('\n')
  } finally {
    chrome.close()
  }

  // 결과 쓰기
  const order = (r) => `${r.target}|${r.kind}|${r.state || ''}|${String(r.vw).padStart(5, '0')}`
  results.sort((x, y) => order(x).localeCompare(order(y)))
  writeFileSync(join(outDir, 'results.json'), JSON.stringify({ base, gutter: a.gutter, mode: a.mode, viewports: viewports.map((v) => v.id), results, skipped, errors }, null, 1))
  const fails = results.filter((r) => r.verdict.fail.length)
  const stale = results.filter((r) => r.kind === 'resize' && (r.resize.diff.movedCount > 0 || r.resize.overflowDelta > 1))
  const lines = ['# 반응형 점검 결과', '', `- 주소: ${base} · 방식: ${a.mode} · 스크롤바 자리: ${a.gutter}px`, `- 잰 화면: ${results.length} · fail: ${fails.length} · 창 크기를 바꾼 뒤 배치가 다른 것: ${stale.length} · 건너뜀: ${skipped.length} · 실행 오류: ${errors.length}`, '']
  if (skipped.length) lines.push('## 건너뛴 대상', '', ...skipped.map((s) => `- ${s.id}: ${s.reason}`), '')
  if (errors.length) lines.push('## 실행 오류', '', ...errors.map((e) => `- ${e.target}${e.state ? ' / ' + e.state : ''}${e.viewport ? ' @' + e.viewport : ''}: ${e.error}`), '')
  lines.push('## fail', '', '| 대상 | 상태 | 폭 | 무엇이 | 원인에 가까운 요소 |', '|---|---|---|---|---|')
  for (const r of fails) {
    const lead = r.wideLeaves[0] || r.clipped[0] || r.overlays[0] || r.squashed[0] || r.covered[0]
    lines.push(`| ${r.target} | ${r.state || ''} | ${r.vw} | ${r.verdict.fail.join(' · ')} | ${lead ? '`' + (lead.cls || lead.path).slice(0, 90).replace(/\|/g, '\\|') + '`' + (lead.over ? ` +${lead.over}px` : '') : ''} |`)
  }
  if (stale.length) {
    lines.push('', '## 창 크기를 바꾼 뒤 새로 연 화면과 다른 것', '', '| 대상 | 바꾼 폭 | 달라진 요소 수 | 넘침 차이 | 예 |', '|---|---|---|---|---|')
    for (const r of stale) lines.push(`| ${r.target} | ${r.state} | ${r.resize.diff.movedCount} | ${r.resize.overflowDelta} | ${r.resize.diff.moved.slice(0, 2).map((m) => `\`${m.key}\` ${m.fresh.join('/')}→${m.resized.join('/')}`).join(' ; ')} |`)
  }
  const warnCount = {}
  for (const r of results) for (const w of r.verdict.warn) { const k = w.replace(/\d+%?/g, 'N'); warnCount[k] = (warnCount[k] || 0) + 1 }
  lines.push('', '## warn (종류별 화면 수)', '', ...Object.entries(warnCount).sort((x, y) => y[1] - x[1]).map(([k, n]) => `- ${k}: ${n}`), '')
  writeFileSync(join(outDir, 'summary.md'), lines.join('\n'))
  console.log(JSON.stringify({ out: outDir, measured: results.length, fail: fails.length, staleAfterResize: stale.length, skipped: skipped.length, errors: errors.length }))
  return fails.length > 0 ? 1 : 0
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(new URL(import.meta.url).pathname)) {
  // 한 화면의 시한 초과가 실행 전체를 죽이지 않게 — 그 화면은 실행 오류로 남고 나머지는 계속 잰다
  process.on('unhandledRejection', (e) => { process.stderr.write(`\n! 처리 안 된 거부: ${e && e.message ? e.message : e}\n`) })
  main().then((code) => process.exit(code), (e) => {
    console.error(e instanceof RunError ? `✗ ${e.message}` : e)
    process.exit(2)
  })
}
