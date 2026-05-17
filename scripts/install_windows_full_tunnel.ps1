param(
  [string]$ProjectPath = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path,
  [string]$Endpoint = "127.0.0.1",
  [string]$KeyId = "ws-v1",
  [string]$Tun2SocksVersion = "v2.6.0",
  [string]$Tun2SocksUrl = "",
  [string]$WintunUrl = "https://www.wintun.net/builds/wintun-0.14.1.zip",
  [switch]$SkipNpmInstall,
  [switch]$RunPreflight
)

$ErrorActionPreference = "Stop"

function Ensure-Admin {
  $current = [Security.Principal.WindowsIdentity]::GetCurrent()
  $principal = New-Object Security.Principal.WindowsPrincipal($current)
  if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw "Run this installer from an elevated PowerShell session."
  }
}

function Ensure-Command {
  param([string]$Name)
  if (-not (Get-Command $Name -ErrorAction SilentlyContinue)) {
    throw "Required command not found: $Name"
  }
}

function Download-File {
  param(
    [string]$Url,
    [string]$Destination
  )

  & curl.exe -L $Url -o $Destination | Out-Host
  if (-not (Test-Path $Destination)) {
    throw "Download failed: $Url"
  }
}

function Expand-ZipToTemp {
  param(
    [string]$ZipPath,
    [string]$Name
  )
  $temp = Join-Path ([System.IO.Path]::GetTempPath()) ("protokol_" + $Name + "_" + [guid]::NewGuid().ToString("N"))
  New-Item -Path $temp -ItemType Directory -Force | Out-Null
  Expand-Archive -Path $ZipPath -DestinationPath $temp -Force
  return $temp
}

Ensure-Admin
Ensure-Command npm
Ensure-Command node

Push-Location $ProjectPath
try {
  $runtimeBin = Join-Path $ProjectPath "runtime\bin"
  New-Item -Path $runtimeBin -ItemType Directory -Force | Out-Null

  if (-not $SkipNpmInstall) {
    npm install | Out-Host
  }
  npm run build | Out-Host

  if (-not (Test-Path "platform-policy.json")) {
    Copy-Item "platform-policy.example.json" "platform-policy.json"
  }
  if (-not (Test-Path "full-tunnel.windows.json")) {
    Copy-Item "full-tunnel.windows.example.json" "full-tunnel.windows.json"
  }

  if (-not (Test-Path "provisioning-secrets.json")) {
    node dist/tools/provisioningCli.js init --bundle provisioning-secrets.json --endpoint $Endpoint --key-id $KeyId --updated-by install_windows_full_tunnel | Out-Host
  }
  if (-not (Test-Path "provisioning-master.key")) {
    $passphrase = [Convert]::ToBase64String((1..32 | ForEach-Object { Get-Random -Maximum 256 }))
    Set-Content -Path "provisioning-master.key" -Value $passphrase -Encoding UTF8
    node dist/tools/provisioningCli.js encrypt --bundle provisioning-secrets.json --passphrase-file provisioning-master.key --updated-by install_windows_full_tunnel | Out-Host
  }

  $tunUrl = if ($Tun2SocksUrl) { $Tun2SocksUrl } else { "https://github.com/xjasonlyu/tun2socks/releases/download/$Tun2SocksVersion/tun2socks-windows-amd64.zip" }
  $tunZip = Join-Path $runtimeBin "tun2socks.zip"
  Download-File -Url $tunUrl -Destination $tunZip
  $tunTemp = Expand-ZipToTemp -ZipPath $tunZip -Name "tun2socks"
  $tunExe = Get-ChildItem -Path $tunTemp -Recurse -Filter *.exe | Where-Object { $_.Name -like "tun2socks*" } | Select-Object -First 1
  if (-not $tunExe) {
    throw "Could not find tun2socks executable inside downloaded archive."
  }
  Copy-Item $tunExe.FullName (Join-Path $runtimeBin "tun2socks.exe") -Force

  $wintunZip = Join-Path $runtimeBin "wintun.zip"
  Download-File -Url $WintunUrl -Destination $wintunZip
  $wintunTemp = Expand-ZipToTemp -ZipPath $wintunZip -Name "wintun"
  $wintunDll = Get-ChildItem -Path $wintunTemp -Recurse -Filter wintun.dll | Where-Object { $_.FullName -match "amd64" } | Select-Object -First 1
  if (-not $wintunDll) {
    throw "Could not find amd64 wintun.dll inside downloaded archive."
  }
  Copy-Item $wintunDll.FullName (Join-Path $runtimeBin "wintun.dll") -Force

  $config = Get-Content "full-tunnel.windows.json" -Raw | ConvertFrom-Json
  $config.enabled = $true
  $config.tun2socksPath = "runtime\\bin\\tun2socks.exe"
  $config.wintunDllPath = "runtime\\bin\\wintun.dll"
  $config.wintunHelperPath = "scripts\\wintun-helper.ps1"
  $config.adapterMode = "helper"
  $config.createAdapterIfMissing = $true
  ($config | ConvertTo-Json -Depth 8) | Set-Content -Path "full-tunnel.windows.json" -Encoding UTF8

  Remove-Item $tunZip, $wintunZip -Force -ErrorAction SilentlyContinue

  Write-Host "Windows full-tunnel runtime prepared."
  Write-Host "Binaries: $runtimeBin"
  Write-Host "Next step: place wintun-helper.exe if you want automatic adapter creation."

  if ($RunPreflight) {
    powershell -ExecutionPolicy Bypass -File .\scripts\preflight_windows_full_tunnel.ps1 -ProjectPath $ProjectPath
  }
}
finally {
  Pop-Location
}
