# Regression Lab shift live-QivHcQ

Live schedule with 2 of 2 local requests reserved.

Overall result **PASS**

Started 2026-12-19T18:16:18.688Z · elapsed 21600 seconds

Proof VERIFIED · continuous six-hour window yes

## Fault checks

24 of 24 complete. Missing indices none.

Existing inputs detect 9 faults. Input 1000 adds 3. The remaining 12 observed faults need other inputs.

Review suggested inputs against the accepted subtotal domain before adding tests.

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

See report.json and events.jsonl for evidence. Human review required.
