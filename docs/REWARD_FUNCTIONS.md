# Reward functions

The Phase 1 ledger counts one trial per terminal experiment. Red credit is 1 for an independently reproduced semantic failure, otherwise 0. Blue credit is 1 for an accepted repair, otherwise 0. A review is not an acceptance; report unresolved Cloud evidence separately from failing regressions. A replay or provider retry earns no extra trial. These are descriptive statistics, not learned weights.

The **public demo** uses a separate progress signal, never accepted-repair credit. Require a passing build, protected regressions, the same probe now passing, and a separate Docker API score bound to the entire candidate. The selected failing case must turn green without losing any previous pass. Keep that snapshot for the next trial only. Sixteen public cases are not sixteen independent defects, and multiple improvements can arise from one edit.

Planned comparisons: measure distinct confirmed defects per authorized target-hour, accepted fixes per confirmed defect and cost per accepted fix. Deduplicate by revision, oracle and failure signature, stratify by difficulty and cap repeated cases. Do not optimize on raw failures, lines changed or test count. A safety violation always vetoes acceptance regardless of potential reward.
