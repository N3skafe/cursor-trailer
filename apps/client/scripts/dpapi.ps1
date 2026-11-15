# Fixed DPAPI adapter. Do not generate this file from user input.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::InputEncoding = New-Object System.Text.UTF8Encoding $false
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false

$mode = $args[0]
if ($mode -ne 'protect' -and $mode -ne 'unprotect') {
  [Console]::Error.WriteLine('dpapi_mode_invalid')
  exit 1
}

try {
  Add-Type -AssemblyName System.Security
} catch {
  [Console]::Error.WriteLine('dpapi_assembly_unavailable')
  exit 1
}

try {
  $inputStream = [Console]::OpenStandardInput()
  $memory = New-Object System.IO.MemoryStream
  $inputStream.CopyTo($memory)
  $payload = $memory.ToArray()
  if ($payload.Length -lt 1) {
    [Console]::Error.WriteLine('dpapi_empty_input')
    exit 1
  }
  $scope = [System.Security.Cryptography.DataProtectionScope]::CurrentUser
  if ($mode -eq 'protect') {
    $protected = [System.Security.Cryptography.ProtectedData]::Protect($payload, $null, $scope)
  } else {
    $protected = [System.Security.Cryptography.ProtectedData]::Unprotect($payload, $null, $scope)
  }
  $outputStream = [Console]::OpenStandardOutput()
  $outputStream.Write($protected, 0, $protected.Length)
  $outputStream.Flush()
  exit 0
} catch {
  [Console]::Error.WriteLine('dpapi_failed')
  exit 1
}
