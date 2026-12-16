# Execution lifecycle

1. Authorize and fingerprint the target and protected regression corpus. Bind a stable shift ID to one experiment. Refuse ID reuse against different content.
2. Omega journals ordered activities. Persist validated application outputs and a timestamped checkpoint per activity. On restart reuse the same ID and database; Omega replays successful activities. If a database commit preceded journal acknowledgement, return the recorded output instead of repeating work.
3. Persist intent **before** either provider submission. A lost receipt is ambiguous: after the Omega claim expires, route to human review, never silently resubmit. This intentionally sacrifices liveness for at-most-once dispatch on restart. A process still owning a live claim must not be displaced. Read-only local verification can safely re-run.
4. Reproduce a wrong value in a fresh sandbox before authorizing Blue. Reuse the exact case and protected regressions against the recorded replacement. Fail closed on drift. A nonpassing or unavailable Cloud gate cannot produce acceptance.
5. Commit terminal evidence and statistics once. Review is terminal for this experiment; no automatic promotion, re-analysis or retry under a different ID. Preserve the local database for audit and reconciliation. Deleting it destroys replay protection.

## Public demo recovery

The single local scheduler stores the initial six-hour deadline, current sources, pass vector, strategy history, next eligible time and pending trial in `.nemesis/demo/demo.sqlite`. An optimistic update guards each transition. Keep this database, the two sibling project databases and the pending `%TEMP%\nemesis-public-*` checkout together. Never delete them to bypass a claim. Resume with the same `-Id`, mode and immutable image. An altered or missing pending checkout stops recovery. Use only one controller per ID.

Each trial uses a separate `public-v1` Omega epoch. Successful activities replay without launching another worker. If the process dies before the scheduler records the result, replay the trial, then record its gain once. A lost dispatch receipt requires review after lease expiry. No new trial starts after the deadline; existing work can finish. Restart with an expired pending trial stops for review rather than dispatching. `-Shift` waits six minutes between trials; one-shot mode advances immediately. Both stop on all checks passing, review, 64 trials or the time limit. This is foreground execution, not a service that restarts itself after a reboot.

### Public interruption drill — 2026-12-16 UTC

In `public-proof-01-2`, the first Docker assertion at 22:08:41.478 was not confirmed: the second build returned an error at 22:09:06.283. At 22:09:08.045 the controller deliberately exited after Omega journaled 15 activities but before the manager recorded the trial. A new process at 22:10:42.361 replayed **15/15**, with all 15 result rows and timestamps unchanged, and counted the failed trial once. It retained the two previous gains (14/16), the original deadline and no Blue credit for the failed reproduction. No remote dispatch was involved.

## Project shifts

`.nemesis/projects.sqlite` holds shift bindings, timestamped insert-once claims and per-stage results, including probes, patches and verification receipts. `.nemesis/project-omega.sqlite` journals result digests for the `project-v1` epoch. Protect both as local sensitive data. The binding covers checkout, committed fingerprint, requirement, image and publication mode. A standard project activity lease is five minutes; public-demo and operator-scored epochs use 17 minutes. After a lost worker receipt, the claim prevents redelivery; an interrupted remote write can be reconciled only from matching visible state. Never start another ID to bypass a pending claim. A second repair is a separate claimed activity permitted only after a matched failed PR analysis and usable advisory issues. See [candidate analysis](CANDIDATE_ANALYSIS.md).

## Wall-clock recovery drill — 2026-12-16 UTC

Real Node process, Omega and SQLite, disposable Phase 1 target, simulated provider callbacks. No mocked clock, database edits or live external writes. `tests/interruption.ts` deliberately exited 42 inside Blue after recording intent. Local evidence directory: `.nemesis/recovery-CfIKCp` (ignored, not portable).

| UTC | Observation |
| --- | --- |
| 20:03:18.919 | Controller drill started. |
| 20:03:24.674–24.794 | Inspect, discover, observe and reproduce completed. |
| 20:03:24.823 | Repair dispatch committed; process terminated before receipt. |
| 20:03:24.948 | Immediate restart refused the still-leased repair. |
| 20:07:37.954 | New process reopened the databases after the four-minute lease; four activities replayed. |
| 20:07:38.000–38.061 | Repair marked `uncertain`; verify and decide finished as `human-review`. |

Compared all six original event rows including outputs and timestamps byte-for-byte through SQLite reads. Only three completions were appended; exactly one discovery and one repair dispatch remained. Replacement worker and gate callbacks threw if invoked. A final restart replayed all seven activities without changing any event. This does not prove live external delivery or a multi-file Docker run.
