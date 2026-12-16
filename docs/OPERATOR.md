# Windows operator: hackathon MVP

Use the [three-step quickstart](../README.md#hackathon-mvp-public-checkout-demo). It requires one local Docker Desktop engine, no admin setup, daemon, new accounts, private files or model credentials. **Do not run the private installer for this demo.** It refuses existing accounts, including the previously created `NemesisEvaluator`.

The launcher uses the local `nemesis-testbed-deps:aa67125` dependency image on a trusted engine. On a cache miss it archives only the Dockerfile, `.dockerignore` and npm manifests from the exact public infrastructure commit, not the sibling working tree. It resolves an immutable image ID and checks a disposable worker for isolation and repeatable execution. A missing prerequisite or failed check stops the run; no host fallback. The isolation check's math example is separate from the checkout score.

The public Fastify fixture is four TypeScript modules, one protected regression suite and 16 stateless cases. The scorer runs another network-disabled container and compares status and fields in the controller. Only requests and source enter the scoring guest. All cases share a process and all expectations are public. This is an independent computation, **not confidential custody**, adversarial anti-cheating, a realistic transactional backend or a measure of unseen defects. No private input, draft publication, MCP call or Cloud acceptance is available in this mode. Use [candidate analysis](CANDIDATE_ANALYSIS.md) only for a separately authorized real testbed revision.

`paused` means one trial finished; `solved` means all public checks pass. `budget` stops new work; `human-review` stops on uncertainty. The CLI returns 2 on review or no cumulative improvement; PowerShell reports nonzero exits as errors. Keep the ignored `.nemesis/demo` databases and pending temporary checkout for [recovery](EXECUTION_LIFECYCLE.md#public-demo-recovery). A live claim must expire before replay. Do not switch image or worker mode mid-run.

## Optional private architecture — not part of MVP setup

The code here defines a protocol, installer and verification harness, **not** a private benchmark. No reference, change list, private cases or authoring transcripts belong in either repository. Use this procedure on a dedicated, trusted Windows workstation. The controller account must be distinct from the operator, non-elevated and trusted to handle public code and a short-lived submission capability. Model workers are **not** interactive users of that account. They have no shell or file tools. Never let a runtime worker run arbitrary host commands.

## Before a shift

1. Require a separately controlled Linux Docker engine for the operator account, not a shared Docker Desktop daemon. The engine must be unreachable to controller users and runtime guests. Docker access is privileged: changing user names while using the same engine is not isolation. Do not grant the controller access to the operator's engine, private profile or private filesystem. Keep Docker Desktop host filesystem sharing disabled for private paths. Use a machine policy that prevents the controller from reconfiguring those permissions. If unavailable, stop before authoring. An administrator and either engine owner remain trusted.
2. Install Node 24.12+ or a newer Node with native TypeScript stripping, Windows PowerShell 5.1 x64, Docker Desktop Linux and Tirion. In ordinary controller PowerShell from the Nemesis checkout, capture the controller identity and runtime engine ID (nonsecret):

```powershell
$docker = 'C:\Program Files\Docker\Docker\resources\bin\docker.exe'
[Security.Principal.WindowsIdentity]::GetCurrent().Name
& $docker info --format '{{.ID}}'
```

3. Inspect the committed installer and four operator modules. From an elevated Windows PowerShell in the same checkout, use the two values above. The installer creates a **new** standard local user, not a service administrator. Enter its password only into the secure local prompt; it is never a command argument. The installer refuses existing paths/accounts. If installation is interrupted, inspect the partial setup manually rather than overriding it.

```powershell
$controller = Read-Host 'Ordinary controller DOMAIN\User'
$runtime = Read-Host 'Runtime Docker engine ID'
.\scripts\operator-setup.ps1 -Controller $controller -RuntimeDaemonId $runtime
icacls C:\ProgramData\NemesisOperator\private
icacls C:\ProgramData\NemesisOperator\exchange
```

Only SYSTEM, Administrators and the evaluator should be granted access to `private` and `bin`. `exchange` also grants the controller read/execute. No shared write permission is needed. **As the ordinary controller**, run:

```powershell
.\scripts\check-operator.ps1
$docker = 'C:\Program Files\Docker\Docker\resources\bin\docker.exe'
$env:Path = "$(Split-Path $docker);$env:Path"
& $docker build --pull -t testbed-deps ..\nemesis-testbed
$image = & $docker image inspect testbed-deps --format '{{.Id}}'
node --import tsx scripts/check-isolation.ts $image
```

Require three actual `Access denied` lines and denied directory enumeration, not missing files. The Docker proof uses synthetic canaries only. Separately verify the controller cannot connect to the operator's Docker engine using the operator's documented endpoint. Do not use an elevated shell for that check or probe unrelated endpoints. A different daemon ID is necessary but does not itself establish an access denial.

## Private authoring — operator only

Sign in separately as `.\NemesisEvaluator` with its own profile. Configure an authorized model provider in that account's Tirion with no other MCP, hooks, logging, shell delegation or repository access. Do not use a shared CLI home. Ensure its profile, provider store, Docker state and temporary directories are not readable by the controller. Review provider retention policy before transmitting private data. Use no screen capture or terminal transcript. The private CLI is launched with `--ephemeral --deny-tool '*' --no-subagents --no-memory-auto-save --prompt-permission-mode fail-on-ask`. Only the operator process receives its structured answer. Never run the private process in this chat or a regular agent session.

On the independent operator engine, build the same reviewed, dependency-only image from a directory containing only `Dockerfile`, `.dockerignore`, `package.json` and `package-lock.json` supplied by the operator. Do not copy private files into a build context. The operator commands use the Docker CLI's **default local endpoint with empty config**. If that endpoint resolves to the runtime daemon, startup refuses to proceed. Do not bypass the identity or engine checks.

```powershell
$root = 'C:\ProgramData\NemesisOperator'
$docker = 'C:\Program Files\Docker\Docker\resources\bin\docker.exe'
$env:Path = "$(Split-Path $docker);$env:Path"
$build = Read-Host 'Path to reviewed dependency-only build directory'
& $docker --config "$root\bin" info --format '{{.ID}}'
& $docker --config "$root\bin" build --pull -t operator-deps $build
if ($LASTEXITCODE) { throw 'Image build failed' }
$image = & $docker --config "$root\bin" image inspect operator-deps --format '{{.Id}}'
Set-Location "$root\private"
node "$root\bin\operator.ts" author
if ($LASTEXITCODE) { throw 'No usable private bundle' }
node "$root\bin\operator.ts" verify $image
if ($LASTEXITCODE) { throw 'Private verification incomplete' }
node "$root\bin\operator.ts" stage $image
if ($LASTEXITCODE) { throw 'No reviewed snapshot' }
```

`author` performs one separate, tool-free generation, not an automatic publication. It may fail validation; the operator must review and correct any incomplete private bundle **in private custody**, then rerun `verify` before staging. `verify` typechecks and runs every public test on the reference and combined baseline. Each of 15–20 distinct API scenarios must pass on the reference, fail with the corresponding change alone, fail on the combined baseline and pass when only that change is restored. An execution error is not a mismatch. The operator must additionally review realism, domain distribution, deterministic behavior, and lack of revealing artifacts. The four-way check does not prove absence of every interaction.

`stage` creates only `private\review` with the final baseline `src/`, ordinary `tests/` and `API.md`. Review this directory for secrets, revealing identifiers, private material and unsupported files **before** exporting only approved public files to `benchmark/baseline`. Do not copy `private` itself, grant the controller access, or include intermediate states. Rerun public checks in Docker on the actual export. No merge, promotion or rewrite of `main` is authorized.

## Six-hour local service

In the same operator shell, after verification, start the service before the shift:

```powershell
node "$root\bin\operator.ts" serve $image
```

Keep the operator session running (locked is fine). This foreground process binds only `127.0.0.1:47831`, rotates a 32-byte submission key at startup and refuses a stale key file. It allows 30 minutes of setup before a full six-hour submission window, then 17 minutes for in-flight work to drain before hard shutdown. Ctrl+C stops it early. The authenticated `remainingTime` preflight reports remaining submission milliseconds without spending an evaluation. The client budget is 16 minutes (20 scenarios × 3 Docker calls × 15 seconds plus 60 seconds slack); the operator Omega lease is 17 minutes. Following abnormal termination the operator must verify that no previous instance remains and retire the stale `exchange\session.key` before a new run. No login, manual decryption, approval or credential refresh is required **by this evaluator** per submission. The CLI and Cloud services still require their own working credentials. Do not print the key. This is not a six-hour scheduler.

In the ordinary controller session set `$env:NEMESIS_EVALUATOR = 'operator'` before the first `npm.cmd run project` invocation in the README. Use the same mode when resuming. Never pass this key or a private path to workers. Each request uses a fresh nonce, authenticated canonical snapshot and authenticated response. Only the exact allowlisted baseline source paths are accepted; no dependencies, tests, commands or URLs are accepted from a candidate. Limit: 64 distinct snapshots and 512 authenticated requests per session, one active evaluation. Equal snapshots reuse the aggregate. No feedback is sent back to Red or Blue. The operator launches each scenario with a fresh app in an offline, nonroot, bounded guest without host mounts or Docker logs. The application necessarily sees its API inputs, **not** expected values, test scripts or case metadata. Only a digest, total and passed count leave the service. This is a functional testing oracle, not protection against intentionally fabricated application responses or statistical inference from repeated scores.

Omega claims one evaluation of the final locally verified candidate. Only a complete score for that snapshot and matching independent Cloud evidence can authorize acceptance in operator mode. Timeouts, missing results, lower scores or uncertain dispatches require review or rejection. No silent fallback to another evaluation mode on restart. Without the opt-in, the existing public-only path remains available and is not a private benchmark result.
