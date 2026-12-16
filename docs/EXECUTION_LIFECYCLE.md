# Execution lifecycle

1. Authorize and fingerprint the target and protected regression corpus. Bind a stable shift ID to one experiment. Refuse ID reuse against different content.
2. Omega journals ordered activities. Persist validated application outputs and a timestamped checkpoint per activity. On restart reuse the same ID and database; Omega replays successful activities. If a database commit preceded journal acknowledgement, return the recorded output instead of repeating work.
3. Persist intent **before** either provider submission. A lost receipt is ambiguous: after the Omega claim expires, route to human review, never silently resubmit. This intentionally sacrifices liveness for at-most-once dispatch on restart. A process still owning a live claim must not be displaced. Read-only local verification can safely re-run.
4. Reproduce a wrong value in a fresh sandbox before authorizing Blue. Reuse the exact case and protected regressions against the recorded replacement. Fail closed on drift. A nonpassing or unavailable Cloud gate cannot produce acceptance.
5. Commit terminal evidence and statistics once. Review is terminal for this experiment; no automatic promotion, re-analysis or retry under a different ID. Preserve the local database for audit and reconciliation. Deleting it destroys replay protection.

Scheduling, distributed recovery and automated reconciliation are future work.

## Project shifts

`.nemesis/projects.sqlite` holds shift bindings, timestamped insert-once claims and per-stage results, including probes, patches and verification receipts. `.nemesis/project-omega.sqlite` journals result digests for the `project-v1` epoch. Protect both as local sensitive data. The binding covers checkout, committed fingerprint, requirement, image and publication mode. A project activity lease is five minutes. After a lost worker receipt, the claim prevents redelivery; an interrupted remote write can be reconciled only from matching visible state. Never start another ID to bypass a pending claim. A second repair is a separate claimed activity permitted only after a matched failed PR analysis and usable advisory issues. See [candidate analysis](CANDIDATE_ANALYSIS.md).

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
