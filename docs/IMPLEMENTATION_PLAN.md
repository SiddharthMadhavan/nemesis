# Implementation plan

## Hackathon scope

The [public demonstration](../README.md#hackathon-mvp-public-checkout-demo) takes priority over private provisioning. Reuse the project adapter, supervised workers, Docker and Omega. Only the synthetic checkout demo adds a six-hour local scheduler and [adaptive selection](STRATEGY_ENGINE.md). Keep all inputs public, scoring separate from repair, and no publication path. A shared engine and two Windows accounts do not establish private custody. Defer private authoring until the stronger boundary below is independently verified.

## Phase 2: realistic target integration

Preserve QuickJS, the score contracts and Phase 1 journal. Add a separate typed snapshot, Vitest probe, canonical replacement set and immutable Docker image contract rather than a universal runner. Use supervised, schema-bound Tirion workers and the same Omega activity pattern, with a separate project journal. First reproduce a stable assertion twice; then require a fresh isolated build, public suite and identical probe for each candidate.

Publish only explicitly authorized draft PRs against the reviewed testbed main revision. Bind the independent REST decision to patch, head, Actions run and PR analysis. Per the [December 16 maintainer clarification](https://github.com/tirioncode/tirion/discussions/4), a dedicated read-only User MCP server can advise Blue on Free; it is not a gate or a dependency of Phase 1. Do not use Vortex. Bound feedback to one follow-up. No scheduling or adaptive optimization for real candidate publication, no UI or merge automation.

The [dedicated Windows operator](OPERATOR.md) stages an independently authored public baseline only after the reference and baseline both pass public tests and each private scenario passes a four-way differential check. An opt-in final Omega activity authenticates the complete candidate and records only a digest and aggregate, never training feedback. Real synthetic Docker checks passed. Outstanding proof requires verified Windows account separation, an [independently authored public baseline](TESTBED_SPEC.md), unattended MCP calls and actual PR-specific Cloud evidence. See [handover](HANDOVER.md) and [recovery](EXECUTION_LIFECYCLE.md). The historical Phase 1 plan below is not current publication policy.

## Phase 1 implementation plan

## Findings before implementation

The checkout starts at `7881605` with OIDC SonarQube CI, a generated Echo app, stub tools, no test script and no Phase 1 runtime. Node 25.8.2, npm 11.11.1, TypeScript 5.9.3 and Omega CLI/core/sdk/memory 1.4.2 are present. Baseline typecheck passes. Use Node >=22.18 for Omega and native SQLite. Keep the generated proof and release path separate; a demo is not a release.

Blockers: no Docker on PATH; `.omega/first-run.json` explicitly rejects local network isolation here. No runtime API key was visible and the child shell reported only default Tirion settings. This session's OpenAI Codex route is not a transferable SDK credential. CI analyses of Nemesis cannot prove a different candidate was scanned. Never resolve any of these by relaxing policy.

## Milestones and exit criteria

1. Document authority, narrow fixture contract, recovery and evidence. Keep `.github/workflows/build.yml` unchanged.
2. Add runtime schemas, strict TypeScript and Node tests. Reject unknown fields, invalid inputs and forged verdicts.
3. Use SQLite transactions for step outputs, pending work, timestamps, external-call claims and experiment totals. Reopen the database in tests.
4. Execute a single pure JS function in resource-limited QuickJS/WASM, never host Node. Compare numerical behavior outside the guest. Prove traps, broken tests, scope violations and missing quality evidence cannot pass.
5. Invoke Tirion headlessly with no tools in a scratch directory. Validate its proposed replacement; never grant write access to a checkout. Bound retries, output and time.
6. Drive the stages with Omega durable activities and its SQLite journal. Exercise replay, including interruption between a provider call and its receipt. Add a live-only disposable smoke command; record separately what actually ran.

Use focused conventional commits after typecheck and relevant tests. No push, release, scheduler, bandit, UI or GitHub automation in this phase. See [benchmarking](BENCHMARKING.md) for the runbook and evidence status.
