# Run this reviewed installer once in elevated Windows PowerShell 5.1, never from a runtime worker.
[CmdletBinding()]
param([Parameter(Mandatory)][string]$Controller, [Parameter(Mandatory)][ValidatePattern('^[a-zA-Z0-9:-]{10,128}$')][string]$RuntimeDaemonId)
$ErrorActionPreference = 'Stop'
$root = 'C:\ProgramData\NemesisOperator'
$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$admin = [Security.Principal.WindowsPrincipal]::new($identity)
if (!$admin.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw 'Requires an administrator' }
if (Test-Path -LiteralPath $root) { throw 'Refusing to overwrite existing installation' }
$client = [Security.Principal.NTAccount]::new($Controller).Translate([Security.Principal.SecurityIdentifier])
if (Get-LocalUser -Name NemesisEvaluator -ErrorAction SilentlyContinue) { throw 'Account already exists; review it separately' }
$password = Read-Host 'New local operator password' -AsSecureString
try { $user = New-LocalUser -Name NemesisEvaluator -Password $password -Description 'Isolated reliability evaluator' }
finally { $password.Dispose() }
$operator = $user.SID
if ($client -eq $operator) { throw 'Distinct identities required' }
Add-LocalGroupMember -SID ([Security.Principal.SecurityIdentifier]::new('S-1-5-32-545')) -Member $user

function Protect-Directory([string]$Path, [string]$OperatorRights, [string]$ClientRights) {
  $acl = [Security.AccessControl.DirectorySecurity]::new()
  $acl.SetAccessRuleProtection($true,$false)
  $rules = @{'S-1-5-18'='FullControl'; 'S-1-5-32-544'='FullControl'; $operator.Value=$OperatorRights}
  if ($ClientRights) { $rules.Add($client.Value,$ClientRights) }
  foreach ($entry in $rules.GetEnumerator()) {
    $sid = [Security.Principal.SecurityIdentifier]::new($entry.Key)
    $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($sid,$entry.Value,'ContainerInherit,ObjectInherit','None','Allow'))
  }
  $info = [IO.Directory]::CreateDirectory($Path,$acl)
  if ($info.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Unexpected reparse point' }
  if (!$info.GetAccessControl().AreAccessRulesProtected) { throw 'Unprotected directory' }
}
Protect-Directory $root 'ReadAndExecute' 'ReadAndExecute'
Protect-Directory "$root\private" 'Modify' ''
Protect-Directory "$root\exchange" 'Modify' 'ReadAndExecute'
Protect-Directory "$root\bin" 'ReadAndExecute' ''
foreach ($name in 'operator.ts','evaluation.ts','benchmark.ts','blackbox.ts') {
  $from = Join-Path $PSScriptRoot "..\src\$name"
  Copy-Item -LiteralPath $from -Destination "$root\bin\$name"
  if ((Get-FileHash $from).Hash -ne (Get-FileHash "$root\bin\$name").Hash) { throw 'Install mismatch' }
}
Set-Content -LiteralPath "$root\bin\package.json" -Value '{"type":"module"}' -Encoding Ascii
Set-Content -LiteralPath "$root\bin\runtime.id" -Value $RuntimeDaemonId -Encoding Ascii
Set-Content -LiteralPath "$root\bin\operator.sid" -Value $operator.Value -Encoding Ascii
foreach ($file in 'oracle.canary','credential.canary','authoring.canary') {
  Set-Content -LiteralPath "$root\private\$file" -Value 'synthetic only' -Encoding Ascii
}
Write-Output 'Operator installed. Run the denial checks in the controller session before authoring.'
