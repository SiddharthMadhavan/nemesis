# Phase 1 implementation plan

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
