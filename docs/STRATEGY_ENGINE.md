# Strategy engine

Phase 1 has a single eligible strategy: explore an integer just outside the allowed score interval. Red selects one out-of-range input from a small bounded domain after reading the implementation. The host compiles it into a test vector with a trusted expected value. No second search if the case passes. Blue is limited to replacing the single pure function. Preserve attempts, confirmed defects and accepted repairs by strategy; replay cannot increase a count.

## Public checkout demo only

`src/demo.ts` chooses among still-failing boundary and money groups, preferring the least-attempted failing case within the selected group. Blue chooses comparisons or rounding within that Red group. In offline mode it skips operators with no matching tokens, prioritizes a module from the request shape and rotates through single-token edits. `-Tirion` uses the strategies as prompt guidance instead. Neither mode trains a model or modifies the authorized testbed.

Untried arms go first. Otherwise priority is `wins / attempts + sqrt(log(history length + 1) / attempts)` with deterministic ties. Red wins on matching assertion failures twice. Blue counts only reproduced trials and wins on a [verified public gain](REWARD_FUNCTIONS.md). The choice is saved before execution and the outcome once after replay. This small, public, feedback-driven search is not blind discovery or a statistically controlled strategy comparison.
