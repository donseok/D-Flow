# 에이전트 PC 연결 한 길·Windows 직접 지원 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** macOS 와 Windows(직접 설치) 개발자가 "요청 복사 → AI CLI 에 붙여 넣기 → 브라우저에서 허용" 한 길로 PC 를 연결하고, 연결 뒤 Claude Code·Codex 어느 쪽에서도 내 작업을 처리할 수 있게 한다.

**Architecture:** 연결 명령을 Node 만 쓰는 한 줄로 바꿔 셸을 가리지 않게 하고, 실행기(`kit/agent.mjs`)에 얇은 플랫폼 층(셸 찾기·OS 판정·브라우저·jq 설치·`dflow` 통과 명령)을 더한다. 킷 셸 스크립트는 그대로 두고 Windows 에서는 Git for Windows 의 `sh` 로 돌린다. 검증은 GitHub Actions 의 Windows·macOS·Ubuntu 러너에서 가짜 서버 + 진짜 킷 스크립트로 한다.

**Tech Stack:** Node.js 20+(의존성 없는 ESM 실행기), POSIX sh(킷), Next.js 15·TypeScript·vitest, Supabase(Postgres) 마이그레이션, GitHub Actions.

**Spec:** `docs/superpowers/specs/2026-12-22-agent-connect-one-path-design.md`

## Global Constraints

