// src/components/agents/livePortraitEngine.ts — 실사 인물 사진 한 장을 입체로 세워 움직이는 렌더러(WebGL, 외부 라이브러리 없음).
// 사진마다 미리 뽑아 둔 거리·인물·윤곽 지도(public/agent-portraits/live/*-map.webp)로 격자를 앞뒤로 세우고,
// 숨쉬기·고개·깜빡임·타이핑·손 흔들기는 셰이더가 격자를 살짝 밀어 만든다. 얼굴을 새로 그리지 않으므로 사진 속 인물 그대로다.
// 자리마다 WebGL 문맥을 만들면 브라우저 한도(대개 16개)에 걸린다 — 문맥 하나로 차례로 그려 자리의 2D 캔버스에 옮긴다.
import type { LivePortraitSpec } from './portraitLive'

/** type 타이핑 · sip 컵 들기 · wave 손 흔들기 · sleep 졸기 · calm 숨쉬기와 고개만 */
export type LiveMotion = 'type' | 'sip' | 'wave' | 'sleep' | 'calm'
export interface LiveView {
  canvas: HTMLCanvasElement
  /** live 폴더의 파일 이름 앞부분(예: cat-work) */
  name: string
  spec: LivePortraitSpec
  motion: LiveMotion
  /** 같은 화면의 인물들이 한 박자로 움직이지 않게 하는 어긋남(초) */
  phase: number
  /** 졸기 사진이 없는 인물은 눈을 감긴다 */
  eyesClosed: boolean
}

const FRAME_MS = 1000 / 30
const COLS = 110, ROWS = 100
const MOTION_ID: Record<LiveMotion, number> = { type: 0, sip: 1, wave: 2, sleep: 3, calm: 4 }

const VERT = `
attribute vec2 a;
uniform sampler2D map; uniform float t, bg, kind; uniform vec4 head, h0, h1; uniform vec2 neck, cam, wrist; uniform float handZ;
varying vec2 q;
const float A = 1.0968, D = 4.3;
float bump(vec2 p, vec4 e){ vec2 d = (p - e.xy) / e.zw; return exp(-dot(d, d)); }
void main(){
  vec2 p = a, o = a; q = a; float z = -.95;
  if (bg > .5) { q = (a - .5) * 1.5 + .5; o = q; }
  else {
    float dep = texture2D(map, vec2(p.x * .5, (2. + p.y) / 3.)).r, per = texture2D(map, vec2(.5 + p.x * .5, (2. + p.y) / 3.)).r;
    z = (dep - .45) * .72;
    float above = 1. - smoothstep(.74, .93, p.y);
    float br = kind > 2.5 && kind < 3.5 ? 1.6 * sin(t * 1.05) : sin(t * 1.5);
    o.y -= .0036 * br * per * above;
    o.x += (p.x - neck.x) * .007 * br * per * bump(p, vec4(neck.x, neck.y + .16, .3, .2));
    // 고개 — 목을 축으로 기울이고, 얼굴 안쪽을 더 많이 밀어 도는 느낌을 낸다
    vec2 h = (p - head.xy) / head.zw; float r = dot(h, h);
    float w = (1. - smoothstep(.75, 1.75, r)) * per * (1. - smoothstep(neck.y - .07, neck.y + .05, p.y));
    float roll = .018 * sin(t * .61) + .011 * sin(t * 1.13 + 1.), nod = .007 * sin(t * .83), yaw = .013 * sin(t * .47 + .6) + cam.x * .02;
    if (kind < .5) roll += .006 * sin(t * 2.4);
    else if (kind < 1.5) { roll *= 1.4; yaw *= 1.3; }
    else if (kind < 2.5) roll = roll * 1.2 + .012 * sin(t * 1.9);
    else if (kind < 3.5) { float n = pow(max(0., sin(t * .55)), 10.); roll = .012 * sin(t * 1.05) + .03 * n; nod = .014 * n; yaw = 0.; }
    vec2 v = (o - neck) * vec2(A, 1.); float c = cos(roll), s = sin(roll);
    vec2 rv = vec2(c * v.x - s * v.y, s * v.x + c * v.y) / vec2(A, 1.) + neck;
    float inner = max(0., 1. - r * .55); rv += vec2(yaw, nod) * inner; o = mix(o, rv, w);
    if (kind < .5) { // 타이핑 — 손 부근만, 쉬었다 치기를 되풀이한다
      float on = smoothstep(-.75, -.55, sin(t * .8)) * per, a0 = bump(p, h0), a1 = bump(p, h1), f = sin(p.x * 95.);
      o.y -= on * (a0 * (.0075 * abs(sin(t * 8.3)) + .005 * f * sin(t * 12.1)) + a1 * (.0075 * abs(sin(t * 7.1 + 1.4)) + .005 * f * sin(t * 10.7 + 2.)));
      o.x += on * .004 * (a0 * sin(t * 2.7) + a1 * sin(t * 2.1 + 1.));
    } else if (kind < 1.5) { // 컵 들기
      float l = .5 + .5 * sin(t * .72); l = l * l * (3. - 2. * l); o.y -= max(bump(p, h0), bump(p, h1)) * .034 * l * per;
    } else if (kind < 2.5) { // 손 흔들기 — 손목을 축으로, 몸통보다 앞에 있는 손만
      vec2 k = (p - h0.xy) / (h0.zw * 1.25); float hw = (1. - smoothstep(.8, 1.7, dot(k, k))) * smoothstep(handZ - .16, handZ - .05, dep) * (1. - smoothstep(wrist.y - .03, wrist.y + .06, p.y));
      float g = .085 * sin(t * 4.2) * smoothstep(-.35, .2, sin(t * .9)); vec2 m = (o - wrist) * vec2(A, 1.);
      o = mix(o, vec2(cos(g) * m.x - sin(g) * m.y, sin(g) * m.x + cos(g) * m.y) / vec2(A, 1.) + wrist, hw);
    }
  }
  vec2 P = vec2(o.x - .5, .5 - o.y) * 2.1; P -= cam * z / (D - z);
  gl_Position = vec4(P, bg > .5 ? .9 : -z, 1.);
}`

