# Phase 1 benchmark

Baseline at planning: only the generated scaffold typecheck has passed. The following are exit criteria, not measured results.

Use a disposable clamp-score repository with known input/output regressions. Ask a real model for an out-of-range example, run the function twice and compare with the independent mathematical oracle. Ask Tirion for a replacement only after reproducing a mismatch. Record the diff, original and repaired observations, regression count, Cloud evidence, elapsed time and disposition. Re-run the same ID and check that there is one experiment and no new dispatch.

Use deterministic model substitutes only in named unit tests. Negative controls include invalid schemas, malformed functions, timeout, a passing baseline, a broken regression, test drift, missing Cloud evidence and a lost worker receipt. Keep reruns on identical snapshots; report rejected and unresolved trials as well as successes. One example is a wiring test, not a general reliability estimate.
