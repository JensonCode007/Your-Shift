# Morning report · What should we test after 1000?

**Review the discount test and add a two-decimal case at 1000.01 if fractional subtotals are valid.** It catches two simulated mistakes that the threshold test misses. One rejects non-integers and the other rejects amounts with a nonzero hundredths digit.

| Evidence | Eight-hour follow-up · live-ghPOgx |
| --- | --- |
| Continuous window | 21 Dec 2026 20:44:18.212 UTC to 22 Dec 04:44:18.225 UTC |
| Activity | 611 events including 448 heartbeats, zero gaps, pauses or restarts |
| Local generation | Two Qwen requests, one isolated Tirion test, seven Docker verification steps |
| Discount probes | 32 distinct synthetic faults × 24 inputs each, 768 output comparisons |
| Separate fixtures | 32 hand-written examples, each with one boundary case and two controls |
| Decision | Local proof passed. Human review required. |

[Inspect the timestamped log](extended.json) · [View the dashboard screenshot](../../docs/extended.png) · [Open the dashboard locally](../../README.md#quickstart-for-judges) · [Compare the original six-hour run](report.md)

## What changed

Both existing examples, 999 and 1001, passed on the faulty and fixed versions. Tirion generated `assert.strictEqual(qualifiesForDiscount(1000), true)`. It failed on the original with actual value `false`, passed on three fresh copies of the fix and passed with the existing suite.

The original two inputs detected **11 of 32** faults. Adding 1000 raised that to **14 of 32**. The three additional detections were an exclusive threshold, a truncated comparison and a zero-remainder error. These counts measure the inputs against deliberate changes to the lab rule. They do not represent production bugs or source coverage.

## What still escaped

The runner ranked inputs by how many of the 18 remaining faults they distinguished in the observed matrix. Each fault counts once. The ranking includes extreme inputs, so confirm business rules before adopting them.

| Suggested subtotal | Expected eligibility | Additional faults | What to review |
| ---: | --- | ---: | --- |
| 9007199254740991 | Yes | 7 | Maximum supported subtotal and integer conversion |
| 999.99999 | No | 5 | Precision and rounding before comparison |
| 1000.01 | Yes | 2 | Fractional amounts just above the threshold |
| −1000 | No | 2 | Refunds and unsigned conversion |
| 0 | No | 1 | Zero replaced by a default |
| 1 | No | 1 | Special handling of one unit |

## What ran overnight

Scout and Engineer used the two local requests near the start. The proof finished at 20:48:24 UTC. Omega rechecked the lab at 15-minute intervals and avoided regenerating the same test during 31 unchanged inspections. Each cycle ran a different fault in Docker and a separate deterministic example in pagination, access expiry, refunds or the calendar. The last probe completed at 04:29:21 UTC. The scheduler waited between checks and through the final interval.

The manifest clock started 41 ms before the first event. The longest interval between logged events was 62.096 seconds. The published log is a sanitized dashboard export. Its hash identifies the private journal verified locally. The dashboard separately verifies the exported file's digest.
