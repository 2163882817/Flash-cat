param(
  [Parameter(Mandatory=$true)][ValidatePattern('^[a-f0-9-]{36}$')][string]$UserId,
  [ValidatePattern('^[a-z0-9][a-z0-9_.-]{2,47}$')][string]$LoginName='admin'
)
$ErrorActionPreference='Stop'
$taskApiRoot=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$taskWorkspace=[IO.Path]::GetFullPath((Join-Path $taskApiRoot '../..'))
[string]$taskNode=(Get-Command node -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source
$taskNodeVersion=& $taskNode -p 'process.versions.node'
if ($LASTEXITCODE -ne 0 -or [int]($taskNodeVersion.Split('.')[0]) -lt 24) { throw '管理员配置需要Node.js 24或以上，请检查本机Node路径。' }
$taskLogs=Join-Path $taskApiRoot '.local/admin-setup'
$taskMayRestart=$false
try {
  if (Get-NetTCPConnection -State Listen -LocalPort 4002,4003 -ErrorAction SilentlyContinue) { throw '请先正常关闭本项目API，再运行配置。不要强制结束数据库进程。' }
  $taskMayRestart=$true
  Write-Host ('为管理员 '+$LoginName+' 设置独立密码，输入不会回显。')
  Write-Host '请使用12至128字符。密码仅在本机输入，不发送到聊天。'
  Push-Location -LiteralPath $taskApiRoot
  try {
    & $taskNode 'scripts/provision-admin.mjs' '--user-id' $UserId '--login' $LoginName '--reason' '项目所有者在本机设置首位管理员账号密码'
    if ($LASTEXITCODE -ne 0) { throw '凭据配置未成功；未覆盖原凭据。请根据提示修正后重新运行。' }
  } finally { Pop-Location }
  Write-Host ('登录地址：http://127.0.0.1:5174/  管理员账号：'+$LoginName)
  Write-Host '使用管理员账号和刚设置的密码登录。'
} catch {
  Write-Host $_.Exception.Message -ForegroundColor Red
} finally {
  if ($taskMayRestart -and -not (Get-NetTCPConnection -State Listen -LocalPort 4002,4003 -ErrorAction SilentlyContinue)) {
    New-Item -ItemType Directory -Path $taskLogs -Force | Out-Null
    $taskMain=Join-Path $taskApiRoot 'dist/main.js'
    Start-Process -FilePath $taskNode -ArgumentList ('"'+$taskMain+'"') -WorkingDirectory $taskApiRoot -WindowStyle Hidden -RedirectStandardOutput (Join-Path $taskLogs 'api.log') -RedirectStandardError (Join-Path $taskLogs 'api-error.log')
    $taskReady=$false
    for ($taskAttempt=0; $taskAttempt -lt 12; $taskAttempt++) {
      try {
        $taskHealth=Invoke-WebRequest -Uri 'http://127.0.0.1:4003/api/admin/v1/health/live' -TimeoutSec 1 -UseBasicParsing
        if ($taskHealth.StatusCode -eq 200) { $taskReady=$true; break }
      } catch { Start-Sleep -Milliseconds 500 }
    }
    if ($taskReady) { Write-Host 'API已重新启动，社区和管理端均可连接。' }
    else { Write-Host ('API尚未就绪，请查看 '+(Join-Path $taskLogs 'api-error.log')) -ForegroundColor Yellow }
  }
}
