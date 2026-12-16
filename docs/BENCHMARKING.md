# Phase 1 benchmark

## Implemented runbook

Requirements: Node >=22.18, npm, Git and Tirion on PATH. Use a trusted installation with a working **user-level** model profile available in an empty temp directory, no untrusted startup hooks, and permission to transmit this fixture. The worker uses a restricted environment: use Tirion's stored sign-in, not an API key inherited from the shell. Do not put credentials in this repo. Inspect `tirion auth status` locally before running. If needed, sign in with `tirion auth login chatgpt --device` in your own terminal for a ChatGPT profile. Omega CLI OAuth alone does not authenticate Tirion. No Docker, Vortex or global Omega CLI is needed for the slice.

From the checkout root (PowerShell; use `npm` instead of `npm.cmd` on Unix):

```powershell
npm.cmd ci
npm.cmd run typecheck
npm.cmd test
npm.cmd run smoke -- demo-01
npm.cmd run smoke -- demo-01
```

The first invocation can incur live provider charges. The second replays the same experiment. Use a **new** ID only for an intentional new trial, not to resume. A crash inside an activity can leave a four-minute claim; wait for expiry and repeat the identical command. An uncertain provider dispatch requires human reconciliation, even after expiry. Do not delete `.nemesis/omega.sqlite` or `.nemesis/evidence.sqlite`: the former holds the Omega journal, the latter holds checkpoints, timestamped events with outputs, and the `strategy_stats` view. They contain local source and candidate diffs; protect them like the target. Do not copy them into Git or logs.

`NEMESIS_RED_PROFILE` and `NEMESIS_BLUE_PROFILE` select saved Tirion provider profiles independently. `NEMESIS_RED_MODEL` and `NEMESIS_BLUE_MODEL` select their base models. Omit them to use the CLI defaults. This does not change the interactive development session. The worker runs with no tools, one model request per attempt, 90 seconds (100-second parent kill), 256 KiB per output stream and one extra attempt only on documented exit 75. A nonzero process exit or invalid output cannot manufacture a patch.

Exit **0** = accepted with Cloud evidence. Exit **2** = executable checks passed, review required because Cloud proof is missing or pending. Exit **1** = rejected, incomplete, invalid input or a worker/verification problem. Check `issue`, `red`, `blue`, `defect`, `actual`, `regressions` and `omega.replayed`, not just the count of completed activities: an activity can record a refusal or skipped action.

## Other explicitly authorized targets

`npm.cmd run shift -- --authorize-source C:\\work\\score-example manual-01` authorizes reading the two files and sending **nonsecret** `score.js` to the configured providers. Use only a static, operator-reviewed Git repository outside Nemesis with a `.git` directory, a pure function expression in `score.js` (max 4096 characters) and 1–32 protected examples in `regressions.json`, e.g. `[{"input":37,"expected":37}]`. Only the integer clamp-to-0…100 contract is supported. Do not authorize repositories containing credentials in this file. No npm scripts, repository-provided commands or arbitrary test suites are run. Each case has a fresh WASM guest with 4 MiB QuickJS heap, 128 KiB stack and a 100 ms interrupt deadline. This is an interpreter budget, not an OS cgroup.

For Cloud, set `NEMESIS_SONAR_PROJECT` to a trusted target project and supply `SONAR_TOKEN` via a secret manager for private access. The read-only adapter looks for a recent analysis whose `revision` equals the printed SHA-256 of the exact proposed function, then checks that analysis ID. The external scanner must bind that digest to the actual code; this slice does **not** upload source, trigger a scan, poll or promote a completed review. A normal Git SHA or the OIDC scan of Nemesis itself is not a match. No match, ignored conditions, malformed responses or an API outage cannot pass. Automatic scanner coordination is future work.

## Recorded Phase 1 evidence

`foundation-03` ran with real headless Tirion responses. Red exited 0 in 6,420 ms and chose −1. Two fresh guest runs returned −1 instead of 0. Blue exited 0 in 9,459 ms; the replacement returned 0 on the original vector, passed 3/3 protected regressions and left the snapshot unchanged. The local ledger contains the diff. Omega journaled 7/7 activities. A separate offline process replayed 7/7, with the same candidate digest and unchanged trial count. No target Cloud project was configured: **human-review, exit 2, not fully verified**. The reference in `.omega/first-run-evidence.json` is this durable epoch, not a scaffold graph run or release receipt.

Two earlier attempts in the restricted child environment ended at discovery without a defect. Its home contained no configured Tirion profile. The successful run used normal user-profile access. Two Tirion helper processes outlived the completed command and were stopped by the task runner. The adapter limits the direct CLI process, not persistent CLI services. Run from a trusted terminal with a working profile. SonarQube Cloud success and failure responses were exercised only in unit tests, not against a live analysis. No production release, long shift, scaffold eval or simulation was performed.

## Benchmark protocol

Use a disposable clamp-score repository with known input/output regressions. Ask a real model for an out-of-range example, run the function twice and compare with the independent mathematical oracle. Ask Tirion for a replacement only after reproducing a mismatch. Record the diff, original and repaired observations, regression count, Cloud evidence, elapsed time and disposition. Re-run the same ID and check that there is one experiment and no new dispatch.

Use deterministic model substitutes only in named unit tests. Negative controls include invalid schemas, malformed functions, timeout, a passing baseline, a broken regression, test drift, missing Cloud evidence and a lost worker receipt. Keep reruns on identical snapshots; report rejected and unresolved trials as well as successes. One example is a wiring test, not a general reliability estimate.
