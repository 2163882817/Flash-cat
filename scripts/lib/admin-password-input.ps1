function Get-LocalAdminPasswordError {
  param([AllowEmptyString()][string]$Password,[AllowEmptyString()][string]$Confirmation)
  $taskCharacters=[regex]::Matches($Password,'[\uD800-\uDBFF][\uDC00-\uDFFF]|[^\uD800-\uDFFF]').Count
  if ($taskCharacters -lt 12) { return "密码长度不足：当前为 $taskCharacters 个字符，至少需要12个字符。请重新输入。" }
  if ($taskCharacters -gt 128) { return "密码过长：当前为 $taskCharacters 个字符，最多允许128个字符。请重新输入。" }
  if ([Text.Encoding]::UTF8.GetByteCount($Password) -gt 512) { return '密码的UTF-8编码超过512字节，请缩短后重试。' }
  if ($Password -match '[\x00-\x1f\x7f]') { return '密码包含换行、制表符等控制字符，请重新输入。' }
  if (-not [string]::Equals($Password,$Confirmation,[StringComparison]::Ordinal)) { return '两次密码不一致，请重新输入。' }
  return $null
}
