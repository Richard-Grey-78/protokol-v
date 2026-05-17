param(
  [string]$ProjectPath = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path,
  [int]$Iterations = 200,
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

$logsRoot = Join-Path $ProjectPath "logs\production"
New-Item -Path $logsRoot -ItemType Directory -Force | Out-Null
$runStamp = Get-Date -Format "yyyyMMdd-HHmmss"
$runDir = Join-Path $logsRoot $runStamp
New-Item -Path $runDir -ItemType Directory -Force | Out-Null

$telemetryNdjson = Join-Path $runDir "telemetry-events.ndjson"
$consoleLog = Join-Path $runDir "console.log"
$summaryPath = Join-Path $runDir "summary.json"

Push-Location $ProjectPath
try {
  if (-not $SkipBuild) {
    Write-Host "[prep] npm run check"
    npm run check | Out-Host
    Write-Host "[prep] npm run build"
    npm run build | Out-Host
  }

  $summary = [ordered]@{
    mode = "production-single-host"
    startedAt = (Get-Date).ToString("o")
    iterations = $Iterations
    success = 0
    degraded = 0
    blocked = 0
    failures = 0
    telemetryLog = $telemetryNdjson
    consoleLog = $consoleLog
  }

  for ($i = 1; $i -le $Iterations; $i++) {
    Write-Host ("[run {0}/{1}] npm run demo" -f $i, $Iterations)
    $env:PROTOKOL_TELEMETRY_LOG_PATH = $telemetryNdjson
    $output = & npm run demo 2>&1 | Out-String
    Add-Content -Path $consoleLog -Value ("===== run {0} =====`n{1}`n" -f $i, $output)

    if ($output -match "Session start blocked|BLOCKED_UNSAFE") {
      $summary.blocked++
    } elseif ($output -match 'Session started:\s*{[\s\S]*?"state"\s*:\s*"ACTIVE"') {
      $summary.success++
    } elseif ($output -match 'Session started:\s*{[\s\S]*?"state"\s*:\s*"DEGRADED"') {
      $summary.degraded++
    } else {
      $summary.failures++
    }

    if ($i -lt $Iterations) {
      Start-Sleep -Seconds $DelaySeconds
    }
  }

  $summary.endedAt = (Get-Date).ToString("o")
  ($summary | ConvertTo-Json -Depth 6) | Set-Content -Path $summaryPath -Encoding UTF8

  Write-Host "`nProduction run finished."
  Write-Host ("Run dir: {0}" -f $runDir)
  Write-Host ("Summary: {0}" -f $summaryPath)
  Write-Host ("success={0} degraded={1} blocked={2} failures={3}" -f $summary.success, $summary.degraded, $summary.blocked, $summary.failures)
}
finally {
  Remove-Item Env:PROTOKOL_TELEMETRY_LOG_PATH -ErrorAction SilentlyContinue
  Pop-Location
}
