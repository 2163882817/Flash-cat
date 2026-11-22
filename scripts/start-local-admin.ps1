# Local Windows launcher. Processes keep running after this command returns.
# Never terminate an existing API: it owns the embedded database.
#Requires -Version 7.0
$ErrorActionPreference='Stop'
$taskRoot=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$taskApi=Join-Path $taskRoot 'apps/api'
$taskAdmin=Join-Path $taskRoot 'apps/admin'
$taskMobile=Join-Path $taskRoot 'apps/mobile'
$taskLogs=Join-Path $taskApi '.local/admin-runtime'
[string]$taskNode=(Get-Command node -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source
if ([int]((& $taskNode -p 'process.versions.node').Split('.')[0]) -lt 24) { throw '需要Node.js 24或以上。' }
New-Item -ItemType Directory -Path $taskLogs -Force | Out-Null
$taskLock=$null
function Get-TaskListener([int]$Port) {
  # A CIM failure must stop startup rather than be mistaken for an unused port.
  @(Get-NetTCPConnection -State Listen -ErrorAction Stop | Where-Object LocalPort -eq $Port)
}
function Wait-TaskEndpoint([string]$Url) {
  for ($taskAttempt=0; $taskAttempt -lt 24; $taskAttempt++) {
    try {
      $taskReply=Invoke-RestMethod -Uri $Url -TimeoutSec 1
      if ($taskReply.data.status -eq 'ok') { return }
    } catch {}
    Start-Sleep -Milliseconds 500
  }
  throw "服务尚未就绪：$Url 。请查看 $taskLogs 下的日志；未强制关闭任何进程。"
}
try {
  $taskLock=[IO.File]::Open((Join-Path $taskLogs 'start.lock'),[IO.FileMode]::OpenOrCreate,[IO.FileAccess]::ReadWrite,[IO.FileShare]::None)
  $taskCommunityListener=Get-TaskListener 4002
  $taskAdminListener=Get-TaskListener 4003
  if ($taskCommunityListener.Count -eq 0 -and $taskAdminListener.Count -eq 0) {
    [string]$taskPnpm=(Get-Command pnpm -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source
    Push-Location -LiteralPath $taskRoot
    try {
      & $taskPnpm --filter '@lumi/api' build
      if ($LASTEXITCODE -ne 0) { throw 'API构建失败，尚未启动服务。' }
    } finally { Pop-Location }
    # Recheck after the build so another terminal cannot silently take the ports.
    if ((Get-TaskListener 4002).Count -or (Get-TaskListener 4003).Count) { throw 'API端口刚被占用，请检查已有服务后重试。' }
    $taskMain=Join-Path $taskApi 'dist/main.js'
    Start-Process -FilePath $taskNode -ArgumentList ('"'+$taskMain+'"') -WorkingDirectory $taskApi -WindowStyle Hidden -RedirectStandardOutput (Join-Path $taskLogs 'api.log') -RedirectStandardError (Join-Path $taskLogs 'api-error.log') | Out-Null
  } elseif ($taskCommunityListener.Count -eq 0 -or $taskAdminListener.Count -eq 0 -or $taskCommunityListener[0].OwningProcess -ne $taskAdminListener[0].OwningProcess) {
    throw '4002/4003已有不完整或不同进程的服务。为保护数据库，未重复启动API，请检查原服务。'
  }
  Wait-TaskEndpoint 'http://127.0.0.1:4002/api/v1/health/live'
  Wait-TaskEndpoint 'http://127.0.0.1:4003/api/admin/v1/health/live'
  $taskConfig=Invoke-RestMethod -Uri 'http://127.0.0.1:4003/api/admin/v1/auth/config' -TimeoutSec 3
  if ($taskConfig.data.enabled -ne $true) { throw '管理端认证未启用，请检查apps/api/.admin.env。' }
  if ((Get-TaskListener 5174).Count -eq 0) {
    $taskVite=Join-Path $taskAdmin 'node_modules/vite/bin/vite.js'
    if (-not (Test-Path -LiteralPath $taskVite)) { throw '未安装管理端依赖，请先运行pnpm install --frozen-lockfile。' }
    Start-Process -FilePath $taskNode -ArgumentList ('"'+$taskVite+'" --host 127.0.0.1') -WorkingDirectory $taskAdmin -WindowStyle Hidden -RedirectStandardOutput (Join-Path $taskLogs 'admin.log') -RedirectStandardError (Join-Path $taskLogs 'admin-error.log') | Out-Null
  }
  # Check the browser's exact proxy path, not just the direct API port.
  Wait-TaskEndpoint 'http://127.0.0.1:5174/api/admin/v1/health/live'
  $taskProxy=Invoke-RestMethod -Uri 'http://127.0.0.1:5174/api/admin/v1/auth/config' -TimeoutSec 3
  $taskSession=Invoke-RestMethod -Uri 'http://127.0.0.1:5174/api/admin/v1/auth/session' -TimeoutSec 3
  if ($taskProxy.data.enabled -ne $true -or $taskSession.data.authenticated -isnot [bool]) { throw '管理页面代理响应不符合预期，请查看启动日志。' }
  if ((Get-TaskListener 5173).Count -eq 0) {
    $taskMobileVite=Join-Path $taskMobile 'node_modules/vite/bin/vite.js'
    if (-not (Test-Path -LiteralPath $taskMobileVite)) { throw '未安装社区页面依赖，请先运行pnpm install --frozen-lockfile。' }
    Start-Process -FilePath $taskNode -ArgumentList ('"'+$taskMobileVite+'" --host 127.0.0.1') -WorkingDirectory $taskMobile -WindowStyle Hidden -RedirectStandardOutput (Join-Path $taskLogs 'community.log') -RedirectStandardError (Join-Path $taskLogs 'community-error.log') | Out-Null
  }
  Wait-TaskEndpoint 'http://127.0.0.1:5173/api/v1/health/live'
  $taskCommunityPage=Invoke-WebRequest -Uri 'http://127.0.0.1:5173/' -TimeoutSec 3
  if ($taskCommunityPage.StatusCode -ne 200 -or $taskCommunityPage.Content -notmatch '/src/main.tsx') { throw '社区页面响应不符合预期，请查看启动日志。' }
  Write-Host '管理页面与后台API均已就绪：http://127.0.0.1:5174/'
  Write-Host '社区页面与邮箱API均已就绪：http://127.0.0.1:5173/'
  Write-Host '已有管理员使用原账号和密码登录；无需重新配置。'
  Write-Host ('日志：'+$taskLogs)
} finally {
  if ($taskLock) { $taskLock.Dispose() }
}
