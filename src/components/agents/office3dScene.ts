// src/components/agents/office3dScene.ts — 3D 사무실의 장면(three.js). 이 파일은 3D 보기를 열 때만 내려받는다.
// 인물은 만화 모형이 아니라 지금 쓰는 실사 사진에서 사람만 오려(live/*-map.webp) 거리값만큼 앞뒤로 세운 것이다.
// 사진은 앞에서 찍은 한 장뿐이라 뒤로는 돌 수 없다 — 시점을 앞쪽 부채꼴로 묶고, 인물이 보는 쪽으로 조금 따라 돈다.
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import type { LiveMotion } from './livePortraitEngine'
import { LID_GLSL, POSE_GLSL } from './livePortraitShader'
import type { LivePortraitSpec } from './portraitLive'

export interface OfficeDesk3D {
  key: string
  /** null 이면 빈자리(의자만) */
  person: { name: string; spec: LivePortraitSpec; motion: LiveMotion; eyesClosed: boolean; phase: number } | null
  screen: 'work' | 'idle' | 'off'
}
export interface OfficeScene {
  setDesks(desks: readonly OfficeDesk3D[]): void
  /** 자리로 다가간다. null 이면 전체 보기로 돌아간다 */
  focus(key: string | null): void
  zoom(factor: number): void
  dispose(): void
}
export interface DeskPlace { x: number; y: number; headX: number; headY: number }
export interface OfficeSceneOptions {
  host: HTMLElement
  still: boolean
  /** 프레임마다 자리의 이름표(책상 앞판)와 말풍선(머리 위) 위치(px). 화면 밖이면 null. spacing 은 이웃 자리 사이 간격(px) */
  onPlace(places: ReadonlyMap<string, DeskPlace | null>, spacing: number): void
  onPick(key: string): void
  onLost(): void
}

const MOTION_ID: Record<LiveMotion, number> = { type: 0, sip: 1, wave: 2, sleep: 3, calm: 4 }
const GAP_X = 2.05, GAP_Z = 2.8, DESK_Y = 0.74, PW = 0.98, PH = PW / 1.0968
/** 책상 위 화분이나 책상이 조금만 걸쳐 찍힌 사진 — 사람만 오리면 조각이 떠 보여 함께 뺀다. */
const NO_POT = new Set(['cat-work', 'cat-stale', 'cat-blocked', 'p10-work', 'p10-blocked', 'p13-work', 'p23-blocked', 'p39-blocked', 'p44-blocked'])
const FRAME_MS = 1000 / 30

const VERT = `
uniform sampler2D map; varying vec2 q;
${POSE_GLSL}
void main(){
  vec2 p = position.xy; q = p;
  float dep = texture2D(map, vec2(p.x * .5, (2. + p.y) / 3.)).r, per = texture2D(map, vec2(.5 + p.x * .5, (2. + p.y) / 3.)).r;
  vec2 o = pose(p, dep, per, vec2(0.));
  gl_Position = projectionMatrix * modelViewMatrix * vec4((o.x - .5) * ${PW.toFixed(4)}, (1. - o.y) * ${PH.toFixed(4)}, (dep - .4) * .5, 1.);
}`
const FRAG = `
uniform sampler2D photo, map; uniform float dim, plant; varying vec2 q;
${LID_GLSL}
void main(){
  vec2 p = blink > .001 ? lid(lid(q, e0), e1) : q;
  float al = texture2D(map, vec2(q.x, q.y * 2. / 3.)).r, per = texture2D(map, vec2(.5 + q.x * .5, (2. + q.y) / 3.)).r, dep = texture2D(map, vec2(q.x * .5, (2. + q.y) / 3.)).r;
  // 사람만 남긴다. 사람 앞을 가린 책상 위 화분은 함께 남긴다 — 빼면 몸에 구멍이 난다
  float pot = smoothstep(.78, .86, dep) * step(q.x, .34) * step(.7, q.y) * plant;
  float a = al * max(smoothstep(.38, .62, per), pot);
  if (a < .06) discard;
  vec3 c = texture2D(photo, p).rgb;
  c = mix(c, vec3(dot(c, vec3(.3, .59, .11))) * .9, dim * .4);
  gl_FragColor = vec4(c, a);
}`

