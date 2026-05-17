$ErrorActionPreference = "Stop"

function Get-ArgumentValue {
  param(
    [string[]]$Tokens,
    [string]$Name
  )

  for ($i = 0; $i -lt $Tokens.Length; $i++) {
    if ($Tokens[$i] -eq $Name -and ($i + 1) -lt $Tokens.Length) {
      return $Tokens[$i + 1]
    }
  }

  return $null
}

$create = $args -contains "--create"
$name = Get-ArgumentValue -Tokens $args -Name "--name"
$guidText = Get-ArgumentValue -Tokens $args -Name "--guid"

if (-not $create) {
  throw "wintun-helper currently supports only --create."
}

if ([string]::IsNullOrWhiteSpace($name)) {
  throw "Missing required argument: --name"
}

$dllPath = (Resolve-Path (Join-Path $PSScriptRoot "..\\runtime\\bin\\wintun.dll")).Path
$escapedDllPath = $dllPath.Replace("\", "\\")

$source = @"
using System;
using System.Runtime.InteropServices;

public static class WintunHelperNative
{
    [DllImport("$escapedDllPath", EntryPoint = "WintunCreateAdapter", CharSet = CharSet.Unicode, SetLastError = true)]
    public static extern IntPtr WintunCreateAdapter(string name, string tunnelType, IntPtr requestedGuid);

    [DllImport("$escapedDllPath", EntryPoint = "WintunOpenAdapter", CharSet = CharSet.Unicode, SetLastError = true)]
    public static extern IntPtr WintunOpenAdapter(string name);

    [DllImport("$escapedDllPath", EntryPoint = "WintunCloseAdapter", CharSet = CharSet.Unicode, SetLastError = true)]
    public static extern void WintunCloseAdapter(IntPtr adapter);
}
"@

Add-Type -TypeDefinition $source -Language CSharp

$existing = [WintunHelperNative]::WintunOpenAdapter($name)
if ($existing -ne [IntPtr]::Zero) {
  Write-Output "Adapter already exists: $name"
  try {
    while ($true) {
      Start-Sleep -Seconds 5
    }
  }
  finally {
    [WintunHelperNative]::WintunCloseAdapter($existing)
  }
  exit 0
}

$guidPtr = [IntPtr]::Zero
$guidBuffer = $null
try {
  if (-not [string]::IsNullOrWhiteSpace($guidText)) {
    $guid = [Guid]::Parse($guidText)
    $guidBytes = $guid.ToByteArray()
    $guidBuffer = [System.Runtime.InteropServices.Marshal]::AllocHGlobal($guidBytes.Length)
    [System.Runtime.InteropServices.Marshal]::Copy($guidBytes, 0, $guidBuffer, $guidBytes.Length)
    $guidPtr = $guidBuffer
  }

  $adapter = [WintunHelperNative]::WintunCreateAdapter($name, "ProtokolV", $guidPtr)
  if ($adapter -eq [IntPtr]::Zero) {
    $lastError = [System.Runtime.InteropServices.Marshal]::GetLastWin32Error()
    throw "Failed to create Wintun adapter '$name'. Win32Error=$lastError"
  }

  Write-Output "Created adapter: $name"
  try {
    while ($true) {
      Start-Sleep -Seconds 5
    }
  }
  finally {
    [WintunHelperNative]::WintunCloseAdapter($adapter)
  }
}
finally {
  if ($guidBuffer -ne $null -and $guidBuffer -ne [IntPtr]::Zero) {
    [System.Runtime.InteropServices.Marshal]::FreeHGlobal($guidBuffer)
  }
}
