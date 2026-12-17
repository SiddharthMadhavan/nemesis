# NEMESIS // Night Shift Control

## Interface plan

Keep the run selector, source mode and playback transport above a six-position command rail. All instruments share one run and one time cursor. Use a near-black CRT surface, orange clipped rails and local condensed/mono type. Red marks discovery, cyan repair, green verified local gains. Integrate a rotating SVG wireframe world, orbital paths and two original unit insignia into the command plot. Motion is decorative, never a heartbeat. Collapse the grid for narrow screens and respect reduced motion.

| Station | Operator question | Instruments |
| --- | --- | --- |
| Night Shift Control | What changed, and how much time remains? | Command plot, agent states, segmented elapsed clock, six-hour scale, scenario and arm, correctness, repair counters, event log and Cloud status |
| Red Command | Which probes reproduced? | Strategy, case and reproduction log, reward, false positives and lost public checks |
| Blue Command | What was retained? | Strategy, candidate ledger, before/after score, local verification and separate acceptance state |
| Strategy Lab | How did the two policies differ? | Paired results, cumulative reward traces, selection frequencies, first versus repeat choices and per-scenario gains |
| Omega Core | What can be recovered? | Coordinator topology, checkpoint timeline, journal and replay counts where reported, interruption drill and observer reconnect state |
| Quality Monitor | What is independently verified? | Public checks, regression and suite evidence, separate revision-bound draft, coverage and gate record |

## Data boundary

Use the [portfolio contract](PORTFOLIO.md) and `src/telemetry.ts`. A separate loopback process serves built assets and polls only versioned dashboard JSON. No database, worker calls, execution controls, secrets, arbitrary paths or network requests to providers. Reconstruct playback from trial boundaries, not invented intermediate events. Preserve the last frame during disconnection. A running snapshot is a dispatch, not proof of coordinator or worker liveness. Stop projecting elapsed time on stale data. Never treat an interruption in dashboard connectivity as an Omega replay.

Use the [recorded paired rehearsal](HANDOVER.md) for verification and a clearly labeled portable example. The manager does not submit to Cloud. The historical draft is an independent record, shown only for the matching rehearsal and scored source digest. A local repair is not acceptance. Earlier snapshots lack activity counts; do not backfill zeros. Keep the [documented recovery drill](EXECUTION_LIFECYCLE.md) distinct from the selected run.
