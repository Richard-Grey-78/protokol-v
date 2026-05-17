param(
  [string]$ProjectPath = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path,
  [switch]$SkipBuild
)

$ErrorActionPreference = "Stop"

function Add-Result {
  param(
    [string]$Name,
    [bool]$Ok,
    [string]$Details
  )

  [pscustomobject]@{
    Check = $Name
    Status = if ($Ok) { "PASS" } else { "FAIL" }
    Details = $Details
  }
}

function Test-Admin {
  $current = [Security.Principal.WindowsIdentity]::GetCurrent()
  $principal = New-Object Security.Principal.WindowsPrincipal($current)
  return $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

function Coalesce-String {
  param(
    [AllowNull()]
    [string]$Value,
    [string]$Fallback
  )

  if ([string]::IsNullOrWhiteSpace($Value)) {
    return $Fallback
  }

  return $Value
}

Push-Location $ProjectPath
try {
  $results = @()
  $isWindowsPlatform = $env:OS -eq "Windows_NT"

  $results += Add-Result "Platform" $isWindowsPlatform "Running on Windows"
  $results += Add-Result "AdminRights" (Test-Admin) "PowerShell should run elevated for route/firewall operations"

  if (-not $SkipBuild) {
    try {
      npm run build | Out-Host
      $results += Add-Result "Build" $true "Project builds successfully"
    }
    catch {
      $results += Add-Result "Build" $false $_.Exception.Message
    }
  }

  $requiredFiles = @(
    "platform-policy.json",
    "provisioning-secrets.json",
    "provisioning-master.key",
    "full-tunnel.windows.json"
  )

  foreach ($file in $requiredFiles) {
    $exists = Test-Path $file
    $details = if ($exists) { "Found" } else { "Missing" }
    $results += Add-Result "File:$file" $exists $details
  }

  if (Test-Path "full-tunnel.windows.json") {
    $cfg = Get-Content "full-tunnel.windows.json" -Raw | ConvertFrom-Json
    $results += Add-Result "FullTunnelEnabled" ([bool]$cfg.enabled) "enabled=$($cfg.enabled)"
    $results += Add-Result "Tun2Socks" (Test-Path $cfg.tun2socksPath) $cfg.tun2socksPath
    $results += Add-Result "WintunDll" (Test-Path $cfg.wintunDllPath) $cfg.wintunDllPath

    if ($cfg.adapterMode -eq "helper") {
      $helperOk = [bool]$cfg.wintunHelperPath -and (Test-Path $cfg.wintunHelperPath)
      $results += Add-Result "WintunHelper" $helperOk (Coalesce-String $cfg.wintunHelperPath "Missing helper path")
    }

    $adapter = Get-NetAdapter -Name $cfg.interfaceAlias -ErrorAction SilentlyContinue
    $adapterReady = ($null -ne $adapter) -or (($cfg.adapterMode -eq "helper") -and [bool]$cfg.createAdapterIfMissing)
    $adapterDetails = if ($null -ne $adapter) {
      "InterfaceAlias=$($cfg.interfaceAlias)"
    } elseif (($cfg.adapterMode -eq "helper") -and [bool]$cfg.createAdapterIfMissing) {
      "Adapter will be created on connect by helper"
    } else {
      "Adapter is missing and auto-create is disabled"
    }
    $results += Add-Result "AdapterReady" $adapterReady $adapterDetails

    $routes = Get-NetRoute -DestinationPrefix "0.0.0.0/1","128.0.0.0/1" -ErrorAction SilentlyContinue
    $routeDetails = if ($null -ne $routes) {
      "Split routes are already present"
    } else {
      "No active split routes yet; expected before connect"
    }
    $results += Add-Result "RoutePrecheck" $true $routeDetails
  }

  $results | Format-Table -AutoSize | Out-Host

  if ($results.Status -contains "FAIL") {
    throw "Windows full-tunnel preflight failed."
  }
}
finally {
  Pop-Location
}