const FRAG = `
precision highp float;
uniform sampler2D photo, map; uniform float bg, blink; uniform vec4 e0, e1; varying vec2 q;
// 윗눈꺼풀 선을 아래로 끌어내린다 — 눈 위 살갗이 늘어나 덮는다
vec2 lid(vec2 p, vec4 e){
  float x = (p.x - e.x) / e.y; if (abs(x) >= 1.) return p;
  float k = 1. - x * x, mid = mix(e.z, e.w, .62), y0 = e.z - .0115;
  float yt = max(mid - (mid - e.z) * k, y0 + .002), yc = mix(yt, mid + (e.w - mid) * k * .75, blink);
  return p.y > y0 && p.y < yc ? vec2(p.x, y0 + (p.y - y0) * (yt - y0) / (yc - y0)) : p;
}
void main(){
  if (bg > .5) { gl_FragColor = vec4(texture2D(photo, 1. - abs(1. - abs(q))).rgb, 1.); return; }
  vec2 p = blink > .001 ? lid(lid(q, e0), e1) : q;
  float al = texture2D(map, vec2(q.x, q.y * 2. / 3.)).r;
  gl_FragColor = vec4(texture2D(photo, p).rgb * al, al);
}`

type Tex = { tex: WebGLTexture; refs: number; ready: boolean; failed: boolean }
type Entry = { v: LiveView; ctx: CanvasRenderingContext2D; visible: boolean; cam: [number, number]; aim: [number, number] | null; nextBlink: number; urls: string[]; shown: boolean }

class Engine {
  private gl: WebGLRenderingContext
  private out: HTMLCanvasElement
  private u: Record<string, WebGLUniformLocation | null> = {}
  private textures = new Map<string, Tex>()
  private views = new Map<HTMLCanvasElement, Entry>()
  private grid: { n: number; from: number }
  private raf = 0
  private last = 0
  private clock = 0
  private seen: IntersectionObserver
  lost = false

