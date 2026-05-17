param(
  [Parameter(Mandatory = $true)]
  [string]$Domain,
  [Parameter(Mandatory = $true)]
  [string]$Username,
  [Parameter(Mandatory = $true)]
  [string]$Password,
  [int]$Port = 443,
  [string]$ProjectPath = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
)

$ErrorActionPreference = "Stop"

Push-Location $ProjectPath
try {
  $bundlePath = Join-Path $ProjectPath "bootstrap-bundle.json"
  if (-not (Test-Path $bundlePath)) {
    throw "bootstrap-bundle.json not found."
  }

  $bundle = Get-Content $bundlePath -Raw | ConvertFrom-Json -Depth 32
  if ($bundle.transport.type -ne "sing-box") {
    throw "bootstrap-bundle.json is not configured for sing-box."
  }

  $naive = $bundle.transport.config.outbounds | Where-Object { $_.type -eq "naive" } | Select-Object -First 1
  if ($null -eq $naive) {
    throw "Naive outbound was not found in bootstrap-bundle.json."
  }

  $naive.server = $Domain
  $naive.server_port = $Port
  $naive.username = $Username
  $naive.password = $Password
  if ($naive.tls.enabled -ne $true) {
    $naive | Add-Member -NotePropertyName tls -NotePropertyValue ([pscustomobject]@{ enabled = $true; server_name = $Domain }) -Force
  } else {
    $naive.tls.server_name = $Domain
  }

  $bundle.generatedAt = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ss.fffZ")
  ($bundle | ConvertTo-Json -Depth 32) | Set-Content -Path $bundlePath -Encoding UTF8

  Write-Host "Updated bootstrap-bundle.json with Naive endpoint $Domain`:$Port"
}
finally {
  Pop-Location
}
