param(
  [string]$ProjectPath = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path,
  [string]$NaiveDomain = "",
  [string]$NaiveUsername = "",
  [string]$NaivePassword = "",
  [int]$NaivePort = 443,
  [switch]$PrepareFullTunnel,
  [switch]$RunPreflight
)

$ErrorActionPreference = "Stop"

Push-Location $ProjectPath
try {
  Write-Host "[1/6] npm install"
  npm install | Out-Host

  Write-Host "[2/6] npm run build"
  npm run build | Out-Host

  Write-Host "[3/6] Seeding config templates"
  if (-not (Test-Path "platform-policy.json")) {
    Copy-Item "platform-policy.example.json" "platform-policy.json"
  }
  if (-not (Test-Path "full-tunnel.windows.json")) {
    Copy-Item "full-tunnel.windows.example.json" "full-tunnel.windows.json"
  }

  Write-Host "[4/6] Ensuring sing-box runtime"
  if (-not (Test-Path "runtime\bin\sing-box.exe") -or -not (Test-Path "runtime\bin\libcronet.dll")) {
    powershell -ExecutionPolicy Bypass -File .\scripts\install_sing_box.ps1 | Out-Host
  }

  Write-Host "[5/6] Configuring Naive client profile"
  if ($NaiveDomain -and $NaiveUsername -and $NaivePassword) {
    powershell -ExecutionPolicy Bypass -File .\scripts\configure_naive_client.ps1 `
      -Domain $NaiveDomain `
      -Username $NaiveUsername `
      -Password $NaivePassword `
      -Port $NaivePort | Out-Host
  }
  else {
    Write-Host "Naive credentials not provided. bootstrap-bundle.json still needs real domain/username/password."
  }

  Write-Host "[6/6] Finalizing runtime"
  if ($PrepareFullTunnel) {
    powershell -ExecutionPolicy Bypass -File .\scripts\install_windows_full_tunnel.ps1 -ProjectPath $ProjectPath -SkipNpmInstall | Out-Host
  }

  if ($RunPreflight) {
    powershell -ExecutionPolicy Bypass -File .\scripts\preflight_naive_client.ps1 -ProjectPath $ProjectPath -SkipBuild | Out-Host
  }

  Write-Host "Client setup complete."
  Write-Host "Next commands:"
  Write-Host "  npm run preflight:naive"
  Write-Host "  npm run cli"
  Write-Host "  npm run app:windows   # if full-tunnel runtime is prepared"
}
finally {
  Pop-Location
}
