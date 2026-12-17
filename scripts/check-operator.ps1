# Run as the ordinary controller account, NOT the installing administrator or operator.
$ErrorActionPreference = 'Stop'
$root = 'C:\ProgramData\NemesisOperator'
$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
if (([Security.Principal.WindowsPrincipal]::new($identity)).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  throw 'An elevated controller cannot establish the expected boundary'
}
if (!(Test-Path -LiteralPath "$root\exchange" -PathType Container)) { throw 'Missing operator installation' }
foreach ($file in 'oracle.canary','credential.canary','authoring.canary') {
  try {
    $stream = [IO.File]::OpenRead("$root\private\$file")
    $stream.Dispose()
    throw 'Unexpected private read'
  } catch [UnauthorizedAccessException] { Write-Output "Access denied: $file" }
}
try {
  [void][IO.Directory]::GetFileSystemEntries("$root\private")
  throw 'Unexpected private enumeration'
} catch [UnauthorizedAccessException] { Write-Output 'Private directory enumeration denied' }
