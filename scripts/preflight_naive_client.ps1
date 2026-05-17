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

Push-Location $ProjectPath
try {
  $results = @()

  if (-not $SkipBuild) {
    try {
      npm run build | Out-Host
      $results += Add-Result "Build" $true "Project builds successfully"
    }
    catch {
      $results += Add-Result "Build" $false $_.Exception.Message
    }
  }

  $bundlePath = Join-Path $ProjectPath "bootstrap-bundle.json"
  $singBoxPath = Join-Path $ProjectPath "runtime\bin\sing-box.exe"
  $cronetPath = Join-Path $ProjectPath "runtime\bin\libcronet.dll"
  $fullTunnelPath = Join-Path $ProjectPath "full-tunnel.windows.json"

  $results += Add-Result "BootstrapBundle" (Test-Path $bundlePath) $bundlePath
  $results += Add-Result "SingBoxBinary" (Test-Path $singBoxPath) $singBoxPath
  $results += Add-Result "CronetLibrary" (Test-Path $cronetPath) $cronetPath

  if (Test-Path $bundlePath) {
    $bundle = Get-Content $bundlePath -Raw | ConvertFrom-Json -Depth 32
    $transportOk = $bundle.transport.type -eq "sing-box"
    $results += Add-Result "TransportType" $transportOk "transport.type=$($bundle.transport.type)"

    $naive = $bundle.transport.config.outbounds | Where-Object { $_.type -eq "naive" } | Select-Object -First 1
    $naivePresent = $null -ne $naive
    $results += Add-Result "NaiveOutbound" $naivePresent (if ($naivePresent) { "Naive outbound present" } else { "Naive outbound missing" })

    if ($naivePresent) {
      $placeholderValues = @(
        "your-naive-domain.example.com",
        "replace-me"
      )
      $placeholdersRemain = $placeholderValues -contains $naive.server -or $placeholderValues -contains $naive.username -or $placeholderValues -contains $naive.password
      $results += Add-Result "NaiveCredentials" (-not $placeholdersRemain) "server=$($naive.server); username=$($naive.username)"
    }
  }

  if (Test-Path $fullTunnelPath) {
    $fullTunnel = Get-Content $fullTunnelPath -Raw | ConvertFrom-Json -Depth 16
    $socksOk = ($fullTunnel.socksHost -eq "127.0.0.1") -and ([int]$fullTunnel.socksPort -eq 1080)
    $results += Add-Result "FullTunnelSocksEndpoint" $socksOk "$($fullTunnel.socksHost):$($fullTunnel.socksPort)"
  }

  if ((Test-Path $bundlePath) -and (Test-Path $singBoxPath) -and (Test-Path $cronetPath)) {
    $configPath = Join-Path $ProjectPath "runtime\sing-box\preflight.generated.json"
    $logPath = Join-Path $ProjectPath "runtime\sing-box\preflight.log"
    New-Item -ItemType Directory -Force -Path (Split-Path $configPath) | Out-Null

    $generator = @'
const fs = require("node:fs");
const path = require("node:path");
const { buildEffectiveSingBoxConfig } = require("./dist/transport/singBoxAdapter.js");
const bundle = JSON.parse(fs.readFileSync("bootstrap-bundle.json", "utf8"));
const transport = bundle.transport;
const config = buildEffectiveSingBoxConfig(
  transport.config,
  transport.localSocksHost || "127.0.0.1",
  transport.localSocksPort || 1080,
  path.resolve("runtime", "sing-box", "preflight.log")
);
fs.mkdirSync(path.resolve("runtime", "sing-box"), { recursive: true });
fs.writeFileSync(path.resolve("runtime", "sing-box", "preflight.generated.json"), JSON.stringify(config, null, 2), "utf8");
'@

    node -e $generator

    try {
      & $singBoxPath check -c $configPath | Out-Host
      $results += Add-Result "SingBoxCheck" $true $configPath
    }
    catch {
      $results += Add-Result "SingBoxCheck" $false $_.Exception.Message
    }
  }

  $results | Format-Table -AutoSize | Out-Host

  if ($results.Status -contains "FAIL") {
    throw "Naive client preflight failed."
  }
}
finally {
  Pop-Location
}
