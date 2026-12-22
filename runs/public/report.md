# Morning report · The customer at 1000

![The existing tests caught nine faults. The new test also caught faults 01, 12 and 23. Twelve remain undetected.](../../docs/morning-report.svg)

**One regression test is ready for human review.** Both existing examples passed while a customer spending exactly 1000 lost the discount. The new test catches that mistake.

| Shift live-QivHcQ | Result |
| --- | --- |
| 19 Dec 2026 18:16 UTC → 20 Dec 00:16 UTC | 6 hours continuous · 459 events |
| Scout → Engineer → Verifier | 2 local Qwen requests · 1 Tirion test · 7 Docker checks |
| Deliberate faults caught | 9 of 24 before → 12 of 24 after |
| Still undetected | 12 of 24 · see the proposed checks below |

[Open the timestamped log](shift.json) · [Inspect the dashboard](../../docs/overnight.png) · [Run it locally](../../README.md#inspect-the-overnight-run)

## Why the shift was quiet between checks

The expensive part finished at 18:20:21 UTC. Scout and Engineer used two local requests, and Verifier checked the result. Repeating generation against the same fix would spend more memory and make comparisons harder. Instead, Omega scheduled 24 inspections at 15-minute intervals. The runner recorded 23 unchanged follow-ups and evaluated a different synthetic fault each cycle. This cadence exercised unattended scheduling and kept the test constant. The fault checks could also run in a short batch.

To audit the [log](shift.json), count the 24 distinct `PROBE_RESULT` entries separately from the 336 heartbeats. The last probe completed at 00:01:21 UTC. The scheduler waited between checks and through the final interval. There were no pause, resume or gap events.

**Timing note.** The [runner](../../src/omega/shift.ts) measures from the manifest's `m.start` (19 Dec 18:16:18.688 UTC) to `END` (20 Dec 00:16:18.701 UTC), a span of 21,600.013 seconds. It wrote the first `START` event 41 ms after initialization, so the event-only span is 21,599.972 seconds.

## What changed overnight

Scout noticed the existing examples skipped equality. Engineer asked an isolated Tirion worker to write this assertion.

```js
assert.strictEqual(qualifiesForDiscount(1000), true)
```

Verifier saw both baselines pass. The same test failed on the original, passed on three fresh copies of the fix and passed with the suite. The scheduler checked one deliberate fault every 15 minutes. The added example caught an exclusive comparison, a truncated boundary and a zero-remainder error.

## What still needs a decision

**Start with 999.50.** If fractional subtotals are valid, rounding before comparison can grant a discount too early. The three current examples all miss that mistake.

| Ask the product owner | Candidate inputs | What to test |
| --- | --- | --- |
| Do we accept cents or finer precision? | 999.50, 999.01, 999.999, 999.99999, 1000.01 | Compare before rounding and check precision loss |
| Can the subtotal be zero or negative? | 0, −1000 | Check default values and refunds |
| Is there a maximum subtotal? | 10000, 1073741824, 2147483648, 4294967296 | Check caps, digit truncation and integer overflow |

These are simulated faults in Regression Lab. Confirm the allowed input range before turning examples into requirements. No patch was merged by the agents.

## All 24 fault checks

| Fault | Detected by | Example subtotal | Expected eligibility |
| --- | --- | ---: | --- |
| exclusive | boundary | 1000 | true |
| early | baseline | 999 | false |
| reversed | baseline | 999 | false |
| equality-only | baseline | 1001 | true |
| always-eligible | baseline | 999 | false |
| never-eligible | baseline | 1001 | true |
| round | additional input needed | 999.5 | false |
| ceiling | additional input needed | 999.01 | false |
| cents-rounding | additional input needed | 999.999 | false |
| float32 | additional input needed | 999.99999 | false |
| whole-amounts | additional input needed | 1000.01 | true |
| truncated-boundary | boundary | 1000 | true |
| absolute-value | additional input needed | -1000 | false |
| zero-default | additional input needed | 0 | false |
| signed-32 | additional input needed | 2147483648 | true |
| unsigned-32 | additional input needed | 4294967296 | true |
| lexical | baseline | 999 | false |
| wrong-unit | baseline | 1001 | true |
| double-conversion | baseline | 999 | false |
| upper-cap | additional input needed | 10000 | true |
| strict-next-unit | baseline | 1001 | true |
| last-four-digits | additional input needed | 10000 | true |
| zero-remainder | boundary | 1000 | true |
| unsafe-bit-shift | additional input needed | 1073741824 | true |

[Return to the saved evidence](shift.json) · Human review required.
