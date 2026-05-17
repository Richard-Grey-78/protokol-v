$ErrorActionPreference = "Stop"

$release = Invoke-RestMethod -Uri "https://api.github.com/repos/SagerNet/sing-box/releases/latest"
$version = $release.tag_name.TrimStart("v")
$assetName = "sing-box-$version-windows-amd64.zip"
$asset = $release.assets | Where-Object { $_.name -eq $assetName } | Select-Object -First 1

if (-not $asset) {
  throw "Standard Windows amd64 sing-box asset was not found in the latest release."
}

$binDir = Join-Path (Resolve-Path ".").Path "runtime\bin"
$zipPath = Join-Path $binDir $asset.name
$extractDir = Join-Path $binDir "sing-box_extract_$version"
$targetExe = Join-Path $binDir "sing-box.exe"
$targetCronet = Join-Path $binDir "libcronet.dll"

Invoke-WebRequest -Uri $asset.browser_download_url -OutFile $zipPath

if (Test-Path $extractDir) {
  Remove-Item $extractDir -Recurse -Force
}

Expand-Archive -Path $zipPath -DestinationPath $extractDir -Force

$exe = Get-ChildItem -Path $extractDir -Recurse -Filter "sing-box.exe" | Select-Object -First 1
$cronet = Get-ChildItem -Path $extractDir -Recurse -Filter "libcronet.dll" | Select-Object -First 1

if (-not $exe) {
  throw "sing-box.exe was not found after archive extraction."
}

if (-not $cronet) {
  throw "libcronet.dll was not found after archive extraction."
}

Copy-Item $exe.FullName $targetExe -Force
Copy-Item $cronet.FullName $targetCronet -Force

[PSCustomObject]@{
  version = $release.tag_name
  asset = $asset.name
  executable = $targetExe
  cronet = $targetCronet
} | ConvertTo-Json -Compress
