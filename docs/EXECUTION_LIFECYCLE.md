# Execution lifecycle

1. Authorize and fingerprint the target and protected regression corpus. Bind a stable shift ID to one experiment. Refuse ID reuse against different content.
2. Omega journals ordered activities. Persist validated application outputs and a timestamped checkpoint per activity. On restart reuse the same ID and database; Omega replays successful activities. If a database commit preceded journal acknowledgement, return the recorded output instead of repeating work.
3. Persist intent **before** either provider submission. A lost receipt is ambiguous: after the Omega claim expires, route to human review, never silently resubmit. This intentionally sacrifices liveness for at-most-once dispatch on restart. A process still owning a live claim must not be displaced. Read-only local verification can safely re-run.
4. Reproduce a wrong value in a fresh sandbox before authorizing Blue. Reuse the exact case and protected regressions against the recorded replacement. Fail closed on drift. A nonpassing or unavailable Cloud gate cannot produce acceptance.
5. Commit terminal evidence and statistics once. Review is terminal for this experiment; no automatic promotion, re-analysis or retry under a different ID. Preserve the local database for audit and reconciliation. Deleting it destroys replay protection.

Scheduling, distributed recovery and automated reconciliation are future work.