function canvasTexture(w: number, h: number, draw: (x: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
  const c = document.createElement('canvas')
  c.width = w; c.height = h
  const x = c.getContext('2d')
  if (x) draw(x)
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4
  return t
}

type Person = { mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>; desk: OfficeDesk3D; nextBlink: number; yaw: number; urls: string[] }

export function createOfficeScene(opt: OfficeSceneOptions): OfficeScene {
  const { host } = opt
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'low-power' })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap; renderer.shadowMap.autoUpdate = false
  renderer.toneMapping = THREE.NeutralToneMapping
  const el = renderer.domElement
  el.style.display = 'block'
  host.prepend(el)

  const scene = new THREE.Scene()
  scene.background = new THREE.Color('#eef2f6')
  const pm = new THREE.PMREMGenerator(renderer), env = pm.fromScene(new RoomEnvironment(), 0.04)
  pm.dispose()
  scene.environment = env.texture; scene.environmentIntensity = 0.55
  scene.add(new THREE.HemisphereLight('#ffffff', '#d8cfc2', 0.9))
  const sun = new THREE.DirectionalLight('#fff4e2', 2)
  sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); sun.shadow.radius = 5; sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.02
  scene.add(sun, sun.target)

  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 120)
  const ctl = new OrbitControls(camera, el)
  Object.assign(ctl, { enableDamping: true, dampingFactor: 0.08, enablePan: false, minPolarAngle: 0.85, maxPolarAngle: 1.5, minAzimuthAngle: -0.75, maxAzimuthAngle: 0.75 })
  el.style.touchAction = 'pan-y' // 폰에서 위아래로 밀면 페이지가 움직인다

  const mat = (color: string, o: THREE.MeshStandardMaterialParameters = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.75, ...o })
  const M = {
    top: mat('#f7f5f1', { roughness: 0.45 }), wood: mat('#d9cdbd', { roughness: 0.7 }), metal: mat('#c9ced6', { metalness: 0.6, roughness: 0.35 }),
    dark: mat('#30353e', { roughness: 0.5 }), chair: mat('#a9b0ba', { roughness: 0.95 }), wall: mat('#f3f1ec', { emissive: '#f3f1ec', emissiveIntensity: 0.28 }), frame: mat('#ffffff', { roughness: 0.5 }),
    leaf: mat('#4c8a5f', { roughness: 0.6, side: THREE.DoubleSide }), pot: mat('#f0ede6', { roughness: 0.5 }), key: mat('#eceff3'),
  }
  const floorTex = canvasTexture(1024, 1024, x => {
    x.fillStyle = '#b3a08a'; x.fillRect(0, 0, 1024, 1024)
    let s = 7
    const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647
    for (let r = 0; r < 8; r++) for (let c = -1; c < 4; c++) { x.fillStyle = `hsl(${32 + rnd() * 4} ${15 + rnd() * 5}% ${69 + rnd() * 5}%)`; x.fillRect(c * 300 + (r % 2) * 150 + (r % 3) * 40, r * 128, 298, 126) }
  })
  floorTex.wrapS = floorTex.wrapT = THREE.RepeatWrapping
  const viewTex = canvasTexture(1024, 384, x => {
    const g = x.createLinearGradient(0, 0, 0, 384)
    g.addColorStop(0, '#cfe4f6'); g.addColorStop(1, '#f4f9fd'); x.fillStyle = g; x.fillRect(0, 0, 1024, 384)
    x.filter = 'blur(7px)'
    let s = 11
    const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647
    for (const [c, a, b] of [['#cddbe7', 120, 230], ['#b5c8d8', 60, 150]] as const) { x.fillStyle = c; for (let i = -20; i < 1040; i += 50 + rnd() * 40) { const h = a + rnd() * (b - a); x.fillRect(i, 384 - h, 40 + rnd() * 34, h) } }
    x.fillStyle = '#a3c4a2'; for (let i = 0; i < 1060; i += 40) { x.beginPath(); x.ellipse(i, 384, 40, 26 + rnd() * 30, 0, 0, 7); x.fill() }
  })
  const codeTex = canvasTexture(256, 256, x => {
    x.fillStyle = '#162033'; x.fillRect(0, 0, 256, 256)
    let s = 5
    const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647
    for (let r = 0; r < 16; r++) { const i = 12 + Math.floor(rnd() * 3) * 16, w = 40 + rnd() * 110; x.fillStyle = ['#8fb4ff', '#f3c874', '#8fe0c8', '#e3a9f0'][Math.floor(rnd() * 4)]; x.fillRect(i, 5 + r * 16, w, 6); x.fillStyle = '#55627c'; x.fillRect(i + w + 8, 5 + r * 16, w * 0.4, 6) }
  })
  codeTex.wrapT = THREE.RepeatWrapping
  const idleTex = canvasTexture(64, 64, x => { const g = x.createLinearGradient(0, 0, 64, 64); g.addColorStop(0, '#8db4e8'); g.addColorStop(1, '#d9e6f7'); x.fillStyle = g; x.fillRect(0, 0, 64, 64) })
  const shadeTex = canvasTexture(128, 64, x => { x.scale(1, 0.5); const g = x.createRadialGradient(64, 64, 4, 64, 64, 62); g.addColorStop(0, 'rgba(40,34,28,.42)'); g.addColorStop(1, 'rgba(40,34,28,0)'); x.fillStyle = g; x.fillRect(0, 0, 128, 128) })
  const screens = {
    work: new THREE.MeshBasicMaterial({ map: codeTex, toneMapped: false }), idle: new THREE.MeshBasicMaterial({ map: idleTex, toneMapped: false }), off: new THREE.MeshBasicMaterial({ color: '#20252e' }),
  }
  const shadeMat = new THREE.MeshBasicMaterial({ map: shadeTex, transparent: true, depthWrite: false, toneMapped: false })

  // 인물 격자 — 모든 인물이 같이 쓴다
  const COLS = 84, ROWS = 76, grid = new THREE.BufferGeometry()
  { const p: number[] = [], ix: number[] = []
    for (let y = 0; y <= ROWS; y++) for (let x = 0; x <= COLS; x++) p.push(x / COLS, y / ROWS, 0)
    for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) { const i = y * (COLS + 1) + x; ix.push(i, i + COLS + 1, i + 1, i + 1, i + COLS + 1, i + COLS + 2) }
    grid.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); grid.setIndex(ix) }

  const loader = new THREE.TextureLoader(), textures = new Map<string, { tex: THREE.Texture; refs: number; ready: boolean }>()
  const take = (url: string) => {
    let x = textures.get(url)
    if (!x) {
      const e = { tex: null as unknown as THREE.Texture, refs: 0, ready: false }
      e.tex = loader.load(url, () => { e.ready = true; wake() }, undefined, () => console.warn('[agents] 3D 인물 자료를 읽지 못했습니다', url))
      e.tex.flipY = false; e.tex.generateMipmaps = false; e.tex.minFilter = THREE.LinearFilter // 색은 사진 값 그대로 내보낸다(변환 없음)
      textures.set(url, e); x = e
    }
    x.refs++
    return x.tex
  }
  const give = (url: string) => { const x = textures.get(url); if (x && --x.refs <= 0) { x.tex.dispose(); textures.delete(url) } }

  // 가구와 방 — 자리 수가 바뀔 때만 다시 짓는다
  let room = new THREE.Group(), spots: THREE.Vector3[] = [], layout = ''
  const people = new Map<string, Person>(), screenMeshes: THREE.Mesh[] = []
  let desks: readonly OfficeDesk3D[] = [], hits: THREE.Mesh[] = []
  const hitMat = new THREE.MeshBasicMaterial({ visible: false })
  const free = (g: THREE.Object3D) => g.traverse(o => { if (o instanceof THREE.Mesh && o.geometry !== grid) { o.geometry.dispose(); if (o instanceof THREE.InstancedMesh) o.dispose() } })
  const box = (w: number, h: number, d: number, r = 0.012) => new RoundedBoxGeometry(w, h, d, 2, Math.min(r, w / 2.1, h / 2.1, d / 2.1))
  const at = (x: number, y: number, z: number, rx = 0, ry = 0, rz = 0) => new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(1, 1, 1))
  const home = { p: new THREE.Vector3(), t: new THREE.Vector3() }
  let fly: { p: THREE.Vector3; t: THREE.Vector3 } | null = null, focused: string | null = null

  function build(n: number) {
    scene.remove(room); free(room); room = new THREE.Group(); scene.add(room); hits = []; screenMeshes.length = 0
    const cols = narrow() ? Math.min(3, Math.max(1, n)) : n <= 3 ? Math.max(1, n) : n <= 8 ? 4 : n <= 15 ? 5 : n <= 24 ? 6 : 8, rows = Math.ceil(n / cols)
    spots = Array.from({ length: n }, (_, i) => {
      const r = Math.floor(i / cols), inRow = r === rows - 1 ? n - r * cols : cols
      // 줄마다 반 칸씩 어긋나게 앉혀 뒷줄 얼굴이 앞줄 사이로 보이게 한다
      return new THREE.Vector3((i % cols - (inRow - 1) / 2 + (rows > 1 && inRow === cols ? (r % 2 ? 0.25 : -0.25) : 0)) * GAP_X, 0, -r * GAP_Z)
    })
    const W = Math.max(8.4, (cols + 0.5) * GAP_X + 2.6), front = 1.9, apron = 9, back = -(rows - 1) * GAP_Z - 2.1, D = front - back, H = 4.4
    const add = (g: THREE.BufferGeometry, m: THREE.Material, x: number, y: number, z: number, shadow = true) => { const o = new THREE.Mesh(g, m); o.position.set(x, y, z); o.castShadow = shadow; o.receiveShadow = true; room.add(o); return o }
    const every = (g: THREE.BufferGeometry, m: THREE.Material, local: THREE.Matrix4[]) => {
      const o = new THREE.InstancedMesh(g, m, spots.length * local.length)
      spots.forEach((s, i) => local.forEach((l, k) => o.setMatrixAt(i * local.length + k, new THREE.Matrix4().makeTranslation(s).multiply(l))))
      o.castShadow = o.receiveShadow = true; o.frustumCulled = false; room.add(o)
    }
    const floorMat = mat('#ffffff', { map: floorTex, roughness: 0.55 })
    floorTex.repeat.set((W + 30) / 3.4, (D + apron) / 3.4)
    add(new THREE.PlaneGeometry(W + 30, D + apron), floorMat, 0, 0, (front + apron + back) / 2, false).rotation.x = -Math.PI / 2
    // 벽은 안쪽만 보인다 — 옆에서 볼 때 앞을 가리지 않는다
    const bays = Math.max(2, Math.round(W / 2.9)), bw = W / bays
    add(new THREE.PlaneGeometry(W, 0.8), M.wall, 0, 0.4, back, false); add(new THREE.PlaneGeometry(W, 0.4), M.wall, 0, H - 0.2, back, false)
    const view = new THREE.MeshBasicMaterial({ map: viewTex, toneMapped: false })
    add(new THREE.PlaneGeometry(W, 3.2), view, 0, 2.4, back - 0.06, false)
    for (let i = 0; i <= bays; i++) add(box(i % bays ? 0.16 : 0.3, H, 0.12), M.frame, -W / 2 + i * bw, H / 2, back)
    for (let i = 0; i < bays; i++) { const x = -W / 2 + (i + 0.5) * bw; add(box(0.05, 3.2, 0.07), M.frame, x, 2.4, back); add(box(bw, 0.05, 0.22), M.frame, x, 0.82, back + 0.05) }
    for (const s of [-1, 1]) { const w = add(new THREE.PlaneGeometry(D + apron, H), M.wall, s * W / 2, H / 2, (front + apron + back) / 2, false); w.rotation.y = -s * Math.PI / 2 }
    // 큰 화분
    const leafG = new THREE.SphereGeometry(1, 10, 8); leafG.scale(0.09, 0.32, 0.02); leafG.translate(0, 0.32, 0)
    for (const [x, z, s] of [[-W / 2 + 0.55, back + 0.6, 1.15], [W / 2 - 0.55, back + 0.6, 1.3], [-W / 2 + 0.5, front - 0.7, 0.95], [W / 2 - 0.5, front - 0.9, 0.9]]) {
      add(new THREE.CylinderGeometry(0.2 * s, 0.15 * s, 0.36 * s, 28), M.pot, x, 0.18 * s, z)
      const lv = new THREE.InstancedMesh(leafG.clone(), M.leaf, 22)
      for (let i = 0; i < 22; i++) lv.setMatrixAt(i, new THREE.Matrix4().compose(new THREE.Vector3(x, (0.34 + (i / 22) * 0.5) * s, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(1.05 - (i / 22) * 0.75, i * 2.4, 0, 'YXZ')), new THREE.Vector3(s, s, s)))
      lv.castShadow = true; room.add(lv)
    }
    leafG.dispose()
    // 책상·의자·모니터 — 자리마다 같은 모양이라 한 번에 그린다
    const Z = 0.42
    every(box(1.62, 0.04, 0.74, 0.015), M.top, [at(0, DESK_Y - 0.02, Z)])
    every(box(1.5, 0.44, 0.03), M.wood, [at(0, DESK_Y - 0.27, Z + 0.3)])
    every(box(0.05, DESK_Y - 0.04, 0.6), M.top, [at(-0.76, (DESK_Y - 0.04) / 2, Z), at(0.76, (DESK_Y - 0.04) / 2, Z)])
    every(box(0.54, 0.62, 0.07, 0.05), M.chair, [at(-0.06, 0.88, -0.34, -0.1)])
    every(box(0.52, 0.08, 0.5, 0.04), M.chair, [at(-0.06, 0.46, -0.08)])
    every(new THREE.CylinderGeometry(0.03, 0.03, 0.4, 14), M.metal, [at(-0.06, 0.24, -0.08)])
    every(box(0.5, 0.035, 0.06), M.dark, [at(-0.06, 0.05, -0.08), at(-0.06, 0.05, -0.08, 0, 1.05), at(-0.06, 0.05, -0.08, 0, 2.1)])
    const turn = -1.12 // 모니터는 인물의 시선(사진의 오른쪽)을 향한다
    every(box(0.62, 0.37, 0.025, 0.012), M.metal, [at(0.62, DESK_Y + 0.32, 0.3, 0, turn)])
    every(new THREE.CylinderGeometry(0.018, 0.018, 0.2, 12), M.metal, [at(0.635, DESK_Y + 0.09, 0.305)])
    every(box(0.2, 0.012, 0.16), M.metal, [at(0.635, DESK_Y + 0.006, 0.305, 0, turn)])
    every(box(0.42, 0.016, 0.14, 0.006), M.key, [at(0.2, DESK_Y + 0.009, 0.42, 0, 0.12)])
    const sg = new THREE.PlaneGeometry(0.585, 0.335), hg = new THREE.BoxGeometry(1.7, 1.75, 1.2), dg = new THREE.PlaneGeometry(1.05, 0.34)
    spots.forEach((s, i) => {
      const sc = new THREE.Mesh(sg.clone(), screens.off), n0 = new THREE.Vector3(Math.sin(turn), 0, Math.cos(turn)).multiplyScalar(0.0135)
      sc.position.set(s.x + 0.62 + n0.x, DESK_Y + 0.32, s.z + 0.3 + n0.z); sc.rotation.y = turn; room.add(sc); screenMeshes.push(sc)
      const h = new THREE.Mesh(hg.clone(), hitMat); h.position.set(s.x, 0.88, s.z + 0.1); h.userData.i = i; room.add(h); hits.push(h)
      const d = new THREE.Mesh(dg.clone(), shadeMat); d.rotation.x = -Math.PI / 2; d.position.set(s.x, DESK_Y + 0.003, s.z + 0.16); d.renderOrder = 1; d.userData.i = i; d.name = 'shade'; room.add(d)
    })
    for (const g of [sg, hg, dg]) g.dispose()
    const cz = -(rows - 1) * GAP_Z / 2
    sun.position.set(-4, 9, 7 + cz); sun.target.position.set(0, 0, cz)
    const R = Math.max(W, D) / 2 + 2
    Object.assign(sun.shadow.camera, { left: -R, right: R, top: R, bottom: -R, near: 0.5, far: 40 }); sun.shadow.camera.updateProjectionMatrix()
    home.t.set(0, 1.0, cz * 0.8)
    fit()
  }

  /** 모든 자리가 화면에 들어오는 거리 */
  function fit() {
    const xs = spots.map(s => Math.abs(s.x)), half = Math.max(1.1, ...xs) + 0.95, depth = spots.length ? -Math.min(...spots.map(s => s.z)) : 0
    const tan = Math.tan((camera.fov * Math.PI) / 360), d = Math.max(half / (tan * camera.aspect) + depth * 0.42, (1.15 + depth * 0.33) / tan + depth * 0.32)
    const dir = new THREE.Vector3(0.03, 0.26 + Math.min(0.3, depth * 0.045), 1).normalize()
    home.p.copy(home.t).addScaledVector(dir, d)
    ctl.minDistance = 1.9; ctl.maxDistance = home.p.distanceTo(home.t) * 1.25
    if (!focused) { fly = null; camera.position.copy(home.p); ctl.target.copy(home.t) }
  }

  const none = new THREE.Vector4(0, 0.0001, 0, 0), away = new THREE.Vector4(0, 2, 0.05, 0.05)
  const v4 = (a?: readonly number[], d = none) => (a ? new THREE.Vector4(a[0], a[1], a[2], a[3]) : d.clone())
  function seat(desk: OfficeDesk3D, i: number) {
    const p = desk.person
    screenMeshes[i].material = screens[desk.screen]
    if (!p) return
    const base = `/agent-portraits/live/${p.name}`, urls = [`${base}.webp`, `${base}-map.webp`], s = p.spec
    const m = new THREE.ShaderMaterial({
      vertexShader: VERT, fragmentShader: FRAG, transparent: true, side: THREE.DoubleSide,
      uniforms: {
        photo: { value: take(urls[0]) }, map: { value: take(urls[1]) }, t: { value: p.phase }, kind: { value: MOTION_ID[p.motion] }, handZ: { value: s.handZ ?? 1 },
        head: { value: v4(s.head) }, neck: { value: new THREE.Vector2(...s.neck) }, wrist: { value: new THREE.Vector2(...(s.wrist ?? [0, 0])) },
        h0: { value: v4(s.hands[0], away) }, h1: { value: v4(s.hands[1], away) }, e0: { value: v4(s.eyes?.[0]) }, e1: { value: v4(s.eyes?.[1]) },
        blink: { value: p.eyesClosed && s.eyes ? 1 : 0 }, dim: { value: p.motion === 'sleep' ? 1 : 0 }, plant: { value: NO_POT.has(p.name) ? 0 : 1 },
      },
    })
    const mesh = new THREE.Mesh(grid, m)
    mesh.position.set(spots[i].x - 0.03, DESK_Y - 0.035, spots[i].z + 0.08); mesh.frustumCulled = false; mesh.renderOrder = 2; mesh.visible = false
    scene.add(mesh)
    people.set(desk.key, { mesh, desk, nextBlink: clock + 1 + (p.phase % 3), yaw: 0, urls })
  }
  function clearPeople() {
    for (const p of people.values()) { scene.remove(p.mesh); p.mesh.material.dispose(); p.urls.forEach(give) }
    people.clear()
  }

  let raf = 0, last = 0, clock = 0, visible = true, gone = false, W = 0, H = 0, settle = 0, side = 0
  const tmp = new THREE.Vector3(), narrow = () => W > 0 && W < H * 1.05 // 폰 세로 화면은 세 줄로 좁혀 앉힌다
  function wake() { settle = 20; if (!raf && !gone && visible) { last = 0; raf = requestAnimationFrame(tick) } }
  function tick(now: number) {
    raf = 0
    if (gone || !visible) return
    // 동작 줄이기 — 시점을 움직이는 동안만 그린다
    if (!opt.still || settle > 0 || fly) raf = requestAnimationFrame(tick)
    if (last && now - last < FRAME_MS - 2) return
    const dt = last ? Math.min(0.1, (now - last) / 1000) : 0
    last = now; settle--
    if (!opt.still) clock += dt
    if (fly) { const k = 1 - Math.exp(-4.2 * dt); camera.position.lerp(fly.p, k); ctl.target.lerp(fly.t, k); if (camera.position.distanceTo(fly.p) < 0.01) fly = null }
    // 상세 카드가 가운데 뜨므로, 넓은 화면에서는 고른 사람을 왼쪽으로 비켜 세운다
    const want = focused && W > 900 ? W * 0.29 : 0
    side += (want - side) * (opt.still || !dt ? 1 : 1 - Math.exp(-4.2 * dt))
    camera.setViewOffset(W, H, side, 0, W, H)
    ctl.update()
    if (!opt.still) codeTex.offset.y = -Math.floor(clock * 2.2) / 16
    for (const p of people.values()) {
      const u = p.mesh.material.uniforms, me = p.desk.person!
      p.mesh.visible = p.urls.every(x => textures.get(x)?.ready)
      u.t.value = clock + me.phase
      if (!me.eyesClosed && me.motion !== 'sleep' && me.spec.eyes && clock > p.nextBlink) {
        const b = (clock - p.nextBlink) / 0.2
        if (b > 1) { p.nextBlink = clock + 2 + Math.random() * 3.5; u.blink.value = 0 } else u.blink.value = b < 0.4 ? b / 0.4 : 1 - (b - 0.4) / 0.6
      }
      p.mesh.rotation.y = 0.72 * Math.atan2(camera.position.x - p.mesh.position.x, camera.position.z - p.mesh.position.z)
    }
    renderer.render(scene, camera)
    const places = new Map<string, DeskPlace | null>()
    desks.forEach((d, i) => { const px = (y: number, z: number) => { tmp.set(spots[i].x, y, spots[i].z + z).project(camera); return [((tmp.x + 1) / 2) * W, ((1 - tmp.y) / 2) * H, tmp.z] }, [x, y, d1] = px(DESK_Y - 0.26, 0.76), [headX, headY] = px(DESK_Y + PH + 0.02, 0); places.set(d.key, d1 < 1 && x > -40 && x < W + 40 && y > 0 && headY < H ? { x, y, headX, headY } : null) })
    const a = tmp.copy(ctl.target).project(camera).x, b = tmp.copy(ctl.target).add(new THREE.Vector3(GAP_X, 0, 0)).project(camera).x
    opt.onPlace(places, (Math.abs(b - a) / 2) * W)
  }

  const size = () => {
    const w = host.clientWidth, h = host.clientHeight
    if (w < 2 || h < 2 || (w === W && h === H)) return
    W = w; H = h
    renderer.setSize(W, H); camera.aspect = W / H; camera.updateProjectionMatrix(); if (desks.length && layout !== `${desks.length}:${narrow()}`) api.setDesks(desks); else fit()
    wake()
  }
  const ro = new ResizeObserver(size), io = new IntersectionObserver(l => { visible = l[l.length - 1].isIntersecting; if (visible) wake() })
  ro.observe(host); io.observe(host)
  ctl.addEventListener('start', () => { fly = null })
  ctl.addEventListener('change', wake)

  const ray = new THREE.Raycaster(), mouse = new THREE.Vector2()
  let down: [number, number] | null = null
  const hit = (e: PointerEvent): number => {
    const r = el.getBoundingClientRect()
    mouse.set(((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2)
    ray.setFromCamera(mouse, camera)
    return (ray.intersectObjects(hits)[0]?.object.userData.i as number | undefined) ?? -1
  }
  el.addEventListener('pointermove', e => { if (e.pointerType === 'mouse' && !e.buttons) el.style.cursor = hit(e) >= 0 ? 'pointer' : 'grab' })
  el.addEventListener('pointerdown', e => { down = [e.clientX, e.clientY] })
  el.addEventListener('pointerup', e => { if (down && Math.hypot(e.clientX - down[0], e.clientY - down[1]) < 6) { const i = hit(e); if (i >= 0) opt.onPick(desks[i].key) } down = null })
  // 휠은 페이지를 내린다. 확대는 단추나 Ctrl+휠(트랙패드 벌리기)로 한다
  const wheel = (e: WheelEvent) => { if (!e.ctrlKey) e.stopPropagation() }
  host.addEventListener('wheel', wheel, { capture: true })
  el.addEventListener('webglcontextlost', () => { if (!gone) opt.onLost() })

  const api: OfficeScene = {
    setDesks(next) {
      const key = `${next.length}:${narrow()}`
      desks = next
      if (key !== layout) { layout = key; clearPeople(); build(next.length) }
      // 바뀐 자리만 다시 앉힌다 — 30초마다 갱신돼도 움직임이 끊기지 않는다
      const same = (a: OfficeDesk3D, b: OfficeDesk3D) => a.person?.name === b.person?.name && a.person?.motion === b.person?.motion && a.person?.eyesClosed === b.person?.eyesClosed
      const keep = new Set<string>()
      next.forEach((d, i) => {
        const p = people.get(d.key)
        if (p && same(p.desk, d) && p.mesh.position.x === spots[i].x - 0.03 && p.mesh.position.z === spots[i].z + 0.08) { keep.add(d.key); screenMeshes[i].material = screens[d.screen]; return }
      })
      for (const [k, p] of people) if (!keep.has(k)) { scene.remove(p.mesh); p.mesh.material.dispose(); p.urls.forEach(give); people.delete(k) }
      next.forEach((d, i) => { if (!keep.has(d.key)) seat(d, i) })
      room.traverse(o => { if (o.name === 'shade') o.visible = Boolean(next[o.userData.i as number]?.person) })
      if (focused && !next.some(d => d.key === focused)) focused = null
      renderer.shadowMap.needsUpdate = true
      wake()
    },
    focus(key) {
      focused = key
      const i = key ? desks.findIndex(d => d.key === key) : -1
      if (i < 0) { focused = null; fly = { p: home.p.clone(), t: home.t.clone() } } else {
        const t = new THREE.Vector3(spots[i].x + 0.1, 1.12, spots[i].z)
        fly = { t, p: t.clone().add(new THREE.Vector3(0.45, 0.62, 3.3).multiplyScalar(Math.max(1, 1.1 / camera.aspect))) }
      }
      if (opt.still && fly) { camera.position.copy(fly.p); ctl.target.copy(fly.t); fly = null }
      wake()
    },
    zoom(f) {
      const d = camera.position.clone().sub(ctl.target), len = Math.min(ctl.maxDistance, Math.max(ctl.minDistance, d.length() * f))
      fly = { p: ctl.target.clone().add(d.setLength(len)), t: ctl.target.clone() }
      if (opt.still) { camera.position.copy(fly.p); fly = null }
      wake()
    },
    dispose() {
      gone = true; cancelAnimationFrame(raf); ro.disconnect(); io.disconnect(); ctl.dispose(); host.removeEventListener('wheel', wheel, { capture: true })
      clearPeople(); free(room); grid.dispose(); env.dispose(); sun.dispose()
      for (const t of [floorTex, viewTex, codeTex, idleTex, shadeTex]) t.dispose()
      for (const m of [...Object.values(M), ...Object.values(screens), shadeMat, hitMat]) m.dispose()
      renderer.dispose(); renderer.forceContextLoss(); el.remove()
    },
  }
  size()
  return api
}