  constructor() {
    this.out = document.createElement('canvas')
    const gl = this.out.getContext('webgl', { alpha: false, antialias: true, powerPreference: 'low-power' })
    if (!gl || gl.getParameter(gl.MAX_VERTEX_TEXTURE_IMAGE_UNITS) < 1) throw new Error('live portrait: webgl unavailable')
    this.gl = gl
    const prog = gl.createProgram()!
    for (const [type, src] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, FRAG]] as const) {
      const sh = gl.createShader(type)!
      gl.shaderSource(sh, src); gl.compileShader(sh); gl.attachShader(prog, sh)
    }
    gl.linkProgram(prog)
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(`live portrait: ${gl.getProgramInfoLog(prog)}`)
    gl.useProgram(prog)
    for (const n of ['map', 'photo', 't', 'bg', 'kind', 'head', 'h0', 'h1', 'neck', 'cam', 'wrist', 'handZ', 'blink', 'e0', 'e1']) this.u[n] = gl.getUniformLocation(prog, n)
    // 앞 4점은 배경판, 나머지는 인물 격자
    const pts: number[] = [0, 0, 1, 0, 0, 1, 1, 1], idx: number[] = [0, 1, 2, 2, 1, 3]
    for (let y = 0; y <= ROWS; y++) for (let x = 0; x <= COLS; x++) pts.push(x / COLS, y / ROWS)
    for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) { const i = 4 + y * (COLS + 1) + x; idx.push(i, i + 1, i + COLS + 1, i + COLS + 1, i + 1, i + COLS + 2) }
    this.grid = { n: idx.length - 6, from: 12 }
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(pts), gl.STATIC_DRAW)
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(idx), gl.STATIC_DRAW)
    const at = gl.getAttribLocation(prog, 'a'); gl.enableVertexAttribArray(at); gl.vertexAttribPointer(at, 2, gl.FLOAT, false, 0, 0)
    gl.uniform1i(this.u.photo, 0); gl.uniform1i(this.u.map, 1)
    gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
    // 문맥을 잃으면 캔버스를 걷어 밑에 깔린 사진으로 돌아간다 — 다시 만들려 애쓰지 않는다
    this.out.addEventListener('webglcontextlost', () => { this.lost = true; cancelAnimationFrame(this.raf); this.raf = 0; for (const e of this.views.values()) this.show(e, false) })
    this.seen = new IntersectionObserver(list => {
      for (const i of list) { const e = this.views.get(i.target as HTMLCanvasElement); if (e) e.visible = i.isIntersecting }
      this.wake()
    }, { rootMargin: '80px' })
  }

  add(v: LiveView): () => void {
    const ctx = v.canvas.getContext('2d', { alpha: false })
    if (!ctx || this.lost) return () => {}
    const base = `/agent-portraits/live/${v.name}`
    const e: Entry = { v, ctx, visible: false, cam: [0, 0], aim: null, nextBlink: this.clock + 1 + (v.phase % 3), urls: [`${base}.webp`, `${base}-map.webp`, `${base}-bg.webp`], shown: false }
    this.views.set(v.canvas, e)
    e.urls.forEach(u => this.load(u))
    this.seen.observe(v.canvas)
    const host = v.canvas.parentElement
    const move = (ev: PointerEvent) => { const r = v.canvas.getBoundingClientRect(); e.aim = [((ev.clientX - r.left) / r.width) * 2 - 1, 1 - ((ev.clientY - r.top) / r.height) * 2] }
    const leave = () => { e.aim = null }
    host?.addEventListener('pointermove', move); host?.addEventListener('pointerleave', leave)
    return () => {
      host?.removeEventListener('pointermove', move); host?.removeEventListener('pointerleave', leave)
      this.seen.unobserve(v.canvas); this.show(e, false); this.views.delete(v.canvas)
      for (const u of e.urls) { const x = this.textures.get(u); if (x && --x.refs <= 0) { this.gl.deleteTexture(x.tex); this.textures.delete(u) } }
    }
  }

  private show(e: Entry, on: boolean) {
    if (e.shown === on) return
    e.shown = on
    if (on) e.v.canvas.dataset.ready = '1'
    else delete e.v.canvas.dataset.ready
  }

  private load(url: string) {
    const had = this.textures.get(url)
    if (had) { had.refs++; return }
    const gl = this.gl, x: Tex = { tex: gl.createTexture()!, refs: 1, ready: false, failed: false }
    this.textures.set(url, x)
    const img = new Image()
    img.decoding = 'async'
    img.onload = () => {
      if (this.textures.get(url) !== x || this.lost) return
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, x.tex)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, img)
      for (const [k, val] of [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR]]) gl.texParameteri(gl.TEXTURE_2D, k, val)
      x.ready = true; this.wake()
    }
    // 자료를 못 받으면 그 자리는 사진 그대로 남는다
    img.onerror = () => { x.failed = true; console.warn('[agents] 입체 인물 자료를 읽지 못했습니다', url) }
    img.src = url
  }

  private wake() {
    if (!this.raf && !this.lost) { this.last = 0; this.raf = requestAnimationFrame(this.tick) }
  }

  private tick = (now: number) => {
    this.raf = 0
    let live = false
    for (const e of this.views.values()) if (e.visible) live = true
    if (!live || this.lost) return // 보이는 자리가 없으면 멈추고, 다시 보이면 관찰자가 깨운다
    this.raf = requestAnimationFrame(this.tick)
    if (this.last && now - this.last < FRAME_MS - 2) return
    const dt = this.last ? Math.min(0.1, (now - this.last) / 1000) : 0
    this.last = now; this.clock += dt
    for (const e of this.views.values()) if (e.visible) this.draw(e, dt)
  }

  private draw(e: Entry, dt: number) {
    const [photo, map, bg] = e.urls.map(u => this.textures.get(u))
    if (!photo?.ready || !map?.ready || !bg?.ready) return
    const { gl, u } = this, { v } = e, c = v.canvas
    const dpr = Math.min(window.devicePixelRatio || 1, 2), W = Math.round(c.clientWidth * dpr), H = Math.round(c.clientHeight * dpr)
    if (W < 2 || H < 2) return
    if (c.width !== W || c.height !== H) { c.width = W; c.height = H }
    if (this.out.width < W || this.out.height < H) { this.out.width = Math.max(this.out.width, W); this.out.height = Math.max(this.out.height, H) }
    const t = this.clock + v.phase, k = 1 - Math.exp(-3.5 * dt)
    const aim = e.aim ?? [Math.sin(t * 0.45) * 0.7, Math.sin(t * 0.31) * 0.3]
    e.cam[0] += (aim[0] - e.cam[0]) * k; e.cam[1] += (aim[1] - e.cam[1]) * k
    let blink = v.eyesClosed ? 1 : 0
    if (!v.eyesClosed && v.motion !== 'sleep' && this.clock > e.nextBlink) {
      const b = (this.clock - e.nextBlink) / 0.2
      if (b > 1) e.nextBlink = this.clock + 2 + Math.random() * 3.5
      else blink = b < 0.4 ? b / 0.4 : 1 - (b - 0.4) / 0.6
    }
    const s = v.spec, h0 = s.hands[0] ?? [0, 2, 0.05, 0.05], h1 = s.hands[1] ?? [0, 2, 0.05, 0.05], none = [0, 0.0001, 0, 0]
    gl.viewport(0, this.out.height - H, W, H)
    gl.clear(gl.DEPTH_BUFFER_BIT)
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, map.tex)
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, bg.tex)
    gl.uniform1f(u.t, t); gl.uniform2f(u.cam, e.cam[0] * 0.5, e.cam[1] * 0.16); gl.uniform1f(u.kind, MOTION_ID[v.motion])
    gl.uniform4fv(u.head, s.head); gl.uniform2fv(u.neck, s.neck); gl.uniform4fv(u.h0, h0); gl.uniform4fv(u.h1, h1)
    gl.uniform2fv(u.wrist, s.wrist ?? [0, 0]); gl.uniform1f(u.handZ, s.handZ ?? 1)
    gl.uniform4fv(u.e0, s.eyes?.[0] ?? none); gl.uniform4fv(u.e1, s.eyes?.[1] ?? none)
    gl.uniform1f(u.bg, 1); gl.uniform1f(u.blink, 0); gl.drawElements(gl.TRIANGLES, 6, gl.UNSIGNED_SHORT, 0)
    gl.bindTexture(gl.TEXTURE_2D, photo.tex)
    gl.uniform1f(u.bg, 0); gl.uniform1f(u.blink, s.eyes ? blink : 0); gl.drawElements(gl.TRIANGLES, this.grid.n, gl.UNSIGNED_SHORT, this.grid.from)
    e.ctx.drawImage(this.out, 0, 0, W, H, 0, 0, W, H)
    this.show(e, true)
  }
}

let engine: Engine | null | undefined
/** 자리 하나를 렌더러에 올린다. WebGL 을 못 쓰면 아무것도 하지 않는다(밑에 깔린 사진이 그대로 보인다). */
export function mountLivePortrait(v: LiveView): () => void {
  if (engine === undefined || engine?.lost) {
    try { engine = new Engine() } catch (err) { engine = null; console.warn('[agents] 입체 인물을 켜지 못해 사진으로 보입니다', err) }
  }
  return engine ? engine.add(v) : () => {}
}
