# System architecture

Phase 1 design: the trusted TypeScript controller binds a shift ID to one immutable target fingerprint. `runOmegaDurableTaskEpoch` from `@future-agi/omega-core` owns ordering, claims and activity replay. `SqliteOmegaDurableTaskJournalStore.open(path)` provides the Omega journal. A separate application ledger stores typed evidence and intent to submit external work. No in-process loop pretends to be a durable scheduler.

```
operator → Director → Red input → isolated observation → Arbiter reproduction
                                      ↓ only on identical wrong values
                             Blue → Tirion proposal
                                      ↓
                protected case + regressions → Cloud gate → decision
```

The application owns the oracle (integer clamped to 0…100), not the model. The guest receives one number and returns one number. No Node globals, host callbacks, packages, shell, mounted files or network. Keep tests and expected values outside the VM. Tirion receives a serialized problem, not the repository. Its only usable output is a replacement function; the candidate workspace is an in-memory copy. The Cloud client runs on the trusted side, never in a guest.

Only the local operator and controller state directory are trusted. Do not run against a concurrently edited or secret-bearing target. A compromised host, malicious CLI installation or compromised model-provider configuration is outside the sandbox threat model. Future multi-host operation needs coordinated storage and fenced leases.
