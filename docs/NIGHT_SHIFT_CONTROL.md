# NEMESIS // Night Shift Control

## Operating the viewer

Run `npm.cmd run dashboard` from the repository root after installing dependencies. It builds to `dashboard/dist` and serves only the built app and `GET /api/runs` on `http://127.0.0.1:4173`. Use `npm run dashboard` in a POSIX shell. No Docker, provider account, token or running worker is needed. No project source is sent anywhere. Links on Quality Monitor open the recorded public draft and SonarQube page only when clicked.

- **Live snapshot** means a running portfolio published a recent dispatch. The browser polls every two seconds. The elapsed clock uses the original start time and includes downtime. After five minutes without a new dispatch it shows **Last known** and the last recorded elapsed time. This display threshold is not a worker timeout. A long trial can be healthy. Resume a coordinator only through its existing runbook, never through the viewer.
- **Historical** opens at the terminal frame. Rewind, play/pause, seek and change speed from 1× to 300×. Times are UTC. Trial starts are derived from finish minus trial duration. Red and Blue outcomes share the trial finish time; v1 does not report separate worker timestamps. The overview score is for the active or most recent arm; the three counters cover all visible trials. Reproductions are not unique defects.
- **Demo** uses synthetic in-memory data. It is selected automatically only when the directory has no recorded runs. Refresh loads the most recently written snapshot; once a real run is selected the viewer stays with that ID. Switch with the run selector when a new shift appears. A missing, invalid or unreadable selected file leaves the last frame visible with a warning; the viewer retries without writing to the portfolio.
- **Team demo** is a separate synthetic wave. Play it to watch dispatch and retirement. In Shift Control or Omega Core, drag nodes to arrange them, drag the grid to pan, and use the wheel or zoom controls to change scale. Fit frames the visible nodes; Reset restores the arrangement and expands both divisions. Manager +/− buttons fold or unfold recorded workers. Positions are local to the open graph, never sent to the coordinator.
- **Agent inspector:** Select a node or a retired worker from a log menu. Escape closes the sidebar. Dispatch lines follow open recorded assignments; a return pulse marks a newly observed worker result, not a network latency measurement. The dotted Arbiter link is structural only. Portfolio v1 has no independent Arbiter receipt, model identity, reasoning settings, or worker-level usage. The inspector reports those as unavailable; usage totals come only from completed waves. In [team mode](PORTFOLIO.md#team-mode), counters use credited findings and retained repairs, and the ledger shows one outcome per wave. Connection animations require actual dispatch timestamps, active playback or a current snapshot, and a connected observer. Old files never acquire inferred workers.
- **Omega Core** shows optional per-trial `omega.total`, `journaled` and `replayed` evidence from the completed project epoch. Counts exclude outer portfolio replays. A dash means no counters were exported. The recovery drill is a separately dated reference, not a claim about the displayed run.
- **Strategy Lab** plots cumulative wins by trial. Selection bars count plans, while Blue wins use only reproduced trials. First versus repeat choices are a proxy, not a claim to know the coordinator's intent.

`npm.cmd run build` produces the frontend bundle only. `npm.cmd run typecheck` and `npm.cmd run coverage` check the dashboard alongside the original system. Tests always exercise synthetic snapshots and also check the ignored `paired-live-01` file when present. Do not commit local dashboard JSON or copy databases into the static site.

## Interface plan

Keep the run selector, source mode and playback transport above a six-position command rail. All instruments share one run and one time cursor. Use a near-black CRT surface, orange clipped rails and local condensed/mono type. Red marks discovery, cyan repair, green verified local gains. Use a read-only, angular agent graph with SVG signal paths. Motion represents recorded activity, never a heartbeat. Collapse the grid for narrow screens and respect reduced motion.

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

Use the [recorded paired rehearsal](HANDOVER.md) for verification. The portable demo is separate and synthetic. The manager does not submit to Cloud. The historical draft is an independent record, shown only for the matching rehearsal and scored source digest. A local repair is not acceptance. Earlier snapshots lack activity counts; do not backfill zeros. Keep the [documented recovery drill](EXECUTION_LIFECYCLE.md) distinct from the selected run.
