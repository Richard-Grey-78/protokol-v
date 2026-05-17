param(
  [string]$ProjectPath = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path,
  [int]$Iterations = 50,
  [int]$DelaySeconds = 5,
  [switch]$SkipBuild
)

$ErrorActionPreference = "Stop"

function Ensure-Command {
  param([string]$Name)
  if (-not (Get-Command $Name -ErrorAction SilentlyContinue)) {
    throw "Required command not found: $Name"
  }
}

Ensure-Command npm
Ensure-Command node

$logsRoot = Join-Path $ProjectPath "logs\smoke"
New-Item -Path $logsRoot -ItemType Directory -Force | Out-Null
$runStamp = Get-Date -Format "yyyyMMdd-HHmmss"
$runDir = Join-Path $logsRoot $runStamp
New-Item -Path $runDir -ItemType Directory -Force | Out-Null

Push-Location $ProjectPath
try {
  if (-not $SkipBuild) {
    Write-Host "[prep] npm run check"
    npm run check | Out-Host
    Write-Host "[prep] npm run build"
    npm run build | Out-Host
  }

  $summary = [ordered]@{
    startedAt = (Get-Date).ToString("o")
    iterations = $Iterations
    success = 0
    blocked = 0
    degraded = 0
    failures = 0
    logs = @()
  }

  for ($i = 1; $i -le $Iterations; $i++) {
    $runName = "run-{0:d3}.log" -f $i
    $logPath = Join-Path $runDir $runName
    Write-Host ("[run {0}/{1}] npm run demo" -f $i, $Iterations)

    $output = & npm run demo 2>&1 | Out-String
    $output | Set-Content -Path $logPath -Encoding UTF8

    if ($output -match "Session start blocked|BLOCKED_UNSAFE") {
      $summary.blocked++
    } elseif ($output -match 'Session started:\s*{[\s\S]*?"state"\s*:\s*"ACTIVE"') {
      $summary.success++
    } elseif ($output -match 'Session started:\s*{[\s\S]*?"state"\s*:\s*"DEGRADED"') {
      $summary.degraded++
    } else {
      $summary.failures++
    }

    $summary.logs += $logPath
    if ($i -lt $Iterations) {
      Start-Sleep -Seconds $DelaySeconds
    }
  }

  $summary.endedAt = (Get-Date).ToString("o")
  $summaryPath = Join-Path $runDir "summary.json"
  ($summary | ConvertTo-Json -Depth 6) | Set-Content -Path $summaryPath -Encoding UTF8

  Write-Host "`nSmoke finished."
  Write-Host ("Logs: {0}" -f $runDir)
  Write-Host ("Summary: {0}" -f $summaryPath)
  Write-Host ("success={0} degraded={1} blocked={2} failures={3}" -f $summary.success, $summary.degraded, $summary.blocked, $summary.failures)
}
finally {
  Pop-Location
}
