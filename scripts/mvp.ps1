# Run from ordinary Windows PowerShell. Only -Tirion authorizes model calls on this public fixture.
[CmdletBinding()]
param(
  [ValidatePattern('^[a-zA-Z0-9][a-zA-Z0-9_-]{0,39}$')][string]$Id = 'demo',
  [switch]$Tirion,
  [switch]$Portfolio,
  [switch]$Teams,
  [ValidateRange(1,4)][int]$RedWorkers = 2,
  [ValidateRange(1,4)][int]$BlueWorkers = 2,
  [switch]$Calibration,
  [switch]$Pipeline,
  [ValidateRange(1,16)][int]$QueueCapacity,
  [switch]$Legacy,
  [ValidateRange(2,20000)][int]$MaxAttempts,
  [ValidatePattern('^[1-8]$')][string]$Hours,
  [switch]$Shift
)
$ErrorActionPreference = 'Stop'
if ($PSBoundParameters.ContainsKey('Hours') -and (!$Portfolio -or !$Shift)) { throw '-Hours requires -Portfolio -Shift' }
$hasLimit = $PSBoundParameters.ContainsKey('MaxAttempts')
$hasCapacity = $PSBoundParameters.ContainsKey('QueueCapacity')
if ($hasCapacity -and !$Pipeline) { throw '-QueueCapacity requires -Pipeline' }
if ($Pipeline) {
  if (!$Portfolio -or $Legacy -or $Calibration) { throw 'Use -Portfolio -Pipeline without -Legacy or -Calibration' }
  $Teams = $true
  if (!$PSBoundParameters.ContainsKey('RedWorkers')) { $RedWorkers = 3 }
  if (!$PSBoundParameters.ContainsKey('BlueWorkers')) { $BlueWorkers = 3 }
  if (!$hasCapacity) { $QueueCapacity = 2 * $BlueWorkers }
}
if ($hasLimit -and (!$Portfolio -or $MaxAttempts % 2)) { throw 'Use an even -MaxAttempts with -Portfolio' }
if ($Legacy -and (!$Portfolio -or !$Shift)) { throw '-Legacy requires -Portfolio -Shift' }
if ($Calibration -and (!$Portfolio -or !$Teams -or $Shift -or $RedWorkers -ne 2 -or $BlueWorkers -ne 2 -or $hasLimit)) {
  throw 'Use -Portfolio -Teams -Calibration without -Shift or -MaxAttempts; both worker limits must be 2'
}
if ($Teams -and !$Portfolio) { throw '-Teams requires -Portfolio' }
if (!$Teams -and ($PSBoundParameters.ContainsKey('RedWorkers') -or $PSBoundParameters.ContainsKey('BlueWorkers'))) {
  throw 'Worker limits require -Teams'
}
$root = Split-Path $PSScriptRoot
$testbed = Join-Path (Split-Path $root) 'nemesis-testbed'
$docker = Join-Path $env:ProgramFiles 'Docker\Docker\resources\bin\docker.exe'
$git = Join-Path $env:ProgramFiles 'Git\cmd\git.exe'
$previousDocker = $env:NEMESIS_DOCKER_BIN
$mode = if ($Tirion) { 'tirion' } else { 'offline' }
$budget = if ($Calibration) { 'calibrate' } elseif ($Legacy) { 'legacy' } elseif ($Shift) { 'shift' } else { 'once' }
function Check([string]$Operation) {
  if ($LASTEXITCODE -ne 0) { throw "$Operation failed (exit $LASTEXITCODE)" }
}
Push-Location $root
try {
  if ($env:NEMESIS_EVALUATOR) { throw 'Use a fresh, non-operator shell for the public demo' }
  if ($env:DOCKER_HOST -or $env:DOCKER_CONTEXT) { throw 'Use local Docker Desktop without endpoint overrides' }
  $env:NEMESIS_DOCKER_BIN = $docker
  if (!(Test-Path -LiteralPath 'node_modules\tsx\package.json') -or !(Test-Path -LiteralPath 'node_modules\@future-agi\omega-core\package.json')) {
    npm.cmd ci --ignore-scripts --no-audit --no-fund
    Check 'Install'
  }
  $endpoint = & $docker context inspect --format '{{.Endpoints.docker.Host}}'
  Check 'Docker context'
  if ($endpoint -notin 'npipe:////./pipe/docker_engine','npipe:////./pipe/dockerDesktopLinuxEngine') { throw 'Expected local Docker Desktop' }
  $os = & $docker version --format '{{.Server.Os}}'
  Check 'Docker Desktop'
  if ($os -ne 'linux') { throw 'Select Linux containers in Docker Desktop' }
  $tag = 'nemesis-testbed-deps:aa67125'
  $image = & $docker image ls --no-trunc --quiet $tag
  Check 'Local image lookup'
  if (!$image) {
    # Only the four reviewed public files, never the working tree or evaluator directory.
    $scratch = Join-Path $env:TEMP ('nemesis-build-' + [guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Path $scratch | Out-Null
    try {
      & $git -C $testbed archive --format=zip "--output=$scratch\deps.zip" aa67125324247f896ed9d2fbbf76469fa1a529a2 -- Dockerfile .dockerignore package.json package-lock.json
      Check 'Public dependency snapshot'
      Expand-Archive -LiteralPath "$scratch\deps.zip" -DestinationPath "$scratch\context"
      & $docker build --tag $tag "$scratch\context"
      Check 'Dependency image build'
    } finally { Remove-Item -LiteralPath $scratch -Recurse -Force }
  }
  $image = & $docker image inspect $tag --format '{{.Id}}'
  Check 'Immutable image resolution'
  if ($image -notmatch '^sha256:[0-9a-f]{64}$') { throw 'Expected immutable local image' }
  node --import tsx scripts/check-isolation.ts $image
  Check 'Guest isolation'
  if ($Portfolio) {
    $teamArgs = @()
    if ($Teams) { $teamArgs = @('teams', $RedWorkers, $BlueWorkers) }
    if ($Pipeline) { $teamArgs += @('pipeline', $QueueCapacity) }
    if ($hasLimit) { $teamArgs += @('attempts', $MaxAttempts) }
    if ($Hours) { $teamArgs += @('hours', $Hours) }
    node --import tsx scripts/portfolio.ts $Id $image $mode $budget @teamArgs
  } else {
    node --import tsx scripts/demo.ts $Id $image $mode $budget
  }
  Check 'Public shift (exit 2 means no verified gain, incomplete live rehearsal or review required)'
} finally {
  $env:NEMESIS_DOCKER_BIN = $previousDocker
  Pop-Location
}
