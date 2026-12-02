# 噜咪营地 Web 端一键启动脚本（兼容 Windows 自带 PowerShell 5.1，无需 pwsh）
# 启动服务：API (4002 / 4003) + 社区前端 (5173) + 管理后台 (5174)
# 可重复运行，不会关闭已启动的 API 进程以保护本地数据库。
param(
  [switch]$NoBrowser
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$apiDir = Join-Path $root 'apps\api'
$adminDir = Join-Path $root 'apps\admin'
$clientDir = Join-Path $root 'apps\client'
$logDir = Join-Path $apiDir '.local\admin-runtime'

$env:PATH = 'C:\Program Files\nodejs;' + $env:PATH
try { $Host.UI.RawUI.WindowTitle = '噜咪营地 - 一键启动' } catch {}

$nodeCmd = Get-Command node -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $nodeCmd) {
  Write-Host '[错误] 未找到 Node.js，请先安装 Node.js 24 或以上版本。' -ForegroundColor Red
  exit 1
}
$nodePath = $nodeCmd.Source
$nodeMajor = [int]((& $nodePath -p 'process.versions.node').Split('.')[0])
if ($nodeMajor -lt 24) {
  Write-Host "[错误] 当前 Node.js 主版本为 $nodeMajor，需要 Node.js 24 或以上。" -ForegroundColor Red
  exit 1
}

New-Item -ItemType Directory -Path $logDir -Force | Out-Null

function Get-PortListeners([int]$Port) {
  @(Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | Where-Object { $_.LocalPort -eq $Port })
}

function Wait-Health([string]$Url, [string]$Label) {
  for ($i = 0; $i -lt 30; $i++) {
    try {
      $res = Invoke-RestMethod -Uri $Url -TimeoutSec 2
      if ($res.data.status -eq 'ok') { return }
    } catch {}
    Start-Sleep -Milliseconds 500
  }
  throw "服务启动超时：$Label ($Url)。请检查日志目录：$logDir"
}

function Start-BackgroundNode([string]$Arguments, [string]$WorkDir, [string]$LogPrefix) {
  Start-Process -FilePath $nodePath `
    -ArgumentList $Arguments `
    -WorkingDirectory $WorkDir `
    -WindowStyle Hidden `
    -RedirectStandardOutput (Join-Path $logDir "$LogPrefix.log") `
    -RedirectStandardError (Join-Path $logDir "$LogPrefix-error.log") | Out-Null
}

Write-Host '=========================================='
Write-Host '  噜咪营地 Web 端一键启动'
Write-Host '=========================================='

$lock = $null
try {
  $lock = [IO.File]::Open(
    (Join-Path $logDir 'start.lock'),
    [IO.FileMode]::OpenOrCreate,
    [IO.FileAccess]::ReadWrite,
    [IO.FileShare]::None
  )

  # 1. 启动 API (4002 社区 API + 4003 管理 API)
  $l4002 = Get-PortListeners 4002
  $l4003 = Get-PortListeners 4003
  if ($l4002.Count -eq 0 -and $l4003.Count -eq 0) {
    $apiMain = Join-Path $apiDir 'dist\main.js'
    if (-not (Test-Path -LiteralPath $apiMain)) {
      Write-Host '[1/3] 正在构建 API 服务……'
      Push-Location -LiteralPath $root
      try {
        & corepack pnpm --filter '@lumi/api' build
        if ($LASTEXITCODE -ne 0) { throw 'API 构建失败，已中止启动。' }
      } finally {
        Pop-Location
      }
    }
    Write-Host '[1/3] 正在启动 API 服务 (4002 / 4003)……'
    Start-BackgroundNode ('--experimental-transform-types "' + $apiMain + '"') $apiDir 'api'
  } elseif ($l4002.Count -eq 0 -or $l4003.Count -eq 0 -or $l4002[0].OwningProcess -ne $l4003[0].OwningProcess) {
    throw '端口 4002/4003 存在不完整或冲突进程。为保护本地数据库，未自动终止，请先手动排查。'
  } else {
    Write-Host '[1/3] API 服务 (4002 / 4003) 已在运行，直接复用。'
  }

  Wait-Health 'http://127.0.0.1:4002/api/v1/health/live' '社区 API'
  Wait-Health 'http://127.0.0.1:4003/api/admin/v1/health/live' '管理 API'

  # 2. 启动社区前端 (5173)
  if ((Get-PortListeners 5173).Count -eq 0) {
    $clientVite = Join-Path $clientDir 'node_modules\vite\bin\vite.js'
    if (-not (Test-Path -LiteralPath $clientVite)) {
      throw '未找到社区前端依赖，请先在项目根目录运行 corepack pnpm install。'
    }
    Write-Host '[2/3] 正在启动社区前端 (5173)……'
    Start-BackgroundNode ('"' + $clientVite + '" --host 127.0.0.1') $clientDir 'community'
  } else {
    Write-Host '[2/3] 社区前端 (5173) 已在运行，直接复用。'
  }
  Wait-Health 'http://127.0.0.1:5173/api/v1/health/live' '社区前端代理'

  # 3. 启动管理后台 (5174)
  if ((Get-PortListeners 5174).Count -eq 0) {
    $adminVite = Join-Path $adminDir 'node_modules\vite\bin\vite.js'
    if (-not (Test-Path -LiteralPath $adminVite)) {
      throw '未找到管理后台依赖，请先在项目根目录运行 corepack pnpm install。'
    }
    Write-Host '[3/3] 正在启动管理后台 (5174)……'
    Start-BackgroundNode ('"' + $adminVite + '" --host 127.0.0.1') $adminDir 'admin'
  } else {
    Write-Host '[3/3] 管理后台 (5174) 已在运行，直接复用。'
  }
  Wait-Health 'http://127.0.0.1:5174/api/admin/v1/health/live' '管理后台代理'

  Write-Host ''
  Write-Host '全部服务已就绪：' -ForegroundColor Green
  Write-Host '  社区前端： http://127.0.0.1:5173/'
  Write-Host '  管理后台： http://127.0.0.1:5174/'
  Write-Host '  社区 API： http://127.0.0.1:4002/api/v1/health/live'
  Write-Host '  管理 API： http://127.0.0.1:4003/api/admin/v1/health/live'
  Write-Host "  运行日志： $logDir"
  Write-Host '提示：关闭本窗口不会停止已启动的后台服务。'

  if (-not $NoBrowser) {
    Start-Process 'http://127.0.0.1:5173/'
    Start-Process 'http://127.0.0.1:5174/'
  }
} catch {
  Write-Host "[失败] $($_.Exception.Message)" -ForegroundColor Red
  exit 1
} finally {
  if ($lock) { $lock.Dispose() }
}
