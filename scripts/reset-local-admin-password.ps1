param(
  [Parameter(Mandatory=$true)][ValidatePattern('^[a-f0-9-]{36}$')][string]$UserId,
  [Parameter(Mandatory=$true)][ValidatePattern('^[a-z0-9][a-z0-9_.-]{2,47}$')][string]$LoginName
)
#Requires -Version 7.0
$ErrorActionPreference='Stop'
$taskRoot=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$taskApi=Join-Path $taskRoot 'apps/api'
. (Join-Path $PSScriptRoot 'lib/admin-password-input.ps1')
[string]$taskNode=(Get-Command node -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source
[string]$taskPwsh=(Get-Command pwsh -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source
[string]$taskPnpm=(Get-Command pnpm -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source
$taskRestart=$false
$taskSucceeded=$false
$taskPassword=$null
$taskConfirmation=$null
$taskLock=$null
try {
  [Console]::Title='噜咪营地 · 管理员密码重设（可重试）'
  Write-Host ('即将为已有管理员 '+$LoginName+' 重设独立密码，用户和权限不变。')
  Write-Host '密码只在这个本机窗口输入，不会发送到聊天或写入文件。'
  while ($true) {
  $taskSecret=Read-Host '新密码（12至128字符，输入不回显）' -AsSecureString
  $taskSecretAgain=Read-Host '再次输入新密码' -AsSecureString
  $taskPointer=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($taskSecret)
  try { $taskPassword=[Runtime.InteropServices.Marshal]::PtrToStringBSTR($taskPointer) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($taskPointer); $taskSecret.Dispose() }
  $taskPointer=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($taskSecretAgain)
  try { $taskConfirmation=[Runtime.InteropServices.Marshal]::PtrToStringBSTR($taskPointer) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($taskPointer); $taskSecretAgain.Dispose() }
  $taskInputError=Get-LocalAdminPasswordError -Password $taskPassword -Confirmation $taskConfirmation
  if (-not $taskInputError) { break }
  $taskPassword=$null; $taskConfirmation=$null
  Write-Host $taskInputError -ForegroundColor Yellow
  }
  Push-Location -LiteralPath $taskRoot
  try { & $taskPnpm --filter '@lumi/api' build; if ($LASTEXITCODE -ne 0) { throw '构建失败，尚未修改密码。' } } finally { Pop-Location }
  $taskRuntime=Join-Path $taskApi '.local/admin-runtime'
  New-Item -ItemType Directory -Path $taskRuntime -Force | Out-Null
  $taskLock=[IO.File]::Open((Join-Path $taskRuntime 'start.lock'),[IO.FileMode]::OpenOrCreate,[IO.FileAccess]::ReadWrite,[IO.FileShare]::None)
  $taskApiEntry=Join-Path $taskApi 'dist/main.js'
  $taskApiProcesses=@(Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" | Where-Object { $_.CommandLine -like ('*"'+$taskApiEntry+'"*') })
  if ($taskApiProcesses.Count -gt 1) { throw '检测到多个本项目API进程，尚未修改密码。' }
  $taskOriginalProcess=if ($taskApiProcesses.Count -eq 1) { Get-Process -Id $taskApiProcesses[0].ProcessId -ErrorAction Stop } else { $null }
  if ($taskOriginalProcess) { $null=$taskOriginalProcess.Handle }
  $taskStopNonce=[Guid]::NewGuid().ToString('N')
  $taskStopReceipt=Join-Path $taskRuntime ('stop-'+$taskStopNonce+'.json')
  $taskStopInfo=[Diagnostics.ProcessStartInfo]::new()
  $taskStopInfo.FileName=$taskPwsh
  $taskStopInfo.UseShellExecute=$false
  $taskStopInfo.CreateNoWindow=$true
  $taskStopInfo.RedirectStandardOutput=$true
  $taskStopInfo.RedirectStandardError=$true
  foreach ($taskArgument in @('-NoProfile','-File',(Join-Path $PSScriptRoot 'stop-local-api.ps1'),'-ReceiptPath',$taskStopReceipt,'-Nonce',$taskStopNonce)) { $taskStopInfo.ArgumentList.Add($taskArgument) }
  $taskStopChild=[Diagnostics.Process]::new()
  $taskStopChild.StartInfo=$taskStopInfo
  try {
    if (-not $taskStopChild.Start()) { throw '无法启动API关闭辅助进程。' }
    $taskStopOutput=$taskStopChild.StandardOutput.ReadToEndAsync()
    $taskStopError=$taskStopChild.StandardError.ReadToEndAsync()
    $taskStopChild.WaitForExit()
    if (-not (Test-Path -LiteralPath $taskStopReceipt)) { throw ('关闭辅助进程未返回回执：'+$taskStopError.GetAwaiter().GetResult()) }
    $taskStopped=Get-Content -LiteralPath $taskStopReceipt -Raw | ConvertFrom-Json
    if ($taskStopped.nonce -cne $taskStopNonce -or $taskStopped.stopped -ne $true) { throw ('API关闭未确认：'+$taskStopped.error) }
    if ($taskOriginalProcess -and ($taskStopped.targetPid -ne $taskOriginalProcess.Id -or -not $taskOriginalProcess.HasExited -or $taskStopped.signalSent -ne $true)) { throw '原API进程退出未确认，尚未修改密码。' }
    if (Get-NetTCPConnection -State Listen -ErrorAction Stop | Where-Object { $_.LocalPort -in 4002,4003 }) { throw 'API端口仍被占用，尚未修改密码。' }
    Write-Host '已确认原API正常退出，开始离线维护。'
  } finally {
    $taskStopChild.Dispose()
    if ($taskOriginalProcess) { $taskOriginalProcess.Dispose() }
  }
  $taskRestart=$true
  $taskInfo=[Diagnostics.ProcessStartInfo]::new()
  $taskInfo.FileName=$taskNode
  $taskInfo.WorkingDirectory=$taskApi
  $taskInfo.UseShellExecute=$false
  $taskInfo.CreateNoWindow=$true
  $taskInfo.RedirectStandardInput=$true
  $taskInfo.RedirectStandardOutput=$true
  $taskInfo.RedirectStandardError=$true
  $taskInfo.StandardInputEncoding=[Text.UTF8Encoding]::new($false)
  foreach ($taskArgument in @((Join-Path $taskApi 'scripts/reset-admin-password.mjs'),'--user-id',$UserId,'--login',$LoginName,'--reason','项目所有者在可信本机确认重设独立密码')) { $taskInfo.ArgumentList.Add($taskArgument) }
  $taskChild=[Diagnostics.Process]::new()
  $taskChild.StartInfo=$taskInfo
  $taskChildStarted=$false
  try {
    if (-not $taskChild.Start()) { throw '无法启动密码维护工具。' }
    $taskChildStarted=$true
    $taskOutput=$taskChild.StandardOutput.ReadToEndAsync()
    $taskErrorOutput=$taskChild.StandardError.ReadToEndAsync()
    $taskChild.StandardInput.WriteLine($taskPassword)
    $taskChild.StandardInput.WriteLine($taskConfirmation)
    $taskChild.StandardInput.Close()
    $taskPassword=$null; $taskConfirmation=$null
    $taskChild.WaitForExit()
    Write-Host ($taskOutput.GetAwaiter().GetResult())
    if ($taskChild.ExitCode -ne 0) { Write-Host ($taskErrorOutput.GetAwaiter().GetResult()); throw '密码重设未成功。' }
    $taskSucceeded=$true
    Write-Host ('请使用管理员账号 '+$LoginName+' 和刚设置的新密码登录 http://127.0.0.1:5174/')
  } finally {
    if ($taskChildStarted -and -not $taskChild.HasExited) {
      $taskRestart=$false
      Write-Host '维护进程尚未退出，暂不启动API；请待维护结束后运行pnpm admin:start。' -ForegroundColor Yellow
    }
    $taskChild.Dispose()
  }
} catch {
  Write-Host $_.Exception.Message -ForegroundColor Red
  throw
} finally {
  $taskPassword=$null; $taskConfirmation=$null
  if ($taskLock) { $taskLock.Dispose() }
  if ($taskRestart) {
    & $taskPwsh -NoProfile -File (Join-Path $PSScriptRoot 'start-local-admin.ps1')
    $taskReady=$LASTEXITCODE -eq 0
    if (-not $taskReady) { Write-Host '服务恢复未就绪，请查看apps/api/.local/admin-runtime日志。' -ForegroundColor Red }
    $taskResultRoot=Join-Path $taskApi '.local/admin-password-recovery'
    New-Item -ItemType Directory -Path $taskResultRoot -Force | Out-Null
    [IO.File]::WriteAllText((Join-Path $taskResultRoot 'last-result.json'),(@{loginName=$LoginName;passwordReset=$taskSucceeded;servicesReady=$taskReady;completedAt=[DateTime]::UtcNow.ToString('o')} | ConvertTo-Json))
  }
}
