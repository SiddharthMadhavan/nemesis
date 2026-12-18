# Nemesis

## NEMESIS // Night Shift Control

From this checkout with Node 24.12+ and dependencies installed (`npm.cmd ci --ignore-scripts` on first setup):

```powershell
npm.cmd run dashboard
```

Open **http://127.0.0.1:4173**. This builds and starts the [read-only command centre](docs/NIGHT_SHIFT_CONTROL.md), **not** a shift. Choose a local portfolio snapshot or the labeled synthetic demo. Use Play to replay a completed run across all six stations. Ctrl+C stops only the viewer.

## Adaptive worker teams

In the same [public portfolio environment](docs/PORTFOLIO.md), use a **fresh ID** for an offline, one-pair team rehearsal:

```powershell
.\scripts\mvp.ps1 -Id teams01 -Portfolio -Teams
```

The default caps are two Red and two Blue workers. Set `-RedWorkers 1` through `4` and `-BlueWorkers 1` through `4` independently. Omit `-Teams` and both limits for the original single-worker portfolio. Do not switch modes or limits when resuming. In the viewer, choose **Team demo** for a synthetic example without launching workers. See [manager decisions and budgets](docs/PORTFOLIO.md#team-mode).

## Asynchronous Red and Blue managers

For a **short offline** exercise of the durable producer-consumer queue, use a new ID:

```powershell
.\scripts\mvp.ps1 -Id pipeline-local -Portfolio -Pipeline
```

This selects three Red and three Blue slots. Use `-RedWorkers` and `-BlueWorkers` (1–4) and `-QueueCapacity` (1–16) to adjust the limits. No model calls or overnight run are enabled by this command. [Scheduling, recovery, counters and calibration](docs/PORTFOLIO.md#asynchronous-pipeline).

## Six-hour hackathon portfolio

Use ordinary Windows PowerShell, Node 24.12+, Git for Windows, the existing sibling testbed and local Linux Docker Desktop. Use a **new ID** for a shift, not a rehearsal ID. The following commands authorize public model traffic and may incur charges; omit `-Tirion` for deterministic offline workers.

```powershell
# First checkout, one trial per policy
.\scripts\mvp.ps1 -Id practice01 -Portfolio -Tirion
# Autonomous portfolio; use this exact same command to resume
.\scripts\mvp.ps1 -Id night01 -Portfolio -Tirion -Shift
```

New `-Portfolio -Shift` runs select the [128-scenario commerce benchmark](docs/COMMERCE.md). The default attempt ceiling is 320 total; set an even `-MaxAttempts` explicitly for a different approved ceiling. Use `-Legacy` when resuming a four-policy shift. For a short **offline** two-by-two calibration use `-Portfolio -Teams -Calibration` without `-Shift` or `-Tirion` and a fresh ID. [Calibration and recovery](docs/PORTFOLIO.md#held-out-calibration). Keep the computer awake. It runs for **up to** six hours by default (`-Hours 1` through `-Hours 8` for portfolio shifts), stops when the catalogue is exhausted, and never loops over solved tasks to fill time. See [eight-hour operation, interruption drill and evidence export](docs/PORTFOLIO.md#eight-hour-operation-and-continuity). Read [the run contract and dashboard fields](docs/PORTFOLIO.md) and [rehearsal evidence](docs/HANDOVER.md) before starting. No automatic PRs or Cloud acceptance.

## Hackathon MVP: public checkout demo

1. Start Docker Desktop in Linux mode. Use ordinary Windows PowerShell in this checkout, with Node 24.12+ and npm, Git for Windows and the sibling `..\nemesis-testbed` checkout containing `aa67125`. Use the default local engine, not an operator shell.
2. Run `.\scripts\mvp.ps1 -Id demo01` for one offline trial. The launcher installs missing tools from the lockfile, builds or reuses the public dependency image, checks isolation, then runs Red, Blue and an independent API comparison. A cold install/build requires registry access; candidate code runs without networking.
3. For an autonomous run, use `.\scripts\mvp.ps1 -Id demo01 -Shift` and leave the machine awake. The same command resumes after interruption. It keeps the first deadline, not another six hours. You may start directly with this command instead of step 2.

The summary reports **public checks passed**, strategy history and `cloud: not-submitted`. Offline Red generates Vitest probes from known failing cases; Blue searches small edits. To use configured Tirion models instead, add `-Tirion` from the first invocation with a fresh ID. That authorizes sending the synthetic public sources, tests and prompts to your providers and may incur charges. Neither mode publishes a branch or accepts a patch.

This is a separate Fastify fixture, **not** the private testbed. All 16 cases are visible and guide selection. Overfitting is possible; a perfect score is neither hidden-test evidence nor a SonarQube gate. See [scope, recovery and limits](docs/OPERATOR.md) and [measured results](docs/HANDOVER.md).

## Phase 2: bounded TypeScript projects

Read [the handover](docs/HANDOVER.md), [adapter and image contract](docs/TARGET_ADAPTER.md), [hosted SonarQube setup](docs/TOOL_INTEGRATION.md#phase-2-hosted-sonarqube) and [candidate policy](docs/CANDIDATE_ANALYSIS.md) before running. This is **not yet a live-verified benchmark**. The separate [testbed specification](docs/TESTBED_SPEC.md) is public; private evaluation material does not belong here.

```powershell
npm.cmd ci --ignore-scripts
npm.cmd run typecheck
npm.cmd run coverage
# After reviewing and authorizing every public input and the pinned local Linux image:
npm.cmd run project -- --authorize-source $absoluteCheckout $approvedSha $shiftId $imageDigest 'Public business invariant'
```

The last command transmits reviewed public source, tests and the requirement to Tirion models. Use nonsecret inputs only. It does not publish by default. No Docker means no executable project proof and no host fallback. Only after authorizing external writes to `SiddharthMadhavan/nemesis-testbed`, append `--publish-draft` **on the first invocation** with a repository-scoped `GITHUB_TOKEN` injected by the operator. This can create up to two unmerged drafts targeting `main`. Use `SONAR_TOKEN` for independent REST reads when needed; `SONARQUBE_TOKEN` is separate Blue MCP authentication. Never put tokens in arguments. Exit 0 means accepted evidence, 2 human review, 1 rejection or execution error. Reuse the same inputs, shift ID and local databases on restart.

### Independent evaluation

See the [Windows operator runbook](docs/OPERATOR.md) before creating any private data. The dedicated local operator runs a reviewed copy of the evaluator outside both checkouts. The controller opts into independent scoring by setting `$env:NEMESIS_EVALUATOR = 'operator'` before starting the shift. This mode cannot be removed on restart. It requires a signed aggregate for the complete final source snapshot as well as the existing public checks and revision-specific Cloud gate. Lower scores or missing evidence cannot pass. The evaluator never sends private cases or expected results to the repair workers.

For a live worker-boundary check, build the public dependency image and run `node --import tsx scripts/check-isolation.ts <image-ID>`; [recorded checks](docs/TARGET_ADAPTER.md) distinguish real Docker evidence from synthetic HTTP service tests. No private benchmark is included in this repository.

## Phase 1: one bounded shift

Start with [the implementation plan](docs/IMPLEMENTATION_PLAN.md), [live runbook and limitations](docs/BENCHMARKING.md), and [tool/authentication notes](docs/TOOL_INTEGRATION.md). The new entry point is `npm run smoke -- demo-01`, **not** `npm start`. It calls real models through headless Tirion and can incur provider charges. No Vortex, auto-merge or target writes. A local pass with no matching SonarQube Cloud result is `human-review`, not acceptance.

- [Scope](docs/PROJECT_SCOPE.md) · [architecture](docs/SYSTEM_ARCHITECTURE.md) · [agent contracts](docs/AGENT_SPECIFICATION.md)
- [Lifecycle and recovery](docs/EXECUTION_LIFECYCLE.md) · [strategy](docs/STRATEGY_ENGINE.md) · [rewards](docs/REWARD_FUNCTIONS.md)

## Original Echo scaffold (not the live smoke)

Generated by `omega init`.

Run it: `npm install && omega dev` (`omega dev` opens Studio in your browser, or prints a link to open).

## Install

```bash
npm install
```



## Run

```bash
npm install
npm start
npm run typecheck
omega validate --spec omega.agent.json --json
omega workflow validate omega.workflow.json --json
```

`omega run` executes the spec against the declarations in `omega.capabilities.json`; `npm start`
runs the same agent through the SDK with the real implementations in `tools.ts`. Replace a stub in
`tools.ts` and delete its entry from `omega.capabilities.json` to move a capability from declared
to implemented.

Model id: `echo`.

## What Was Created

- `omega.agent.json`: portable agent spec for `nemesis`.
- `omega.capabilities.json`: declares the tools and skills the spec references, so `omega run` can execute this project. The tools are stubs; they return a receipt marked `stubbed` and never do real work.
- `omega.workflow.json`: executable workflow graph.
- `omega.blueprint.json`: visual Builder graph.
- `omega.eval.json`: first deterministic eval suite.
- `omega.simulation.json`: first operator rehearsal.
- `.omega/first-run.json`: generated first-run proof posture for the model credential and the sandbox.
- `.omega/first-run-evidence.json`: local evidence packet for credential availability and trace/eval/simulation/release receipt refs.
- `.omega/framework/nemesis/omega.framework.json`: portable framework bundle with release command plan.
- `quickstart.ts`: runnable local app entrypoint.
- `tools.ts`: generated tool stubs with evidence and approval annotations.
- `skills.ts`: generated skill manifests for every skill the spec declares.
- `scripts/check-scaffold.ts`: release guard that fails while generated tool stubs remain.

The scaffold is generated from the brief, so tools, skills, memory policy, approval flow, sandbox posture, tool contracts, and first proof cases are already shaped around the intended job.

## Release

Needed only before you deploy, not to try the agent. Check what is still missing:

```bash
omega first-run status --json
omega framework check .omega/framework/nemesis/omega.framework.json --json
omega framework commands .omega/framework/nemesis/omega.framework.json --script
```

After a workflow run, an eval and a simulation, record their ids. Replace `trace_id`, `eval_id`, `simulation_id` and `release_id` with yours; never pass a credential as an id:

```bash
omega first-run evidence --workflow-run trace_id --eval-result eval_id --simulation-result simulation_id --release release_id --json
```

`omega first-run status` lists each deploy check and what is still missing.

## First Run Posture

Score: 71%

- Model Credential: ready. Set the model secret before switching from the echo model to a hosted one.
- Sandbox Posture: blocked. Fix: install Docker and re-run omega init (without --sandbox local), which then writes a docker sandbox, or opt in to full network by setting "network": "full" in omega.agent.json.
- Trace Path: ready. Run the workflow with streaming enabled and keep the emitted run id for review.
- Proof Gates: ready. Run eval, simulation, and workflow checks before release promotion.
- Release Packet: needs_review. Create a development release only after first-run evidence is captured and .omega/framework/nemesis/omega.framework.json passes.

## Sandbox

`omega dev` and `omega run` work now. Only the agent's shell commands can't run on this host.

One cause and one fix for each sandbox, safest first for this host. A fix that re-runs `omega init` needs `--force`, which rewrites the generated files, so commit or copy your edits first. Run it in this folder.

- **none**: the agent gets no shell commands at all. Fix: re-run `omega init --sandbox none --force`.
- **remote** (E2B or Daytona): runs the agent's shell commands in a remote sandbox from that provider, with full network; the agent's commands and the files they touch go to that provider. It needs an API key. Fix: in the shell you run `omega` from, read the key with the input hidden (paste it at the prompt and press Enter), then check it is set without showing it. In bash, type `read -rsp 'E2B_API_KEY: ' E2B_API_KEY && export E2B_API_KEY`, then `[ -n "$E2B_API_KEY" ] && echo 'E2B_API_KEY is set' || echo 'E2B_API_KEY is not set'`. In zsh, type `read -rs E2B_API_KEY'?E2B_API_KEY: ' && export E2B_API_KEY`, then `[ -n "$E2B_API_KEY" ] && echo 'E2B_API_KEY is set' || echo 'E2B_API_KEY is not set'`. In fish, type `read -s -x -P 'E2B_API_KEY: ' E2B_API_KEY`, then `test -n "$E2B_API_KEY"; and echo 'E2B_API_KEY is set'; or echo 'E2B_API_KEY is not set'`. In PowerShell 7.1 or later, type `$env:E2B_API_KEY = Read-Host -MaskInput -Prompt 'E2B_API_KEY'`, then `if ($env:E2B_API_KEY) { 'E2B_API_KEY is set' } else { 'E2B_API_KEY is not set' }`. In other shells, set and export the variable using your shell's hidden-input prompt. Keep the key off the command line. Then re-run `omega init --sandbox remote --sandbox-provider e2b --force`.
- **docker**: Docker is not installed. Fix: install Docker, then re-run `omega init --force`.
- **local, full network**: no isolation on this host: the agent's shell commands run as you, can read and change your files and reach any host. The sandbox asks no approval before a command runs; it checks only the `commandAllowlist` in `omega.agent.json`, and an interpreter on that list, such as `node`, can run any code you can. Fix: set `"network": "full"` in `omega.agent.json`. No re-run.
- **local** (what `omega init` wrote): no network confinement mechanism on Windows. Fix: none on this host; pick another sandbox above.

<details><summary>The full line omega init wrote</summary>

Sandbox: local, network none cannot be enforced on this host (no network confinement mechanism on Windows), so its shell commands will be refused. Fix: install Docker and re-run omega init (without --sandbox local), which then writes a docker sandbox, or opt in to full network by setting "network": "full" in omega.agent.json

</details>

## Lifecycle Workplan

- Create: ready. Spec and workflow validate without blocking first-run issues
- Connect: needs_review. Credentials, sandbox, and capability authority are reviewable
- Prove: ready. Proof receipts exist or carry reviewed disposition
- Operate: ready. Workflow/run trace receipt exists
- Learn: ready. Learning signals remain supervised or explicitly disabled
- Ship: needs_review. Development release record exists and production promotion remains gated
