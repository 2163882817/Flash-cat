param([Parameter(Mandatory=$true)][string]$ReceiptPath,[Parameter(Mandatory=$true)][ValidatePattern('^[a-f0-9]{32}$')][string]$Nonce)
# Run in a separate PowerShell process: deliver SIGINT, never force-kill PGlite.
#Requires -Version 7.0
$ErrorActionPreference='Stop'
$taskRoot=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$taskMain=Join-Path $taskRoot 'apps/api/dist/main.js'
$taskReceiptRoot=[IO.Path]::GetFullPath((Join-Path $taskRoot 'apps/api/.local/admin-runtime'))
$taskReceiptPath=[IO.Path]::GetFullPath($ReceiptPath)
if ([IO.Path]::GetDirectoryName($taskReceiptPath) -ne $taskReceiptRoot -or [IO.Path]::GetFileName($taskReceiptPath) -cne ('stop-'+$Nonce+'.json') -or (Test-Path -LiteralPath $taskReceiptPath)) { throw '关闭回执路径不符合预期。' }
$taskReceipt=@{nonce=$Nonce;targetPid=$null;targetStartedAt=$null;signalSent=$false;stopped=$false;error=$null}
$taskAttached=$false
$taskExitCode=1
function Save-TaskReceipt { [IO.File]::WriteAllText($taskReceiptPath,($taskReceipt | ConvertTo-Json),[Text.UTF8Encoding]::new($false)) }
try {
$taskListeners=@(Get-NetTCPConnection -State Listen -ErrorAction Stop | Where-Object { $_.LocalPort -in 4002,4003 })
if ($taskListeners.Count -eq 0) {
  $taskRemaining=@(Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" | Where-Object { $_.CommandLine -like ('*"'+$taskMain+'"*') })
  if ($taskRemaining.Count) { throw '本项目API进程仍存在但未监听，未重复发送退出信号。' }
  $taskReceipt.stopped=$true; $taskExitCode=0
} else {
$taskProcessIds=@($taskListeners.OwningProcess | Select-Object -Unique)
if ($taskProcessIds.Count -ne 1) { throw 'API端口属于不同进程，未发送退出信号。' }
$taskTarget=[int]$taskProcessIds[0]
$taskProcess=Get-CimInstance Win32_Process -Filter ('ProcessId = '+$taskTarget) -ErrorAction Stop
if ([IO.Path]::GetFileName($taskProcess.ExecutablePath) -ne 'node.exe' -or $taskProcess.CommandLine -notlike ('*"'+$taskMain+'"*')) { throw '端口进程不是本项目编译API，未发送退出信号。' }
$taskReceipt.targetPid=$taskTarget
$taskReceipt.targetStartedAt=$taskProcess.CreationDate.ToUniversalTime().ToString('o')
Save-TaskReceipt
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class ProjectApiConsole {
 [DllImport("kernel32.dll",SetLastError=true)] public static extern bool FreeConsole();
 [DllImport("kernel32.dll",SetLastError=true)] public static extern bool AttachConsole(uint processId);
 [DllImport("kernel32.dll",SetLastError=true)] public static extern uint GetConsoleProcessList([Out] uint[] list,uint count);
 [DllImport("kernel32.dll",SetLastError=true)] public static extern bool GenerateConsoleCtrlEvent(uint type,uint group);
 [DllImport("kernel32.dll",SetLastError=true)] public static extern bool SetConsoleCtrlHandler(IntPtr handler,bool add);
}
'@
[ProjectApiConsole]::FreeConsole() | Out-Null
if (-not [ProjectApiConsole]::AttachConsole([uint32]$taskTarget)) { throw '无法连接API控制台，未发送退出信号。' }
  $taskAttached=$true
  $taskIds=New-Object uint32[] 64
  $taskCount=[ProjectApiConsole]::GetConsoleProcessList($taskIds,64)
  if ($taskCount -eq 0 -or $taskCount -gt 64) { throw '控制台进程清单异常，未发送退出信号。' }
  foreach ($taskId in $taskIds[0..($taskCount-1)]) {
    if ($taskId -ne $taskTarget -and $taskId -ne $PID) { throw '控制台包含其他进程，未发送退出信号。' }
  }
  if (-not [ProjectApiConsole]::SetConsoleCtrlHandler([IntPtr]::Zero,$true)) { throw '无法保护关闭辅助进程，未发送退出信号。' }
  if (-not [ProjectApiConsole]::GenerateConsoleCtrlEvent(0,0)) { throw '发送正常退出信号失败。' }
  $taskReceipt.signalSent=$true
  Save-TaskReceipt
  Start-Sleep -Milliseconds 800
for ($taskAttempt=0; $taskAttempt -lt 40; $taskAttempt++) {
  if (-not (Get-Process -Id $taskTarget -ErrorAction SilentlyContinue)) { $taskReceipt.stopped=$true; $taskExitCode=0; break }
  Start-Sleep -Milliseconds 250
}
if (-not $taskReceipt.stopped) { throw 'API仍在关闭中，未强制终止。请稍后检查。' }
}
} catch {
  $taskReceipt.error=$_.Exception.Message
} finally {
  if ($taskAttached) { [ProjectApiConsole]::FreeConsole() | Out-Null }
  # ConsoleHost handles can become invalid after FreeConsole. Do not print or
  # run PowerShell's console teardown here; communicate through the receipt.
  Save-TaskReceipt
}
[Environment]::Exit($taskExitCode)
