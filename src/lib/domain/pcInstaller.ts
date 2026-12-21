import { pairingCommand } from './agentConnect'
import { isUuidLike } from './validate'

export type InstallerOS = 'macos' | 'windows'

// cmd는 WSL을 여는 일만 한다. 다운로드 경로와 프로젝트 값이 셸 코드로 해석되지 않게 분리한다.
const windows = [
  '@echo off',
  'setlocal DisableDelayedExpansion',
  'where wsl.exe >nul 2>&1 || goto missing',
  'wsl.exe --status >nul 2>&1 || goto missing',
  'wsl.exe --cd "%~dp0." --exec bash ./D-Flow.sh',
  'if errorlevel 1 goto failed',
  'exit /b 0',
  ':missing',
  'echo Install Ubuntu with wsl --install in an administrator terminal, restart and finish Ubuntu setup.',
  'goto end',
  ':failed',
  'echo Check WSL, extract all files, and run D-Flow.cmd again.',
  ':end',
  'pause',
  'exit /b 1',
  '',
].join('\r\n')

export async function installerArchive(os: InstallerOS, origin: string, project: string, nonce: string, launcher: Uint8Array) {
  if (!isUuidLike(project) || !pairingCommand(origin, project, nonce) || !launcher.length) throw new Error('invalid installer')
  const { default: JSZip } = await import('jszip')
  const zip = new JSZip()
  const choose = os === 'macos'
    ? `repo="$(osascript -e 'POSIX path of (choose folder with prompt "개발할 Git 저장소 폴더를 선택하세요")')" || exit 1`
    : `read -r -p 'Git 저장소 경로를 입력하세요 (Windows 또는 WSL 경로). ' repo
repo="\${repo%\$'\\r'}"
case "$repo" in '"'?*'"'|"'"?*"'") repo="\${repo#?}"; repo="\${repo%?}" ;; esac
repo="$(wslpath -u "$repo" 2>/dev/null || printf '%s' "$repo")"`
  const setup = `#!/bin/bash
set -e
umask 077
base="$(cd "$(dirname "$0")" && pwd -P)"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
if ! command -v node >/dev/null && [ -s "$HOME/.nvm/nvm.sh" ]; then
  . "$HOME/.nvm/nvm.sh"
fi
if ! command -v node >/dev/null; then
  echo 'Node.js 20 이상을 설치한 뒤 다시 실행하세요. Windows는 Ubuntu 안에 설치하세요.'
  exit 1
fi
${choose}
cd -- "$repo" || exit 1
git rev-parse --show-toplevel >/dev/null || { echo 'Git 저장소 폴더를 선택하세요.'; exit 1; }
mkdir -p "$HOME/.dflow"
tmp="$(mktemp "$HOME/.dflow/install.XXXXXX")"
cp "$base/agent.mjs" "$tmp"
mv -f "$tmp" "$HOME/.dflow/agent.mjs"
exec node "$HOME/.dflow/agent.mjs" '${origin}' '${project}' '${nonce}'
`
  zip.file('agent.mjs', launcher, { unixPermissions: 0o100600 })
  zip.file(os === 'macos' ? 'D-Flow.command' : 'D-Flow.sh', setup, { unixPermissions: 0o100755 })
  if (os === 'windows') zip.file('D-Flow.cmd', windows)
  return zip.generateAsync({ type: 'uint8array', platform: 'UNIX' })
}
