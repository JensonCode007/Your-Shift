# Night Shift evidence checklist

Follow the [event rules](https://www.wemakedevs.org/hackathons/nightshift/rules) and [submission instructions](https://www.wemakedevs.org/hackathons/nightshift).

## Phase 2E.1 standalone scheduler

Use a separate Windows PowerShell window at the repository root. Keep Docker Desktop and Ollama running. The scheduler clears hosted provider settings before loading the proof code. It never starts the interactive Astra client. The current rehearsal uses a locally recorded Tirion artifact and the pinned Docker verifier.

| Command | Effect |
| --- | --- |
| `npm.cmd run shift:check` | Check Docker, worker, local model metadata, available RAM and AC sleep. Exit 2 means a prerequisite is missing. |
| `npm.cmd run shift:smoke` | Run 45 seconds with zero model requests. |
| `npm.cmd run shift:rehearse` | Run the short live proof and four offline probes. Each invocation authorizes up to two new local model requests. |
| `npm.cmd run shift:status -- ID` | Read saved progress from a second terminal using the printed ID. |
| `npm.cmd run shift:start` | Explicit live launch. Requires Windows AC sleep set to Never. Each new run has its own two-request cap for Scout and Engineer. |
| `npm.cmd run shift:extended` | Eight-hour live launch under the same safeguards. Schedules 32 discount probes and 32 separate deterministic examples. |
| `npm.cmd run shift:resume -- ID` | Continue an interrupted run with its original deadline and ledger. A resumed run cannot qualify as continuous. |

Live mode checks the fixed lab every 15 minutes and records a heartbeat every minute between inspections. Available memory below 6,272 MiB postpones initial dispatch with increasing delays up to 15 minutes. A blocked preflight gets at most three retries before any operation claim or reservation. After that boundary, an ambiguous request or memory failure needs review. The runner never silently repeats inference. Keep the terminal open. Ctrl+C requests a pause.

Keep `runs/shifts/ID/` private. It contains the manifest, flushed hash-linked `events.jsonl`, reservations, any proof evidence and the final `report.json`. A gap above 130 seconds or a resume invalidates continuity. A continuous clock alone cannot establish useful work or a successful proof. A crash may leave an incomplete last record, which requires review.

## Phase 2E.2 fault checks

Each of the 24 live intervals checks a different deliberate change to the discount rule in a fresh offline Docker sandbox. The comparison runs the reviewed fixed source and a predefined alternative on 24 numeric inputs. The controller verifies the reference results independently. These probes run even while model dispatch is waiting for memory. They require no additional inference requests.

The report separates faults detectable at the existing inputs (999 and 1001), those additionally detectable at the boundary (1000), and gaps that need other examples. These are input comparisons on synthetic faults. Only the separate regression proof executes the Tirion test against the buggy and fixed revisions. Negative, fractional and extreme values are exploratory until a human confirms the product's valid subtotal range.

Run `npm.cmd run test:campaign` to exercise all 32 probes consecutively. The short smoke run samples the first four. Neither qualifies as an unattended shift.

### Extended shift

The eight-hour mode has its own version 2 manifest. It preserves the 15-minute interval and two-request limit. The first 24 probes match the six-hour campaign. The last eight explore rounding, thresholds, upper bounds and exceptional values. Across 32 inspections the runner compares 768 pairs of discount outputs. Separate hand-written fixtures check pagination, access expiry, half refunds and February length at three adjacent inputs each.

The morning report ranks follow-up inputs by the number of previously undetected fault models each would distinguish. Each round selects the input with the most remaining matches, breaks ties by input order, then removes those faults from consideration. This greedy ranking is a review aid. It does not establish a minimum test suite or decide which amounts are valid. Only the independent proof runs the Tirion-generated test against the original and fixed revisions.

Expect idle time between inspections. Each cycle rechecks the lab and exercises the Docker verifier. Check the model requests, fault checks and fixture results separately from the heartbeats.

Read `runs/shifts/ID/report.md` for the summary and examples. In `report.json`, `outcome` describes the proof alone. The overall `passed` flag requires a verified proof and all planned probes. Live mode also requires an uninterrupted window. An interrupted probe stays missing, and an interrupted shift can be resumed only for diagnosis. Keep prior evidence from older versions separate.

## Phase 2E.3 live rehearsal

Run `npm.cmd run shift:check` first. With the laptop plugged in and sleep disabled, run `npm.cmd run shift:rehearse` once. Leave the terminal open. The rehearsal uses local Scout and isolated Tirion generation, the real verifier, and a separate two-slot ledger. It stops after a terminal proof result and four probe slots, with a 15-minute deadline. It needs at least ten minutes left to start a proof. Memory checks still apply before each model dispatch.

Check the printed folder for `report.md`, `report.json` and the nested proof report. A rehearsal pass requires both reservations, the verified live proof and four completed checks without a pause, resume or detected gap. It cannot count as a six-hour run. Review any partial results before considering another invocation.

## Before the unattended run

- Verify the [main gate](https://sonarcloud.io/dashboard?id=JensonCode007_Your-Shift) on the actual submission commit and retain the [Actions evidence](https://github.com/JensonCode007/Your-Shift/actions). Never change the event quality gate.
- Rehearse the live path. Confirm that the intended submission clearly distinguishes one generated regression test, scheduled deterministic fault checks and idle periods between checks.
- Provide an explicit shift budget. A fresh local proof requires Scout and Engineer requests. The Phase 2B ledger is separate and must not be reset to imply unused calls.
- Check Docker Desktop is running with Linux containers, the pinned worker and verifier images are loaded, Ollama has Qwen locally and the machine has sufficient free RAM. Use AC power and prevent sleep or scheduled restarts. Run a short smoke shift under the same account first.
- Start a standalone process after preflight. Keep publication, merge and human decisions deferred. Do not approve prompts or otherwise intervene during the six consecutive hours. Log UTC start and end, actual agent activity, failures, retries, trace IDs, checkpoints and completed work. Preserve interrupted attempts. Start a fresh full window if human intervention is needed.
- Keep raw evidence private. Review and redact the actual log before explicitly adding an approved copy under runs/ in Git. Never upload credentials, raw model transcripts or private repository content.

## Submission

- Public licensed repository, instructions, tool attribution and actual six-hour log.
- Passing main SonarQube Cloud gate and link. The lab gate is an additional project control.
- Demonstrate interruption and resumption without duplicate effects. Label the recorded-input recovery drill accurately. Show real agent execution and Tirion development in a video of at most three minutes.
- Submit the links and feedback form by December 23 at 11:59 PM IST. Social posts are optional for the social prize.
