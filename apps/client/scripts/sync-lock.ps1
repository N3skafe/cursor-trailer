$ErrorActionPreference = "Stop"
$mutex = $null
$owned = $false
try {
  $name = "Local\NoahMemoryBridgeSync"
  $created = $false
  $mutex = New-Object System.Threading.Mutex($false, $name, [ref]$created)
  try {
    $owned = $mutex.WaitOne(0)
  } catch [System.Threading.AbandonedMutexException] {
    $owned = $true
  } catch {
    $inner = $_.Exception.InnerException
    if ($inner -is [System.Threading.AbandonedMutexException]) {
      $owned = $true
    } else {
      Write-Output "unavailable"
      exit 3
    }
  }
  if (-not $owned) {
    Write-Output "busy"
    exit 2
  }
  Write-Output "acquired"
  $stdin = [Console]::OpenStandardInput()
  $one = New-Object byte[] 1
  try {
    while ($stdin.Read($one, 0, 1) -gt 0) { }
  } catch {
  }
} catch {
  Write-Output "unavailable"
  exit 3
} finally {
  if ($owned -and $null -ne $mutex) {
    try { [void]$mutex.ReleaseMutex() } catch { }
  }
  if ($null -ne $mutex) {
    try { $mutex.Dispose() } catch { }
  }
}