- 실행기는 npm 의존이 없어야 한다. Node 20 미만이면 멈춘다.
- 연결 보안 모델을 바꾸지 않는다: 키는 PC 에서 만들고 서버에는 접두사·해시만, 확인 번호 비교, 10분(`PAIR_MS = 600_000`), 명령을 복사한 브라우저에서만 허용.
- 키·`.env` 내용을 화면·로그·테스트 출력에 찍지 않는다.
- 명령 한 줄은 같은 문자열이 zsh · bash · Git Bash · Windows PowerShell 5.1 · PowerShell 7 에서 돈다(cmd 는 목표가 아니다). 스크립트 안에 `$` · 백틱 · `!` · `"` · `%` · `\` · 줄바꿈을 쓰지 않는다.
- macOS·Linux·WSL 의 지금 동작을 깨지 않는다. WSL 은 Linux 로 돈다.
- 실제 Windows PC 확인(스펙 §7) 전에는 화면·매뉴얼에 Windows 를 "확인 중"으로 적는다.
- 킷 셸 스크립트에 PATH 를 고치는 코드를 넣지 않는다(스펙 §5.3).
- 제품 문구는 한국어 사전(`src/lib/i18n/dict/*`)에만 둔다.
- 리포 규칙(`CLAUDE.md`): `git add -A` 금지(파일명 명시) · 마이그레이션은 별도 커밋 + `supabase/rollbacks/` 롤백 파일 · 커밋 메시지는 한국어("왜") · 킷 문서에 `docs/superpowers`·`/Users/`·`/home/` 금지 · push 는 사람 확인 후 · `main` push = 운영 배포, 마이그레이션은 운영 DB 에 먼저 적용.
- 작업 브랜치: `kit/windows-connect`. `main` 에는 Task 11 에서만 합친다. 커밋 끝줄: `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`.
- 로컬 개발 DB(`supabase_*_d-flow`)는 건드리지 않는다. 마이그레이션 리허설은 포트를 옮긴 전용 스택에서 한다(아래 「진행 상황 · 인계」의 절차).

## Review Focus

테스트가 없으면 실제 사용자가 가장 먼저 밟을 것들. 각 줄의 테스트는 괄호 안 Task 에 넣었다.

1. **공백·한글이 든 경로** — Windows 사용자 폴더(`C:\Users\홍 길동`)와 `C:\Program Files\Git`. 명령 한 줄과 셸 찾기가 그대로 돌아야 한다. (Task 1 Step 1, Task 2 Step 1)
2. **`sh` 가 PATH 에 없고 Git 이 표준 위치가 아닌 PC**(scoop·포터블·ARM64). Git 루트를 찾아 올라가야 하고, 끝내 못 찾으면 "Git for Windows 를 설치하세요"로 멈춰야 한다. (Task 2 Step 1)
3. **jq 설치가 안 되는 PC**(winget 없음·사내 차단·설치는 됐는데 위치를 못 찾음). 반쪽 연결로 넘어가지 않고 안내와 함께 멈춰야 한다. (Task 4 Step 1)
4. **이미 연결된 저장소에서 같은 요청을 다시 붙여 넣기.** 오류가 아니라 점검만 하고 0 으로 끝나야 하며 `.env` 는 바뀌지 않아야 한다. (Task 3 Step 1, Task 9 Step 2)
5. **CRLF** — Windows 에서 `core.autocrlf=true` 로 받은 저장소와 CRLF 로 저장된 `.env`. 연결과 `dflow.sh list` 가 돌아야 한다. (Task 9 Step 2)

---

## 진행 상황 · 인계

> 작업이 끝날 때마다 이 절을 고친다. 다른 PC 로 옮겨도 이 절만 읽으면 이어갈 수 있어야 한다.

**2026-12-22 14:20 KST 기준 — 운영에 배포했다. 남은 것은 Windows 실기 점검(Task 11 Step 6) 하나다.** 실제 Windows PC 를 쓰는 사람이 `kit/README.md` 의 점검표를 통과해야 "확인 중" 표기 세 곳을 뗀다.

| 항목 | 상태 |
|---|---|
| 브랜치 | `kit/windows-connect` 는 `main` 에 전부 들어갔다(`main` = `d26e31f2`). 남겨 둔 브랜치는 지워도 된다 |
| 운영 | 2026-12-22 14:00 배포(사용자 승인). 운영 DB 0069 적용·이력 기록(제약이 네 값을 받는 것 확인) → `main` push → Vercel Ready · 스모크 통과 · 운영의 `/api/kit/agent.mjs`·`connect.sh` 가 저장소와 같음 · Actions `ci`·`pc-connect`(10개 작업) 초록 |
| Task 1~8 | 완료 — 명령 한 줄(Node) · 실행기의 Windows 지원 · 통과 명령·재실행 점검 · jq 설치 · 임시 키 표시 · OS 값 windows(계약 2.7) · 0069(전용 스택 리허설) · 화면 한 길·ZIP 삭제 |
| Task 9 | 완료 — `scripts/connect-e2e.mjs` + `pc-connect` 워크플로, 브랜치 push |
| Task 10 | 완료 — 러너 세 번 만에 초록. 아래 「러너가 드러낸 것」 |
| Task 11 | Step 1~5 완료. **Step 6(Windows 실기) 대기** — 통과하면 `agentStart.require` · `agentHub.connect.windows` · 매뉴얼 `11-agents.md` 의 "확인 중"을 떼고 `npm run manual:build` |

**러너가 드러낸 것(2026-12-22, 세 번 실행)** — 이 Mac 에서는 볼 수 없던 것들이고 모두 고쳤다.

1. 네이티브 `jq.exe` 는 줄끝을 CRLF 로 낸다 — `$(jq -r …)` 값 끝에 CR 이 붙고 `spec.md` 가 통째로 CRLF 였다(리뷰가 남긴 추정이 사실). 킷 스크립트 6개가 Windows 에서만 `jq -b` 를 쓴다.
2. Git 의 sh 는 받은 명령줄을 스스로 다시 나눈다 — 통과 명령의 `it's` 가 `its` 로 도착했다(`*`·`@이름` 도 해석한다). 실행기가 인자를 모두 큰따옴표로 감싼 명령줄을 직접 만든다(`winQuote`).
3. Git for Windows 2.56 은 도구를 `ucrt64` 에 둔다 — 이름 목록에 없어 Git 의 curl·git 이 빠졌다. `git --exec-path` 가 알려 준 자리에서 읽는다.
4. sh 를 직접 띄우면 `HOME` 이 없을 때 홈의 한글이 `? ??` 가 된다(그 PC 의 코드 페이지에 없는 글자) — git 이 홈의 설정을 못 열어 "저장소 안이 아닙니다". 실행기가 Git Bash 와 같은 규칙으로 정한 `HOME` 을 넘긴다(`windowsHome`). `connect.sh` 는 git 이 거부한 이유를 한 줄 보여 준다.
5. Windows 의 curl 은 그런 글자가 든 경로에 쓰지 못한다(`-o` → 23) — 연결 끝의 점검이 "서버에 닿지 않습니다". 폴더로 옮겨 간 뒤 파일 이름만 넘긴다(`dflow.sh` · `connect.sh`).
6. winget 은 `LOCALAPPDATA` 환경변수가 아니라 사용자 프로필에서 설치 폴더를 정한다 — 프로필 쪽과 기기 전체 설치도 찾는다.
7. 테스트 하네스의 Unix 전제(권한 비트 · chmod 로 만든 쓰기 불가 폴더 · stty 만 뺀 PATH · 5초 제한 · 경로 구분자)는 사유를 적어 Windows 에서 건너뛰거나 맞췄다. 검증 스크립트는 Windows 에서 실패하면 같은 셸의 상태(홈 · 도구 위치 · git · jq 줄끝 · curl 쓰기)를 찍는다.

4·5 는 러너가 영어 Windows 라서 드러났다 — 한국어 Windows(코드 페이지 949)의 한글 이름에서는 나타나지 않았을 수 있고, 영어 Windows 를 쓰는 개발자의 한글 사용자 이름에서 나타난다.

**브랜치 전체 리뷰(2026-12-22, 새 리뷰어 1회)** — Critical 0 · Important 4. 셋은 그때 고쳤고(죽은 키 재실행 · 킷 묶기의 Windows 대비 · 검증 스크립트의 PATH·홈), 남긴 하나(jq CRLF)는 위 1번으로 닫았다.

**이어갈 때** — Windows 실기 점검 결과를 먼저 묻는다. 실패한 항목이 있으면 고친 뒤 브랜치에 push 해 `pc-connect` 로 확인한다(Windows 는 이 Mac 에서 돌릴 수 없다). main 에 함께 들어온 것: `force_complete_project` 를 DEFINER 허용 목록에 올림(`tests/rls/schema-invariants.test.ts` — 0070 뒤로 `test:rls` 1건이 빨갰다).

**다른 PC 에서 이어가기**

```bash
git fetch origin && git switch kit/windows-connect
npm install          # pre-push 훅(core.hooksPath)이 걸린다
```

그 뒤 Claude Code 에 "`docs/superpowers/plans/2026-12-22-agent-connect-one-path.md` 계획을 이어서 실행해 줘"라고 하면 된다.

**집 Mac 에만 있어서 따라오지 않는 것**

- **전용 스택으로 마이그레이션 리허설하기**(Task 7·11 — 개발 DB 를 리셋하지 않는 방법). Docker 런타임과 supabase CLI **2.75.0** 이 필요하다.
  1. `supabase/` 를 임시 폴더로 복사하고 그 `config.toml` 의 `project_id` 를 `dflow-rehearsal` 로, 포트를 전부 +1000 으로 바꾼다(api 55321 · db 55322 · shadow 55320 · pooler 55329 · studio 55323 · inbucket 55324 · analytics 55327 · inspector 9083).
  2. 그 임시 폴더에서 `supabase start -x studio,imgproxy,mailpit,edge-runtime,logflare,vector,supavisor` — 빈 DB 에 기준선 + 모든 마이그레이션 + seed 가 적용된다.
  3. `RLS_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55322/postgres npm run test:rls`
  4. HTTP 확인이 필요하면 `AGENT_API_ENABLED=true NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:55321 npx next dev -p 3100`. RLS 픽스처가 남긴 프로젝트 `…7e57-0000000000c1` 에 에이전트 모듈이 켜져 있다.
  5. 끝나면 그 폴더에서 `supabase stop --no-backup`.
- **운영 DB 적용 권한**(Task 11 Step 5). 집 Mac 은 키체인의 `Supabase CLI` 항목으로 `db:apply` 가 된다. 다른 PC 에서는 `npx supabase login` 을 하거나 `SUPABASE_ACCESS_TOKEN` 을 주거나, 운영 적용만 집 Mac 에서 한다.
- 집 Mac 의 로컬 개발 DB 는 이 저장소와 다른 마이그레이션 이력이다(0064 까지, 0062 가 `jira_extensions`). 그 DB 로는 리허설하지 않는다 — 다른 PC 의 로컬 DB 는 `supabase_migrations.schema_migrations` 의 이름을 먼저 확인한다.

**회사 PC 가 Windows 라면** Task 2~4·9 의 결과를 그 PC 에서 바로 돌려 볼 수 있다(스펙 §7 의 실기 확인을 러너보다 먼저 할 수 있다). Git for Windows 의 Git Bash 또는 PowerShell 에서 `npm run test:connect -- --shell bash|pwsh|powershell`.

---

## 파일 지도

| 파일 | 책임 | Task |
|---|---|---|
| `src/lib/domain/agentConnect.ts` | 명령 한 줄(`PAIR_SCRIPT`·`pairingCommand`) | 1 |
| `kit/agent.mjs` | 실행기 — 플랫폼 층, 기존 연결 재실행, `dflow` 통과, jq 설치 | 2·3·4 |
| `kit/connect.sh` | 실행기 경유일 때 `unset DFLOW_TOKEN` 안내 생략 | 5 |
| `src/lib/domain/agentPc.ts` · `src/components/agent-hub/AgentTestCenter.tsx` · `src/lib/agent/externalApi.ts` | OS 값 `windows`, 표기, 계약 2.7 | 6 |
| `supabase/migrations/0069_agent_pc_windows.sql` · `supabase/rollbacks/0069_agent_pc_windows_rollback.sql` | check 제약 | 7 |
| `src/components/agent-hub/PcLauncher.tsx` · `src/lib/i18n/dict/agentsUi.ts` · `src/content/manual/11-agents.md` · `kit/README.md` | 한 길 화면, ZIP 삭제, 문구 | 8 |
| `scripts/connect-e2e.mjs` · `.github/workflows/pc-connect.yml` | 가짜 서버 + 진짜 킷으로 전 과정 | 9 |
| `tests/skills/*.test.ts`(하네스) | Git Bash 기준선 | 10 |
| `docs/runbook-staging.md` · `kit/README.md`(실기 점검표) | 배포·실기 확인 | 11 |

지우는 파일: `src/lib/domain/pcInstaller.ts`, `tests/skills/pc-installer.test.ts`, `.github/workflows/pc-installers.yml`.

---

### Task 1: 셸을 가리지 않는 명령 한 줄

**Files:**
- Modify: `src/lib/domain/agentConnect.ts:63-69`
- Test: `tests/domain/pairing-command.test.ts` (새 파일), `tests/skills/agent-launcher.test.ts:19-24` (기존 단언 유지 확인)

**Interfaces:**
- Produces: `export const PAIR_SCRIPT: string` · `pairingCommand(origin, project, nonce): string | null` — 반환 꼴은 정확히 `node -e "${PAIR_SCRIPT}" ${origin} ${project} ${nonce}`. 뒤에 ` --guided` 를 붙여도 실행기에 전달된다(Task 8 이 그렇게 쓴다).

- [ ] **Step 1: 실패하는 테스트를 쓴다** — `tests/domain/pairing-command.test.ts`

```ts
it('스크립트에 셸마다 뜻이 달라지는 문자가 없다', () => {
  expect(PAIR_SCRIPT).not.toMatch(/[$`!"%\\\r\n]/)
})
it('명령은 node -e 한 줄이고 값은 인자로만 넘긴다', () => {
  expect(pairingCommand('https://example.org', P, N)).toBe(`node -e "${PAIR_SCRIPT}" https://example.org ${P} ${N}`)
  expect(PAIR_SCRIPT).not.toContain('example.org')
})
// 이 PC 에 있는 셸 전부에서 실제로 돌린다. 127.0.0.1 임시 서버가 /api/kit/agent.mjs 로
// "받은 인자를 argv.json 에 쓰는" 스텁을 준다. 홈은 공백·한글이 든 임시 폴더(HOME·USERPROFILE 둘 다 지정).
it.each(shells)('%s 에서 실행기를 받아 인자 그대로 실행한다', async (shell) => {
  // 기대: 종료 0, <홈>/.dflow/agent.mjs 존재, argv.json == [origin, P, N, '--guided']
})
it('서버가 404 면 0 이 아닌 코드로 끝나고 파일을 남기지 않는다', …)
```

`shells` 는 `['sh','bash','zsh','pwsh','powershell']` 중 이 PC 에 있는 것. 호출 인자는 sh·bash·zsh 가 `-c <명령>`, pwsh·powershell 이 `-NoProfile -Command <명령>`. 환경변수 `DFLOW_REQUIRE_SHELLS`(쉼표 목록)에 적힌 셸이 없으면 건너뛰지 않고 실패한다(Task 9 의 러너가 쓴다).

- [ ] **Step 2: 실패 확인** — `npx vitest run tests/domain/pairing-command.test.ts` → `PAIR_SCRIPT` 없음으로 FAIL.

- [ ] **Step 3: `PAIR_SCRIPT` 와 `pairingCommand` 를 구현한다.** 스크립트(CommonJS, 작은따옴표만):

```js
const a=process.argv.slice(1),p=require('path'),fs=require('fs'),f=p.join(require('os').homedir(),'.dflow','agent.mjs');fetch(a[0]+'/api/kit/agent.mjs',{redirect:'error'}).then(r=>r.ok?r.text():Promise.reject(Error('HTTP '+r.status))).then(s=>{fs.mkdirSync(p.dirname(f),{recursive:true});fs.writeFileSync(f,s);process.exit(require('child_process').spawnSync(process.execPath,[f,...a],{stdio:'inherit'}).status??1)}).catch(e=>{console.error(e.message);process.exit(1)})
```

형식 검증 정규식(지금의 origin·project·nonce)은 그대로 둔다.

- [ ] **Step 4: 통과 확인** — `npx vitest run tests/domain/pairing-command.test.ts tests/skills/agent-launcher.test.ts` → PASS(이 Mac 에서는 sh·bash·zsh).

- [ ] **Step 5: 커밋** — `git add src/lib/domain/agentConnect.ts tests/domain/pairing-command.test.ts` · 메시지: "연결 명령을 Node 한 줄로 바꾼다 — bash 문법이라 PowerShell 과 Windows 의 Codex 에서 돌지 않았다"

---

### Task 2: 실행기 플랫폼 층 (셸·OS·브라우저)

**Files:**
- Modify: `kit/agent.mjs` (`has`·`run`·`diagnose`·`register`·`main` 의 플랫폼 분기)
- Test: `tests/skills/agent-platform.test.ts` (새 파일)

**Interfaces:**
- Produces (모두 `kit/agent.mjs` 의 named export, 순수 함수):
  - `osName(platform: string, kernelRelease: string, env: Record<string,string|undefined>): 'macos'|'windows'|'wsl'|'linux'`
  - `findShell(platform: string, probe: { shOnPath: boolean, gitExecPath: string|null, exists: (path: string) => boolean }): { sh: string, prepend: string[] } | null`
  - `browserArgv(platform: string, link: string, hasWslview: boolean): string[]`
- 모듈 내부: `shell()`(처음 한 번 `findShell` 을 실제 값으로 불러 기억, 없으면 `stop('Git for Windows 를 설치하세요. …')`), `sh(script: string, args: string[], options)`(찾은 셸로 실행, `prepend` 를 `path.delimiter` 로 PATH 앞에 더함). Task 3·4 가 `sh`·`has` 를 쓴다.
- 환경변수 `DFLOW_NO_BROWSER=1` 이면 브라우저를 열지 않고 주소만 출력한다. `main` 이 `DFLOW_*` 를 지우기 **전에** 읽는다(Task 9 가 쓴다).

- [ ] **Step 1: 실패하는 테스트를 쓴다**

```ts
it('OS 판정', () => {
  expect(osName('win32', '10.0.26100', {})).toBe('windows')
  expect(osName('darwin', '24.0.0', {})).toBe('macos')
  expect(osName('linux', '5.15.0-microsoft-standard-WSL2', {})).toBe('wsl')
  expect(osName('linux', '6.8.0', { WSL_DISTRO_NAME: 'Ubuntu' })).toBe('wsl')
  expect(osName('linux', '6.8.0', {})).toBe('linux')
})
it('Windows 밖에서는 PATH 의 sh 를 쓴다', () => {
  expect(findShell('darwin', { shOnPath: true, gitExecPath: null, exists: () => false })).toEqual({ sh: 'sh', prepend: [] })
})
it('Windows — PATH 에 sh 가 있으면 그것을 쓰고, 없으면 Git 루트를 찾아 올라간다', () => {
  const tree = new Set(['C:\\Program Files\\Git\\usr\\bin\\sh.exe'])
  const probe = { shOnPath: false, gitExecPath: 'C:/Program Files/Git/mingw64/libexec/git-core', exists: (p: string) => tree.has(p) }
  expect(findShell('win32', probe)).toEqual({ sh: 'C:\\Program Files\\Git\\usr\\bin\\sh.exe', prepend: ['C:\\Program Files\\Git\\usr\\bin'] })
  expect(findShell('win32', { ...probe, shOnPath: true })).toEqual({ sh: 'sh', prepend: [] })
})
it('Windows — ARM64·scoop 처럼 깊이가 다른 배치도 찾는다', () => {
  // gitExecPath 'C:/Users/홍 길동/scoop/apps/git/current/clangarm64/libexec/git-core' → …\current\usr\bin\sh.exe
})
it('Windows — Git 이 없거나 sh.exe 를 못 찾으면 null', () => {
  expect(findShell('win32', { shOnPath: false, gitExecPath: null, exists: () => false })).toBeNull()
  expect(findShell('win32', { shOnPath: false, gitExecPath: 'D:/x/libexec/git-core', exists: () => false })).toBeNull()
})
it('브라우저 명령은 주소를 셸 해석 없이 인자 하나로 넘긴다', () => {
  const link = 'https://example.org/p/x/agents#dflow-pair=a.b.c'
  expect(browserArgv('darwin', link, false)).toEqual(['open', link])
  expect(browserArgv('win32', link, false)).toEqual(['rundll32', 'url.dll,FileProtocolHandler', link])
  expect(browserArgv('linux', link, true)).toEqual(['wslview', link])
  expect(browserArgv('linux', link, false)).toEqual(['xdg-open', link])
})
```

- [ ] **Step 2: 실패 확인** — `npx vitest run tests/skills/agent-platform.test.ts` → export 없음으로 FAIL.

- [ ] **Step 3: 구현한다.**
  - `findShell`: `win32` 가 아니면 `{sh:'sh',prepend:[]}`. `win32` 에서 `shOnPath` 면 같은 값. 아니면 `gitExecPath` 에서 부모로 최대 5단계 올라가며 `<dir>\usr\bin\sh.exe` 가 처음 있는 곳을 고른다(`path.win32` 로 정규화). 없으면 `null`.
  - `main` 의 `process.platform === 'win32'` 차단을 지운다. 오류 문구는 `'Node.js 20 이상을 사용하세요.'`.
  - `has(cmd)`·`connect.sh` 실행·`dflow.sh` 실행·`claude`/`codex` 실행을 모두 `sh()` 경유로 바꾼다. 도구 실행은 `sh -c 'exec "$@"' sh <인자…>` 꼴(Windows 의 `.cmd`·`.exe`·sh 래퍼를 셸이 해석한다).
  - `diagnose` 의 OS 는 `osName(process.platform, release(), process.env)`.
  - `register` 의 브라우저 열기는 `browserArgv` + `DFLOW_NO_BROWSER`. 여는 데 실패해도 계속한다(지금과 같다).
  - 머리 주석을 `Node.js 20+, macOS/Linux/WSL/Windows(Git for Windows).` 로.

- [ ] **Step 4: 통과 확인** — `npx vitest run tests/skills/agent-platform.test.ts tests/skills/agent-launcher.test.ts tests/agent/pc-lab.test.ts` → PASS. `npm run test:pcs -- 2,1` → 통과(기존 가상 PC 가 깨지지 않았다).

- [ ] **Step 5: 커밋** — `git add kit/agent.mjs tests/skills/agent-platform.test.ts` · "실행기가 Windows 에서 Git for Windows 의 셸을 찾아 돈다 — WSL 을 강제해 Windows 개발자가 연결할 수 없었다"

---

### Task 3: 이미 연결된 저장소 재실행 · `dflow` 통과 명령 · 끝 요약

**Files:**
- Modify: `kit/agent.mjs` (`main`), `.claude/skills/dflow-work/SKILL.md`(호출 규약 한 줄), `kit/README.md`(통과 명령 한 줄)
- Test: `tests/skills/agent-main.test.ts` (새 파일 — 임시 HOME·임시 git 저장소·가짜 `dflow.sh`·`globalThis.fetch` 대체. `scripts/pc-worker.mjs` 의 방식을 따른다)

**Interfaces:**
- Consumes: Task 2 의 `sh()`.
- Produces:
  - `node ~/.dflow/agent.mjs dflow <인자…>` — 저장소 최상위로 옮긴 뒤 `sh .claude/skills/dflow-work/scripts/dflow.sh <인자…>` 를 인자 배열로 실행하고 종료 코드를 그대로 돌려준다. 터미널(TTY)이 아니어도 된다. 킷이 없으면 `stop('먼저 웹의 내 PC 연결에서 실행 명령을 복사하세요.')`.
  - `--guided` 로 연결이 끝나면 실행기가 `dflow.sh list --scope assigned` 를 직접 돌려 내 작업을 출력한다(Task 4·8 이 여기에 기댄다).
  - `--guided` 인데 `.env` 에 이미 같은 서버·프로젝트의 연결이 있으면: 키를 만들지 않고 `diagnose` + 내 작업 출력 후 **종료 0**. 다른 서버·프로젝트의 연결이면 지금처럼 멈춘다(`'기존 연결이 있어 변경하지 않았습니다. …'`).

- [ ] **Step 1: 실패하는 테스트를 쓴다**

```ts
it('dflow 통과 — 인자를 그대로 넘기고 종료 코드를 돌려준다', async () => {
  // 가짜 dflow.sh: printf '%s\n' "$@" > args.txt; exit 7
  await main(['dflow', 'list', '--scope', 'a b', "it's"])
  expect(readFileSync('args.txt', 'utf8').split('\n').slice(0, 4)).toEqual(['list', '--scope', 'a b', "it's"])
  expect(process.exitCode).toBe(7)
})
it('dflow 통과 — 하위 폴더에서 불러도 저장소 최상위의 킷을 쓴다', …)
it('dflow 통과 — 킷이 없으면 연결부터 하라고 말한다', async () => {
  await expect(main(['dflow', 'list'])).rejects.toThrow('내 PC 연결')
})
it('guided 재실행 — 같은 프로젝트면 .env 를 건드리지 않고 점검만 한다', async () => {
  // .env 에 origin·project·키 1개. fetch 는 /diagnostics 만 허용(다른 주소면 throw).
  const before = readFileSync('.env', 'utf8')
  await main([origin, project, nonce, '--guided'])
  expect(readFileSync('.env', 'utf8')).toBe(before)
  expect(packets).toHaveLength(1)                 // 점검 1회
  expect(process.exitCode ?? 0).toBe(0)
})
it('guided 재실행 — 다른 프로젝트의 연결이면 멈춘다', async () => {
  await expect(main([origin, otherProject, nonce, '--guided'])).rejects.toThrow('기존 연결')
})
```

- [ ] **Step 2: 실패 확인** — `npx vitest run tests/skills/agent-main.test.ts` → FAIL.
- [ ] **Step 3: 구현한다.** `dflow` 분기는 `--diagnose` 분기 옆, TTY 검사 앞에 둔다. `.env` 의 기존 연결 판정은 `localKey` 로 읽은 `origin`·`project` 를 인자와 비교한다(키가 여러 개라 `localKey` 가 던지면 지금의 "기존 연결" 문구로 멈춘다).
- [ ] **Step 4: 문서 한 줄씩.** `dflow-work/SKILL.md` 의 호출 규약 문단에: "`sh` 가 없는 셸(Windows PowerShell 등)에서는 `node "$HOME/.dflow/agent.mjs" dflow <인자>` 로 같은 명령을 부른다." 실행기 메뉴 4번(Codex 지시문)에도 같은 뜻의 영어 한 문장을 더한다.
- [ ] **Step 5: 통과 확인** — `npx vitest run tests/skills` → PASS(스킬 문서를 고정하는 기존 테스트 포함). `sh scripts/kit-build.sh` 가 금지 경로 검사를 통과한다.
- [ ] **Step 6: 커밋** — `git add kit/agent.mjs kit/README.md .claude/skills/dflow-work/SKILL.md tests/skills/agent-main.test.ts` · "sh 가 없는 셸에서도 dflow.sh 를 부를 수 있게 하고, 같은 요청을 다시 붙여 넣으면 점검만 한다"

---

### Task 4: jq 가 없는 PC

**Files:**
- Modify: `kit/agent.mjs`
- Test: `tests/skills/agent-jq.test.ts` (새 파일)

**Interfaces:**
- Consumes: Task 2 `has`·`sh`, Task 3 의 끝 요약.
- Produces: `export async function ensureJq(deps: { platform: string, guided: boolean, has: (cmd: string) => boolean, exec: (argv: string[]) => number, ask: (q: string) => Promise<string>, env: Record<string,string|undefined>, exists: (p: string) => boolean, log: (line: string) => void }): Promise<{ installed: boolean, dir: string | null }>`
  - jq 가 있으면 `{ installed: false, dir: null }`.
  - `win32`: `winget install --id jqlang.jq -e --accept-source-agreements --accept-package-agreements --disable-interactivity`. 설치 뒤 `<LOCALAPPDATA>\Microsoft\WinGet\Links\jq.exe` 가 있으면 그 폴더를 `dir` 로 돌려준다.
  - `darwin`: `brew` 가 있으면 `brew install jq`, `dir` 은 `null`(brew 의 bin 은 이미 PATH 에 있다 — 설치 뒤 `has('jq')` 를 다시 확인).
  - `main` 은 도구 검사 자리에서 `ensureJq` 를 부르고, `dir` 이 있으면 자식 프로세스 PATH 에 더한다. `installed && platform === 'win32'` 이면 끝 요약 뒤에 `'jq 를 설치했습니다. 이 IDE 를 한 번 다시 열면 이후 명령에서 쓸 수 있습니다.'` 를 출력한다.

- [ ] **Step 1: 실패하는 테스트를 쓴다** — 가짜 `deps` 로:

```ts
it('jq 가 있으면 아무것도 하지 않는다', …)                    // exec 호출 0회
it('Windows · guided — 묻지 않고 알린 뒤 winget 으로 설치하고 Links 폴더를 돌려준다', async () => {
  // exec 인자 == ['winget','install','--id','jqlang.jq','-e','--accept-source-agreements','--accept-package-agreements','--disable-interactivity']
  // 결과 == { installed: true, dir: 'C:\\Users\\홍 길동\\AppData\\Local\\Microsoft\\WinGet\\Links' }, ask 호출 0회, log 에 'jq' 와 'winget'
})
it('Windows · 직접 실행 — y 가 아니면 설치하지 않고 멈춘다', …)   // rejects.toThrow('jq')
it('macOS — brew 가 있으면 brew install jq', …)
it('설치 수단이 없으면 OS 별 방법을 안내하고 멈춘다', async () => {
  // win32 · has('winget') false → 메시지에 'winget install jqlang.jq' 와 'IDE 를 다시 열고 요청을 새로 복사'
  // darwin · has('brew') false → 'brew install jq' / linux → 'sudo apt install jq'
})
it('winget 이 실패(종료 코드 ≠ 0)하면 멈춘다', …)
it('설치는 끝났는데 jq.exe 위치를 못 찾으면 멈춘다 — 반쪽 연결로 넘어가지 않는다', …)   // 'IDE 를 다시 열고'
```

- [ ] **Step 2: 실패 확인** — `npx vitest run tests/skills/agent-jq.test.ts` → FAIL.
- [ ] **Step 3: 구현한다.** `main` 의 기존 `missing` 검사에서 jq 를 빼고 `ensureJq` 로 옮긴다(`git`·`curl`·`tar` 가 없으면 지금처럼 멈춘다).
- [ ] **Step 4: 통과 확인** — `npx vitest run tests/skills/agent-jq.test.ts tests/skills/agent-main.test.ts tests/agent/pc-lab.test.ts` → PASS.
- [ ] **Step 5: 커밋** — `git add kit/agent.mjs tests/skills/agent-jq.test.ts` · "jq 가 없으면 실행기가 winget·brew 로 설치하고 그 실행 안에서 연결을 끝낸다 — 새 터미널을 열어야 보이는 PATH 때문에 처음부터 다시 해야 했다"

---

### Task 5: 실행기 경유일 때 `unset DFLOW_TOKEN` 안내를 내지 않는다

**Files:**
- Modify: `kit/connect.sh:605-614,630` 부근(`C_UNSET_NOTE` 를 쓰는 곳 전부), `kit/agent.mjs`(`register` 의 자식 env)
- Test: `tests/skills/dflow-connect.test.ts`(641행 `UNSET` 묶음 옆에 추가)

**Interfaces:**
- Produces: 환경변수 `DFLOW_TOKEN_EPHEMERAL=1` — `DFLOW_TOKEN` 과 함께 오면 `connect.sh` 가 "이 터미널에서 unset DFLOW_TOKEN …" 안내를 어디에도 내지 않는다. 실행기가 `connect.sh` 를 부를 때 이 값을 넣는다.

- [ ] **Step 1: 실패하는 테스트**

```ts
it('실행기가 넘긴 키(DFLOW_TOKEN_EPHEMERAL=1)면 unset 안내를 내지 않는다 — 사용자 터미널에는 그 변수가 없다', () => {
  const r = run({ env: { DFLOW_TOKEN_EPHEMERAL: '1' } })
  expect(r.status, r.stderr).toBe(0)
  expect(r.stdout + r.stderr).not.toContain('unset DFLOW_TOKEN')
})
it('점검이 실패해도 마찬가지다', …)   // FAKE_CODE 401 등 기존 doctor 실패 픽스처 + EPHEMERAL
```

- [ ] **Step 2: 실패 확인** → 지금은 안내가 나와 FAIL.
- [ ] **Step 3: 구현.** `C_TOKEN_FROM_ENV` 를 세우는 곳에서 `DFLOW_TOKEN_EPHEMERAL` 이 `1` 이면 안내 플래그만 끈다(키를 env 에서 받는 동작 자체는 그대로). `doctor` 서브셸의 `unset` 목록에 `DFLOW_TOKEN_EPHEMERAL` 을 더한다.
- [ ] **Step 4: 통과 확인** — `npx vitest run tests/skills/dflow-connect.test.ts tests/skills/shell-syntax.test.ts` → 기존 51건 포함 PASS.
- [ ] **Step 5: 커밋** — `git add kit/connect.sh kit/agent.mjs tests/skills/dflow-connect.test.ts`

---

### Task 6: 서버가 OS `windows` 를 받는다 (코드)

**Files:**
- Modify: `src/lib/domain/agentPc.ts:6-24`, `src/components/agent-hub/AgentTestCenter.tsx:97`, `src/lib/agent/externalApi.ts:89`, `.claude/skills/dflow-work/references/api-contract.md`(1·3·5·9·124·127행 부근), `tests/agent/me-route.test.ts:76`
- Test: `tests/agent/diagnostics.test.ts`, `tests/domain/agent-pc-os.test.ts` (새 파일)

**Interfaces:**
- Produces: `export const PC_OS = ['macos', 'windows', 'wsl', 'linux'] as const` · `PcReport['os']` 는 그 합집합 · `export function pcOsLabel(os: PcReport['os']): string` → `'macOS' | 'Windows' | 'Windows (WSL)' | 'Linux'` · `AGENT_CONTRACT_VERSION = '2.7'`.

- [ ] **Step 1: 실패하는 테스트**

```ts
it.each([['macos','macOS'],['windows','Windows'],['wsl','Windows (WSL)'],['linux','Linux']])('%s → %s', (os, label) =>
  expect(pcOsLabel(os as never)).toBe(label))
it('windows 를 받고, 목록 밖 값은 거부한다', () => {
  expect(isPcReport({ ...valid, os: 'windows' })).toBe(true)
  for (const os of ['win32', 'Windows', '', null]) expect(isPcReport({ ...valid, os })).toBe(false)
})
```

`tests/agent/diagnostics.test.ts` 에 `os: 'windows'` 본문이 200 으로 저장되는 경우를 더하고, `me-route.test.ts` 의 기대값을 `'2.7'` 로.

- [ ] **Step 2: 실패 확인** → FAIL.
- [ ] **Step 3: 구현.** `AgentTestCenter` 는 `pcOsLabel(pc.os)` 를 쓴다. `api-contract.md` 는 제목·`contract_version`·현재 값 표기를 2.7 로 바꾸고 "v2.7 변경점: PC 점검의 `os` 에 `windows`(Windows 에 직접 설치) 추가. 2.6 클라이언트는 그대로 동작한다." 를 더한다.
- [ ] **Step 4: 통과 확인** — `npx vitest run tests/agent tests/domain tests/skills` · `npm run typecheck` → 통과.
- [ ] **Step 5: 커밋** — 코드·문서만(마이그레이션 없음).

---

### Task 7: 마이그레이션 0069 (별도 커밋)

**Files:**
- Create: `supabase/migrations/0069_agent_pc_windows.sql`, `supabase/rollbacks/0069_agent_pc_windows_rollback.sql`
- Test: `tests/rls/pc-workflow.test.ts`(경우 추가)

**Interfaces:**
- Produces: `agent_pc_checks.os` 가 `('macos','wsl','linux','windows')` 를 받는다. 제약 이름은 `agent_pc_checks_os_check`(0068 의 인라인 check 가 만든 이름 — 적용 전에 `pg_constraint` 로 확인한다).

- [ ] **Step 1: 실패하는 테스트** — `tests/rls/pc-workflow.test.ts` 에(파일을 접미 `_agent_pc_windows.sql` 로 찾는 리포 규칙을 따른다):

```ts
it('PC 점검 OS — windows 는 받고 목록 밖 값은 23514 로 거부한다', async () => {
  // service_role 로 os='windows' insert 성공, os='dos' → code 23514
})
```

- [ ] **Step 2: 전용 스택을 띄워 실패 확인** — 「진행 상황 · 인계」의 전용 스택 절차(포트 +1000) → `RLS_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55322/postgres npx vitest run -c vitest.config.rls.ts tests/rls/pc-workflow.test.ts` → `windows` 가 23514 로 FAIL.
- [ ] **Step 3: 마이그레이션과 롤백을 쓴다.**
  - 정방향: `alter table public.agent_pc_checks drop constraint agent_pc_checks_os_check, add constraint agent_pc_checks_os_check check (os in ('macos','wsl','linux','windows'));`
  - 롤백: `delete from public.agent_pc_checks where os = 'windows';` 뒤 제약을 0068 의 값으로 되돌린다. 머리 주석에 "점검 행은 PC 가 다시 보내면 생기는 자료라 지운다"를 적는다.
- [ ] **Step 4: 리허설** — 전용 스택을 내리고 새 파일을 포함해 다시 띄운다(0000→0069 전체 적용) → `npm run test:rls` 전체 PASS → 트랜잭션 안에서 롤백 → 재적용. `npx vitest run tests/invariants/migration-files.test.ts` PASS.
- [ ] **Step 5: 커밋(마이그레이션·롤백·RLS 테스트만)** — 본문에 리허설 방법과 결과를 적고, 트레일러 `Staging-verified: local isolated stack <일시> — 0000→0069 전체 적용 + test:rls <건수>건 통과(개발 DB 의 db reset 은 아님)`.

---

### Task 8: 화면을 한 길로, ZIP 삭제, 문구

**Files:**
- Modify: `src/components/agent-hub/PcLauncher.tsx:1-96`, `src/lib/i18n/dict/agentsUi.ts`(아래 키), `src/content/manual/11-agents.md`(96·105·188·190행 부근), `kit/README.md`(12·128·159행 부근)
- Delete: `src/lib/domain/pcInstaller.ts`, `tests/skills/pc-installer.test.ts`
- Test: `tests/ui/pc-launcher.test.tsx` (새 파일 — `tests/ui/header-chrome-breadcrumb.test.tsx` 의 jsdom 하네스, 실제 `LocaleProvider`)

**Interfaces:**
- Consumes: Task 1 `pairingCommand`.
- Produces: `PcLauncher` 의 DOM 순서 — 제목 → 기본 버튼(요청 복사) → 안내 두 줄 → 개인정보 한 줄 → `<details>` 둘(터미널 직접 실행 / 이미 연결한 PC 점검). 내려받기 버튼 없음.

문구(사전 값 — 이 문장 그대로):

| 키 | 값 |
|---|---|
| `agentStart.setupPrompt` | `이 저장소를 D'Flow에 연결해 줘. 먼저 이 Git 저장소의 위치와 아래 명령의 서버 주소를 나에게 알려 줘. 저장소에 .dflow/project.json이 있으면 그 안의 setup 명령을 보여 주고 내 동의를 받은 뒤 실행해. 그다음 아래 명령을 그대로 실행하고 끝날 때까지 기다려. jq가 없으면 실행기가 Windows에서는 winget, macOS에서는 brew로 설치한다. 실행기가 출력한 확인 번호를 나에게 보여 줘. 브라우저가 열리지 않으면 실행기가 출력한 연결 주소를 보여 줘. 이미 연결된 저장소면 실행기가 점검만 한다. 다른 연결을 덮어쓰지 마. 키와 .env 내용은 출력하지 마. 끝나면 실행기가 출력한 결과와 내 작업 목록을 그대로 전해 줘. 작업을 시작하거나 병합하지 마.` |
| `agentStart.require` | `Node.js 20 이상, Git, Claude Code 또는 Codex가 필요합니다. Windows(Git for Windows)는 확인 중입니다.` |
| `agentStart.launch` | `개발 폴더의 터미널에 아래 명령을 붙여 넣으세요. macOS·Linux 터미널과 Windows PowerShell·Git Bash에서 같은 명령을 씁니다. 10분 안에 같은 브라우저에서 연결을 허용하세요.` |
| `agentStart.check` (새 키) | `이미 연결한 PC 점검하기` |
| `agentHub.connect.windows` | `Windows 는 Git Bash 에서 실행합니다(확인 중).` |
| 삭제 | `pcLab.download` · `pcLab.installHelp` · `pcLab.failed` |

- [ ] **Step 1: 실패하는 테스트** — `tests/ui/pc-launcher.test.tsx`

```tsx
it('한 길 — 요청 복사 버튼이 첫 버튼이고 내려받기는 없다', async () => {
  // render <LocaleProvider><PcLauncher projectId={P} /></LocaleProvider>
  expect(document.querySelector('button')?.textContent).toContain('AI에게 보낼 설정 요청 복사')
  expect(document.body.textContent).not.toMatch(/\.zip|WSL|D'Flow\.command/)
  expect(document.querySelectorAll('details')).toHaveLength(2)
  expect(document.body.textContent).not.toMatch(/\b(pcLab|agentStart|agentHub)\.[a-zA-Z.]+/)   // 풀리지 않은 키 없음
})
it('복사되는 요청은 요청문 + 명령 + --guided 다', async () => {
  // navigator.clipboard.writeText 대체 → 값이 t(setupPrompt) + '\n' + pairingCommand(origin, P, nonce) + ' --guided'
})
it('직접 실행 명령은 Node 한 줄이고 "새 명령 만들기"가 일회용 값을 바꾼다', …)
```

- [ ] **Step 2: 실패 확인** — `npx vitest run tests/ui/pc-launcher.test.tsx` → FAIL(내려받기 버튼·WSL 문구).
- [ ] **Step 3: 구현.** `PcLauncher` 에서 `download`·`downloading`·`failed`·`installerArchive` 를 지우고 두 번째 `<details>` 에 점검 명령 복사를 넣는다. 사전·`pcInstaller.ts`·그 테스트를 지운다. `jszip` 은 `package.json` 에 남긴다(다른 기능이 쓴다).
- [ ] **Step 4: 문서.** 매뉴얼 11장과 `kit/README.md` 에서 ZIP 절차와 "WSL 에서 실행" 요구를 지우고, Windows 는 "Git for Windows 가 설치된 PC 에서 확인 중"으로 적는다. `npm run manual:build` 로 생성물을 다시 만든다.
- [ ] **Step 5: 통과 확인** — `npx vitest run tests/ui tests/i18n tests/skills tests/gates` · `npm run lint` · `npm run typecheck` → 통과. `git grep -n "pcInstaller\|installerArchive\|pcLab.download" -- src tests scripts` → 결과 없음.
- [ ] **Step 6: 커밋.**

---

### Task 9: 전 과정 검증 스크립트와 러너 워크플로

**Files:**
- Create: `scripts/connect-e2e.mjs`, `.github/workflows/pc-connect.yml`
- Delete: `.github/workflows/pc-installers.yml`
- Modify: `package.json`(scripts 에 `"test:connect": "node scripts/connect-e2e.mjs"`)

**Interfaces:**
- Consumes: Task 1~5 전부, `scripts/kit-pack.mjs`(킷 묶음).
- Produces: `npm run test:connect -- --shell <sh|bash|zsh|pwsh|powershell> [--no-jq]` — 통과하면 종료 0 과 `CONNECT_E2E_OK <os> <shell>` 한 줄.

- [ ] **Step 1: `scripts/connect-e2e.mjs` 를 쓴다.** 하는 일(순서대로, 하나라도 어긋나면 그 단계 이름을 찍고 종료 1):
  1. `scripts/kit-pack.mjs` 로 임시 폴더에 킷 묶음을 만든다.
  2. `127.0.0.1` 임의 포트에 가짜 서버: `/api/kit/agent.mjs`·`/api/kit/connect.sh`·`/api/kit/dflow-kit.tgz`(묶음 그대로), `POST /api/kit/pairing` → `{approved:true}`, `GET /api/v1/agent/me`(Bearer 키의 접두사를 `token_prefix` 로, `contract_version: '2.7'`, 프로젝트 1개), `POST /api/v1/agent/diagnostics`(본문 기록), 작업 목록(ready 1건 — 경로·모양은 `api-contract.md`).
  3. 공백·한글이 든 임시 홈과 임시 git 저장소(`core.autocrlf` 는 OS 기본값 그대로)를 만든다.
  4. `--shell` 의 셸로 `pairingCommand(...) + ' --guided'` 를 실행한다(`DFLOW_NO_BROWSER=1`, HOME·USERPROFILE = 임시 홈). `--no-jq` 면 PATH 에서 `jq`/`jq.exe` 가 든 폴더를 뺀다.
  5. 확인: 종료 0 · `.env` 에 서버·프로젝트·키 · `.claude/skills/dflow-work/scripts/dflow.sh` 존재 · 점검 본문의 `os` 가 이 OS 의 값(`windows`/`macos`/`linux`)이고 `checks.jq === true` · 출력에 키 원문과 `unset DFLOW_TOKEN` 이 없음 · 출력에 내 작업 1건.
  6. **Review Focus 4**: 같은 명령을 한 번 더 → 종료 0, `.env` 바이트 동일, 점검 기록 2건.
  7. **Review Focus 5**: `.env` 를 CRLF 로 다시 쓰고 `node <홈>/.dflow/agent.mjs dflow list --scope assigned` → 종료 0, 작업 1건.
  8. `poll.sh --interval 1 --until none` 을 찾은 셸로 실행 → ready 1건을 출력하고 종료 0.
  9. `--no-jq` 이고 Windows 면: 출력에 "IDE 를 한 번 다시 열면" 문장이 있다.
- [ ] **Step 2: 이 Mac 에서 통과 확인** — `npm run test:connect -- --shell zsh` · `-- --shell bash` → `CONNECT_E2E_OK macos …`.
- [ ] **Step 3: 워크플로를 쓴다** — `.github/workflows/pc-connect.yml`
  - 트리거: `workflow_dispatch`, 그리고 `push`·`pull_request` 의 paths `kit/**` · `.claude/skills/dflow-work/**` · `.claude/skills/dflow-poll/**` · `.claude/skills/dflow-dev/**` · `scripts/connect-e2e.mjs` · `scripts/kit-pack.mjs` · `src/lib/domain/agentConnect.ts` · `tests/skills/**` · 이 파일.
  - 잡 `connect`(matrix, `fail-fast: false`, `timeout-minutes: 15`): `ubuntu-latest`×`bash` · `macos-latest`×`zsh`,`bash` · `windows-latest`×`bash`,`pwsh`,`powershell`. 단계: checkout → setup-node 22 → `npm ci` → `npm run test:connect -- --shell <셸>` → `npx vitest run tests/domain/pairing-command.test.ts`(env `DFLOW_REQUIRE_SHELLS` 에 그 OS 의 셸 목록).
  - 잡 `connect-no-jq`: `windows-latest`×`pwsh` 와 `macos-latest`×`zsh` 에서 `-- --shell <셸> --no-jq`(실제 winget·brew 설치가 돈다).
  - 잡 `lab`(ubuntu): 지금 워크플로의 `npm run test:pcs -- --docker 2,1,4` 를 그대로 옮긴다.
  - `permissions: contents: read`.
- [ ] **Step 4: 커밋** — `git add scripts/connect-e2e.mjs package.json .github/workflows/pc-connect.yml` + `git rm .github/workflows/pc-installers.yml`.
- [ ] **Step 5: 브랜치 push(사람 확인 후)** — `git push -u origin kit/windows-connect` → `gh run watch` 로 `pc-connect` 결과를 본다. Windows 잡의 실패는 Task 10 의 분류 규칙으로 처리한다(여기서 실패가 나오는 것이 정상이다 — 이 러너가 첫 Windows 실행이다).

---

### Task 10: Git Bash 기준선

**Files:**
- Modify: `tests/skills/*.test.ts` 의 PATH 조립(하네스), `.github/workflows/pc-connect.yml`(잡 추가), 필요하면 `kit/*.sh`·`.claude/skills/dflow-*/scripts/*.sh`
- Create: `tests/skills/_platform.ts`

**Interfaces:**
- Produces: `tests/skills/_platform.ts` — `export const withPath = (dir: string, rest = process.env.PATH ?? '') => [dir, rest].join(path.delimiter)` · `export const onWindows = process.platform === 'win32'`. 러너 잡 `skills-windows`.

- [ ] **Step 1: 하네스의 PATH 조립을 고친다.** `tests/skills` 에서 `` `${bin}:${process.env.PATH ?? ''}` `` 꼴을 모두 `withPath(bin)` 로 바꾼다(`git grep -n '}:\${process.env.PATH' -- tests/skills` 로 찾는다). 동작 변화 없음 — `npx vitest run tests/skills` 가 이 Mac 에서 그대로 PASS.
- [ ] **Step 2: 잡을 더한다.** `skills-windows`(`windows-latest`, `shell: bash`): `npx vitest run` 대상은 `tests/skills` 중 `dflow-team-*`·`dflow-lead-worktree`·`kit-pack` 을 뺀 전부(= `agent-*`·`dflow-claim-identity`·`dflow-connect`·`dflow-doctor`·`dflow-env-*`·`dflow-errors`·`dflow-exit-cancelled`·`dflow-handoff-spec`·`dflow-key-select`·`heartbeat-hook`·`shell-syntax`). 커밋하고 push(사람 확인 후).
- [ ] **Step 3: 실패를 분류해 고친다.** 실패한 테스트마다 아래 중 하나로 정하고, 정한 이유를 그 자리에 주석으로 남긴다.
  1. **하네스가 POSIX 를 가정**(경로 구분자, `chmod` 로 권한을 검사, `symlinkSync`, `/dev/…` 경로) → 하네스를 고친다. 권한 비트·심볼릭 링크처럼 Windows 에 없는 것을 검사하는 경우만 `it.skipIf(onWindows)` 로 건너뛰고 "Windows 에는 없는 성질"이라고 적는다.
  2. **스크립트가 Git Bash 에서 실제로 틀리게 동작** → 스크립트를 고친다. 고친 스크립트는 macOS·Linux 에서 같은 테스트가 계속 PASS 여야 한다.
  3. **고칠 수 없거나 이번 범위를 넘는다** → 건너뛰지 말고 목록에 올린다(Step 4).
  push → 결과 확인 → 다시. `connect`·`connect-no-jq`·`skills-windows` 가 모두 초록이 될 때까지 되풀이한다.
- [ ] **Step 4: 남은 것을 적는다.** 3번으로 분류한 것이 하나라도 있으면: 실행기 메뉴의 해당 항목 옆에 `(Windows 미확인)` 을 붙이고, `kit/README.md` 의 Windows 절에 무엇이 왜 안 되는지 한 줄씩 적는다. 없으면 README 에 "러너에서 확인한 범위"(연결·점검·조회·착수·보고·반납·자동 가져오기 1회)를 적는다.
- [ ] **Step 5: 커밋**(고친 것마다 나눠서 — 하네스 / 스크립트 / 문서).

---

### Task 11: macOS 실기 재확인 · 배포 · Windows 실기 점검표

**Files:**
- Modify: `kit/README.md`(Windows 실기 점검표), `docs/runbook-staging.md:76`(운영 스키마 표기를 0069 까지로)

- [ ] **Step 1: 전체 검사** — `npm run lint` · `npm run typecheck` · `npm run test` · `npm run build` 모두 통과. 전용 스택에서 `npm run test:rls` 통과.
- [ ] **Step 2: 이 Mac 에서 실제 연결** — 전용 스택 + `AGENT_API_ENABLED=true NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:55321 npx next dev -p 3100` 로 서버를 띄우고, 임시 홈·임시 저장소에서 화면이 주는 명령(`pairingCommand` + `--guided`)을 zsh 로 실행 → 승인은 DB 에 키(접두사·해시)를 넣어 대신 → 종료 0, 관리자 PC 점검 행의 `os = 'macos'`, 내 작업 출력. 같은 명령 재실행 → 점검만.
- [ ] **Step 3: Windows 실기 점검표를 `kit/README.md` 에 넣는다**(스펙 §7 의 다섯 항목 그대로: ① 요청 복사→Claude Code 에 붙여 넣기→허용까지 다시 묻는 것 없이 끝나는가 ② 관리자 PC 점검에 Windows 로 보이는가 ③ 내 작업 조회 ④ 도구를 쓴 뒤 훅 오류가 없는가 ⑤ 같은 과정을 Codex 로). 훅이 돌지 않을 때의 처리(스펙 §7: Windows 는 `--no-hooks` 로 닫고 결과에 한 줄)도 적는다. 알려진 한계 한 줄도 넣는다: Windows 에서는 `.env`·식별 파일의 권한(600)이 적용되지 않아 사용자 프로필 폴더의 기본 권한에 기댄다(스펙 §5.2).
- [ ] **Step 4: 커밋.**
- [ ] **Step 5: 배포(각 단계 사람 확인 후)** — ① `PROD_REF=aivjcfoeshnhqdrfteyq npm run db:apply -- supabase/migrations/0069_agent_pc_windows.sql --target prod` ② `supabase_migrations.schema_migrations` 에 `('0069','agent_pc_windows')` ③ 운영에서 제약 정의 확인 ④ `git switch main && git merge --ff-only kit/windows-connect && git push` ⑤ `SMOKE_URL=https://d-flow-eight.vercel.app npm run smoke:prod`, Actions `ci`·`pc-connect` 확인, 운영 `/api/kit/agent.mjs` 가 저장소 파일과 같은 해시인지 확인.
- [ ] **Step 6: 사용자에게 넘긴다** — Windows 담당자 한 명의 점검표 결과를 받으면, 통과 시 "확인 중" 문구 세 곳(`agentStart.require`·`agentHub.connect.windows`·매뉴얼)을 떼는 후속 커밋을 한다. 이 계획은 여기서 끝난다.

---

## 스펙 대비 메모

- 스펙 §6 은 `poll.sh`·`deps.sh` 의 "기존 테스트"를 기준선에 넣었는데, 리포에는 그 둘의 실행 테스트가 없다. 대신 `shell-syntax.test.ts`(문법)와 Task 9 Step 1 의 8번(자동 가져오기 1회)으로 덮는다. `deps.sh` 는 문법 검사만이다 — Task 10 Step 4 의 "확인한 범위"에 그대로 적는다.
- 스펙 §4 의 요청문 목록에 없던 `.dflow/project.json` 의 setup 안내는 지금 동작을 유지하려고 남겼다(Task 8 문구).
- 스펙 §5.3 은 "jq 를 새로 깔았을 때만" 실행기가 내 작업을 출력한다고 했으나, AI 경유(`--guided`)에서는 항상 출력하게 했다(Task 3) — Windows 의 Codex(PowerShell)에서도 같은 결과가 나오게 하려는 것이다.
