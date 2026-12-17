# Synthetic commerce portfolio

The public workload is a deterministic TypeScript / Fastify application owned by this project. It does not import a third-party application, use the private operator, or publish candidates. `POST /checkout` models a fresh snapshot, not a shared database. The cart and inventory determine allocation, edited quantity, fulfilment and merchandise subtotal. Pricing uses that subtotal and quantity for stacked offers, delivery, duty, sales tax and cash rounding. Settlement uses the resulting invoice, quantity and stock for returns, exchanges, refunds, point balances and subscription charges. Cancellation exits before billing. Orders use integer minor units. There is no real payment, shipment, account, or subscription service.

## Construction and separation

- `fixtures/fulfilment.ts`, `fixtures/charges.ts` and `fixtures/settlement.ts` contain the guest modules, public contracts and controller-side challenge descriptions. `fixtures/commerce.ts` interleaves the three groups in stable order. A scenario changes one uniquely matched source fragment. The run binds the ordered scenario digests, not just the scenario count. Changing source, expectations, protected suite or contract invalidates continuation under that ID.
- Each challenge pairs a business rule and authored expected HTTP status/receipt fields with a specific fault. Expected values are **not** captured from a run of the reference. For example, the edited-cart shipping case adds three units to two at 500 cents each: three parcels of capacity two cost 300 + 2 × 200, so the invoice is 3,200. The integration case tests which quantity reaches freight, not the tariff amount alone.
- Each 16-request scorecard has four inventory/cart/order, eight pricing/shipping/tax and four settlement cases. It includes the intended trigger plus rotating controls. They are **not 2,048 independent business rules**. A defect can affect more than one check. Previously passing controls cannot regress for a retained patch. A separate read-only Vitest suite checks malformed input, known receipt values and repeated order isolation. A candidate must compile, pass that suite and fix a twice-reproduced probe before independent scoring.
- Worker checkouts contain only the four materialized source files, protected suite and dependency manifest. Live Red sees the contract and selected request, not the controller's expected fields, edits, names or reference. Blue sees the confirmed probe. Offline Red uses the expected fields to generate a deterministic probe; offline Blue tries generic operator edits. These are public guided exercises, not blind discovery. No claim that every offline repair will succeed.
- An independent two-fault calibration uses two extra rules never used as endurance controls. It is one paired wave, not a shortened shift. [Run instructions and limits](PORTFOLIO.md#held-out-calibration).

## Offline verification

Use the local pinned dependency image and pass the immutable image ID, not a tag. Use the non-operator environment and verify isolation first. `npm.cmd run validate:commerce -- $image` runs the validation only; it does not start the scheduler or invoke models. The optional last argument `expectations`, `suites` or `defects` selects one stage. Compare only receipts with the same content digest and image.

The validator checks uniqueness of rule labels, descriptions, authored examples, edits and source baselines. It checks the hand-scored examples against the isolated reference, compiles the reference and all broken builds with strict TypeScript and runs the protected suite for each. Authored source trees share a compiler invocation in bounded batches; they do not share an app instance. It then scores the 16 requests on each defective build in a fresh network-disabled guest. A missing intended failure, invalid response, unavailable guest, broken build or failed suite fails validation. The host keeps expected fields out of the request driver. Unit tests additionally check held-out exclusion, regeneration, exact edit isolation and scorecard integrity.

### Measured offline result

- UTC: 2026-12-17 20:28:10–20:35:32. Image `sha256:4891b524f41995708da82d325ed9bd5b3d357fb47593b621dce9e7cc7eab6cbd`.
- Catalogue digest `d72aed0bafc8e0451212d39ef4d7a46cbe2e76e4c51471e90a3f340f3b265699`.
- **128 endurance baselines** and 128 distinct requests: 41 fulfilment, 43 charges, 44 settlement, by changed module. Authored difficulty labels: 35 easy, 41 medium, 19 difficult, 33 cross-module. These are design labels, not empirical model difficulty.
- **130/130** authored reference expectations passed, including the two calibration rules. The protected suite and compiler passed for **130/130** trees (reference, 128 scenarios, one calibration build).
- **130/130** designated failures were detected on the defective builds. Across 2,064 scored requests including calibration, 137 failed and 1,927 passed. Seven additional control failures reflect overlapping coverage. There were no masked targets. This is fault detection and regression evidence, not 128 autonomous repairs or Cloud acceptance.

### Offline concurrency check

`commerce-offline-01` completed the held-out pair in 196.861 seconds of portfolio wall time, excluding launcher setup. Both policies overlapped two Red workers and then two Blue workers, improved from 14/16 to 15/16 and lost no passing checks. The local ledger recorded 39 events, including eight dispatches, eight finishes and eight retirements. There were **zero model attempts**. This tests worker scheduling, Docker, verification and telemetry, not paid model throughput. The two policies did not solve the whole calibration case.

The catalogue is a finite reserve. Only a separately approved live calibration can measure model throughput and inform a six-hour attempt budget. Do not pad the run or revisit solved work.
