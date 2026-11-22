# 本地双击启动入口，由项目根目录的两个 .bat 调用：
#   只开社区.bat -> -Mode community   一键全起.bat -> -Mode all
# 加 -Check 只做环境自检，不真正启动服务。
param(
  [Parameter(Mandatory = $true)][ValidateSet('community', 'all')][string]$Mode,
  [switch]$Check
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $root
$env:PATH = 'C:\Program Files\nodejs;' + $env:PATH
try { $Host.UI.RawUI.WindowTitle = '噜咪营地' } catch {}

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Write-Host '没有找到 Node.js。请先安装 Node.js 22.12 或以上（官网 https://nodejs.org ），或让 AI 助手帮忙。'
  exit 1
}
if (-not (Get-Command corepack -ErrorAction SilentlyContinue)) {
  Write-Host '没有找到 corepack（Node.js 自带命令）。请确认 Node.js 安装完整，或让 AI 助手帮忙。'
  exit 1
}

if ($Mode -eq 'community') {
  try { $Host.UI.RawUI.WindowTitle = '噜咪营地 - 社区客户端' } catch {}
  Write-Host '正在启动社区客户端（开发模式）……'
  Write-Host '启动完成后用浏览器打开  http://127.0.0.1:5173/'
  Write-Host '如果提示端口被占用，说明社区客户端已经在运行，直接打开上面的网址即可。'
  Write-Host '停止方法：在本窗口按 Ctrl+C，或直接关闭本窗口。'
  Write-Host ''
  if ($Check) {
    Write-Host ('自检：corepack pnpm 版本 = ' + (& corepack pnpm --version))
    Write-Host '（自检模式：未真正启动服务）'
    exit 0
  }
  & corepack pnpm dev
  Write-Host ''
  Write-Host '社区客户端已退出。'
  exit $LASTEXITCODE
}

try { $Host.UI.RawUI.WindowTitle = '噜咪营地 - 一键全起' } catch {}
if (-not (Get-Command pwsh -ErrorAction SilentlyContinue)) {
  Write-Host '缺少 PowerShell 7（pwsh），"一键全起"暂时用不了。'
  Write-Host '处理办法任选其一：'
  Write-Host '  1. 让 AI 助手帮你安装 PowerShell 7，装好后我会实测这个文件；'
  Write-Host '  2. 自行执行：winget install -e --id Microsoft.PowerShell'
  Write-Host '安装完成后重新双击"一键全起"即可。'
  exit 1
}
Write-Host '正在一键启动：邮箱API + 社区客户端(5173) + 管理后台(5174)……'
Write-Host '本命令可重复运行，不会关掉已有服务；窗口显示"均已就绪"即可开始验收。'
Write-Host '  社区页面： http://127.0.0.1:5173/'
Write-Host '  管理后台： http://127.0.0.1:5174/'
Write-Host '提示：服务就绪后可以关掉本窗口，服务会继续在后台运行。'
Write-Host ''
if ($Check) {
  Write-Host ('自检：pwsh 版本 = ' + (& pwsh -NoProfile -Command '$PSVersionTable.PSVersion.ToString()'))
  Write-Host '（自检模式：未真正启动服务）'
  exit 0
}
& pwsh -NoProfile -File (Join-Path $root 'scripts\start-local-admin.ps1')
Write-Host ''
exit $LASTEXITCODE
