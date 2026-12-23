// src/components/agents/livePortraitShader.ts — 입체 인물의 움직임(GLSL). 평면 화면(livePortraitEngine)과 3D 사무실(office3dScene)이 같은 식을 쓴다.
// 좌표는 사진 왼쪽 위가 (0,0) 인 비율이다. 얼굴을 새로 그리지 않고 격자를 살짝 밀기만 하므로 사진 속 인물 그대로다.

/** vec2 pose(사진 좌표, 거리값, 인물값, 시선) → 옮긴 좌표. kind 0 타이핑 · 1 컵 · 2 손 흔들기 · 3 졸기 · 4 숨쉬기만 */
export const POSE_GLSL = `
uniform float t, kind, handZ; uniform vec4 head, h0, h1; uniform vec2 neck, wrist;
const float A = 1.0968;
float bump(vec2 p, vec4 e){ vec2 d = (p - e.xy) / e.zw; return exp(-dot(d, d)); }
vec2 pose(vec2 p, float dep, float per, vec2 cam){
  vec2 o = p;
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
  return o;
}`

/** vec2 lid(사진 좌표, 눈) — 윗눈꺼풀 선을 아래로 끌어내린다. 눈 위 살갗이 늘어나 덮는다. */
export const LID_GLSL = `
uniform float blink; uniform vec4 e0, e1;
vec2 lid(vec2 p, vec4 e){
  float x = (p.x - e.x) / e.y; if (abs(x) >= 1.) return p;
  float k = 1. - x * x, mid = mix(e.z, e.w, .62), y0 = e.z - .0115;
  float yt = max(mid - (mid - e.z) * k, y0 + .002), yc = mix(yt, mid + (e.w - mid) * k * .75, blink);
  return p.y > y0 && p.y < yc ? vec2(p.x, y0 + (p.y - y0) * (yt - y0) / (yc - y0)) : p;
}`
