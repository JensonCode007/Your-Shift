# Your Shift

Three Omega agents for regression testing: Scout assesses a fix, Engineer delegates test generation exclusively to Tirion, and Verifier independently evaluates the evidence. [Architecture and milestones](docs/ARCHITECTURE.md).

**What happens at exactly 1000?** The existing tests checked 999 and 1001. Both passed even when a customer at the threshold lost the discount. Tirion generated a test for the missing case. In fresh Docker containers it failed on the original code, passed three times on the fix, then passed with the existing suite.

## Best-tier evidence for judges

The [`feature` branch](https://github.com/JensonCode007/Your-Shift/tree/feature) demonstrates both Best-tier requirements for the Regression Lab. The [submitted version](https://github.com/JensonCode007/Your-Shift/tree/58246c1cc300b6229ed3eb3a72d239749ae11abe) and its six-hour run remain available separately.

1. **Omega hands every agent-authored code change to Tirion.** The only permitted change is one regression test. Engineer delegates it to an isolated Tirion worker. Verifier runs the same test against both versions in Docker. [See the recorded handoff and results](runs/public/report.md).
2. **SonarQube must pass before a merge to `main`.** Open the [feature pull request](https://github.com/JensonCode007/Your-Shift/pulls?q=is%3Apr+head%3Afeature) and select **Checks**. GitHub requires both `verify` and `SonarQube PR gate`, including for administrators. The [PR workflow](.github/workflows/ci.yml) waits for the product quality gate. The [separate lab review](#omega-review-of-sonarqube-results) evaluates the generated test. Agents cannot merge changes.

## Quickstart for judges

**We also completed an eight-hour unattended test** on December 22, 2026, after the original six-hour run. Tirion generated a fresh regression test. Omega then checked 32 synthetic faults at 15-minute intervals and ranked six follow-up inputs for human review. The runner recorded no gaps or restarts.

[Eight-hour morning report](runs/public/extended.md) · [611 timestamped events](runs/public/extended.json) · [Dashboard screenshot](docs/extended.png)

1. With Git and Node.js 22.18+ installed, run `git clone --branch feature https://github.com/JensonCode007/Your-Shift.git`.
2. Run `cd Your-Shift`, then `npm run dashboard` (PowerShell users can use `npm.cmd`).
3. Open [127.0.0.1:4317](http://127.0.0.1:4317). Viewing the saved run needs no npm install, Docker, model or API key.
4. Use the run selector to switch between **8h** and **6h**. Select **Evidence** for the failing and passing test and **Activity** for the timeline. The original [six-hour log](runs/public/shift.json) and [morning report](runs/public/report.md) remain available.
5. **Recovery drill (requires Docker).** In a second terminal, follow the [pull-the-plug instructions](#phase-2c-crash-recovery) to install dependencies and pull the pinned Node image. Stop a worker and resume the same job in a new process. The drill reuses a recorded Tirion handoff and runs real Docker checks.

**Optional reference.** Once you’ve tried the steps above, you can stop here. [Local checks](#local-checks) and the sections that follow cover setup, diagnostics and implementation details.

### Eight-hour follow-up · December 22

![Eight-hour dashboard showing a passed shift, three agent handoffs and 32 of 32 fault checks completed](docs/extended.png)

The local dashboard shows the status recorded during the shift. The [SonarQube PR check](https://github.com/JensonCode007/Your-Shift/pull/2/checks) runs separately on GitHub after publication.

<details>
<summary>Original six-hour dashboard · December 19–20</summary>

![Completed six-hour run in the local evidence viewer](docs/overnight.png)

</details>

## Inspect the overnight run

Run `npm run dashboard` with Node 22.18+ and open [the local viewer](http://127.0.0.1:4317). A fresh checkout displays the saved shift without Docker, an API key or a model download. Open **Evidence** to see the test and both revisions. Open **Activity** to inspect the timing.

The [reviewed log](runs/public/shift.json) contains 459 timestamped events and the proof results. [The morning report](runs/public/report.md) lists the 24 fault checks. The shift ran from 18:16:18 UTC on December 19 to 00:16:18 UTC on December 20, 2026. Two local model requests produced one regression proof near the start. The scheduler spread deterministic checks across the six hours with idle time between them. The added input detected three additional synthetic faults. Twelve require other inputs.

**Scope** — Only the disposable Regression Lab is supported. Live generation uses local Qwen via Ollama and an isolated Tirion worker. The [recovery drill](#phase-2c-crash-recovery) reuses a recorded handoff and runs real Docker checks. CI makes no new inference requests. The generated Omega starter checks are separate from the three-agent proof.

Tirion was the primary development agent. ChatGPT and Codex assisted with troubleshooting, recovery, testing, scheduling, the dashboard and CI. The runtime uses Future AGI Omega, Docker, Git and Node.js. See the [Night Shift checklist](docs/NIGHT-SHIFT.md) and [SonarQube project](https://sonarcloud.io/dashboard?id=JensonCode007_Your-Shift).

## Try four more regression examples

On `feature`, run `npm ci --ignore-scripts` once and then `npm run scenarios`. The 32 examples run locally without Docker, model calls or credentials. Each compares the original and fixed logic at three adjacent inputs.

| Rule | Failing example | Expected result |
| --- | --- | --- |
| Pagination | Five results with five per page | One page |
| Access expiry | Access at the exact expiry second | Denied |
| Half refund | Half of 201 cents, rounding half cents up | 101 cents |
| Calendar | February 2100, a century year that is not divisible by 400 | 28 days |

The [eight-hour option](docs/NIGHT-SHIFT.md#extended-shift) pairs each of 32 Docker fault checks with one deterministic example. The morning report ranks proposed inputs by how many additional faults they would catch. These are hand-written fixtures added after the [recorded six-hour shift](runs/public/report.md). Tirion generated the discount test alone.

## How a team could use this

Consider a checkout team that reviews pricing fixes each morning. Its first pilot could take one approved change to a pure function and ask whether any existing test fails on the parent revision. A reviewer would get the missing example, both test results and the remaining gaps before deciding what to merge.

**To adapt the prototype**, replace the [fixed lab snapshots](src/proof/lab.ts) with read-only exports of an allowlisted parent and fix. Define the team's input contract, permitted test path, offline dependencies and test command. Replace the discount-specific [Scout checks](src/omega/regression-scout.ts) and [faults](src/proof/campaign.ts) with domain-specific ones. Reject unsupported changes and ambiguous results. Keep the isolated worker, identical test bytes on both revisions, checkpoint journal and human review. The current demo handles one fixture and has no production repository access.

## Local checks

Use Node.js 22.18+ and npm. On a fresh checkout run `npm ci`. On Windows, use `npm.cmd` if PowerShell blocks the npm shim. Start with `.omega/first-run.json` for the generated baseline, then check current readiness:

```sh
npm run doctor
npm run --silent doctor -- --json
npm run typecheck
npm test
npm run smoke:omega
npm run smoke:durability
npm run smoke:sandbox
```

- `doctor` checks local prerequisites, including Ollama's loopback model listing, and configuration presence, not inference or remote access. `npm start` runs the same diagnostics. Exit 1 means a failed prerequisite; 2 means blocked or unconfigured; 0 permits warnings. A Docker preflight is not an execution result.
- `smoke:omega` uses the real SDK and **offline deterministic Echo** with three tool-free role specs. Tests are offline. Neither operation needs a model credential.
- `smoke:durability` kills a child after Omega persists a harmless counter activity, resumes in a new process, and checks the native replay flag and independent counter. Inspect `runs/rehearsal/<jobId>/omega-journal.jsonl` and `counter.txt`. This is not recovery of a live coding operation.
- `smoke:sandbox` requires Docker's Linux engine, permission to access it and the pinned official `node:22.22.2-bookworm-slim` image already cached. It never requests an image by tag from the sandbox. If absent, obtain approval before downloading. It runs only a fixed Node probe with network disabled in a disposable copy. Do not bypass Windows local network restrictions.
- Host Tirion version/help are inspected, never a recursive coding session. Generation requires the pinned Linux worker and a successful preflight. The Node verification image is not a generation worker.

## Regression Lab: local proof rehearsal

Use Git, Node.js 22.18+, and the same cached Linux Docker image as `smoke:sandbox`. No AI, network inside the container, target dependency installation or image download is required.

```sh
npm run lab:setup
npm run proof:demo
npm run proof:negative
npm run --silent proof:demo -- --json
npm run test:docker
```

- `lab:setup` leaves a disposable repository in the OS temporary directory for **read-only inspection**. Each demo independently recreates and removes its own repository. Fixed author/committer dates and per-command Git identity reproduce the history; revision IDs come from Git. Do not execute target tests on the host.
- The only supported profile is a two-commit, dependency-free ESM project. The inspector accepts full commit IDs, reads objects without using the target configuration or checkout, and checks file modes, paths and contents against the reviewed lab. The only change is `subtotal > 1000` to `subtotal >= 1000`. Existing tests cover 999 and 1001.
- `proof:demo` requires passing baselines on both revisions, the exact `false !== true` assertion at 1000 on the original, three clean fixed passes and the combined suite. `proof:negative` measures 1200 on both revisions and must reject it. Exit 0 means the **demonstration** met its expected verdict (including that specific rejection); 1 means an unexpected result; 2 means blocked. All three commands accept `--json`; use npm's `--silent` to omit its banner.
- Every execution uses a fresh Omega DockerSandbox with the inspected local image ID, no network or inherited environment, 1 CPU, 512 MiB memory, a 30-second deadline and a 64 KiB output cap. A controller-owned `node:test` reporter checks isolation, matches structured cases and hashes test bytes inside the container. The controller checks the complete disposable tree and sealed evidence. Console text cannot establish a pass or the predicted failure.
- `npm test` covers Git, validation, classification and mocked orchestration offline, including a real temporary directory link (junction on Windows). `npm run test:docker` separately exercises the real reporter and adversarial files. It fails rather than silently skipping when Docker is unavailable.
- Inspect `runs/rehearsal/proof-*/report.md`, `report.json`, `events.jsonl`, the candidate, artifact, exact test bytes (`regression.test.js.txt`) and individual step receipts. These are ignored **rehearsal** files. A local proof is not unattended agent execution, remote SonarQube evidence or permission to merge.

## Opt-in live attempt (separate from the controls)

`npm run proof:live` (or `npm run --silent proof:live -- --json`) checks for a reviewed, locally cached generation image **before Scout**. With no approved worker it exits 2 without contacting Ollama or consuming a slot. Admission also requires verification infrastructure, capacity, two remaining slots and matching local model identity. Only then can it issue a real, budgeted Scout request. It does not retry. Exit 2 means BLOCKED, 1 means REJECTED and 0 requires a genuinely generated local proof. There is no fixture fallback. See the [offline provisioning guide](docs/WORKER-IPC.md); the kit is not an approved image.

- The persistent phase-wide ceiling is **six** requests across `proof:live` and `smoke:local`. Before dispatch the controller checks available memory (at least 3 GiB) and reserves a new exclusive `runs/phase-2b2/request-N.json`. Failures and crashes consume the reservation; never remove these records to retry. Unit tests use private temporary ledgers and offline transports.
- Scout receives the diff and existing tests, not the predicted assertion. It uses the Omega SDK and native Ollama provider with the installed `qwen3:4b` on IPv4 loopback, no redirects or hosted fallback. The controller checks the answer against the reviewed lab. The saved justification and evidence links are normalized by the controller; they are not a transcript.
- Engineer is a tool-free Omega role with a deterministic delegate provider, not a second Ollama completion. It passes the validated decision to a controller-owned Tirion operation. A blocked Engineer run ID proves handoff, **not** a Tirion invocation. The controller never runs the host CLI for generation.
- `src/tirion/runner.ts` pins a single reviewed image, model digest, CLI version and isolation policy. The Linux image contains Node, the official CLI and a loopback adapter, not Ollama or a model copy. Docker `network:none` has no route to the host. The controller validates a single chat over bounded stdio, checks the model digest, reserves before POST and binds the returned CLI text to the actual answer. Audit the image, Docker-only confinement, native wire shape and real receipt before trusting generation. The offline child fixtures are not Linux compatibility evidence.
- The Linux worker runs Tirion in external mode under Docker with networking disabled. A disposable Ollama profile points to the container’s loopback adapter. The controller limits the local model to 8192 context tokens and 512 output tokens. Live generation with local Qwen passed all seven verification steps in Regression Lab. See [worker verification](docs/WORKER-IPC.md).
- Only an in-process receipt issued by the isolated runner can authorize a live artifact. The TypeScript parser admits three fixed ESM imports, a single named `test` with a zero-argument arrow and a direct strict equality assertion of the reviewed behavior. The reporter matches the parsed title and locations against real Node events and the assertion stack. No generated code runs on the host. The deterministic controls still require exact bytes.
- The live Omega epoch journals Scout, Engineer and Verifier identities. After preflight an exclusive `runs/live/operation-<jobId>.json` blocks concurrent or repeated attempts across restarts; reconcile interrupted work manually. Replaying journal data alone never authenticates generated code. The Verifier role uses the same independent proof engine as the controls.
- Each live attempt writes `runs/live/proof-*/` with a stable logical job and candidate ID, actual UTC events, available role receipts and reports. Failed attempts never substitute missing evidence. Only validated source is retained as inert text. SonarQube remains pending and review is required.

## Local Scout inference (explicit opt-in)

`npm run smoke:local` makes **one real Omega Scout request** against an already installed Ollama model. It uses the native `createOllamaChatProvider` in Omega 1.5.0. Only `http://127.0.0.1:11434` is used, regardless of `OLLAMA_HOST`, and no API key is passed. Keep the server bound to loopback. The probe checks `/api/tags` for a local GGUF model, rejects cloud tags, disables redirects and makes at most one `/api/chat` POST. It cannot pull models or fall back to Echo or OpenAI.

- `OMEGA_LOCAL_MODEL` defaults to `qwen3:4b` (use a locally installed `name:tag`, without an `ollama:` prefix). `OMEGA_LOCAL_TIMEOUT_MS` defaults to `90000` and accepts 1000–120000 ms.
- The synthetic `isAdult` change tests one missing boundary. Scout has no tools, handoffs or memory. Ollama receives a JSON Schema, `think: false`, temperature 0, a 1024-token context, 160 generated tokens and `keep_alive: 0` to unload after the probe. Unexpected reasoning text, partial answers and wrong assertions fail; the controller checks the exact object independently and does not execute it.
- Exit 0 means validated, 1 means failed, 2 means blocked before inference. Each invocation writes a fresh private `runs/rehearsal/local-*/scout.json` receipt with status and, when available, tag, digest, Omega run/trace IDs, elapsed agent time (including model loading), token counts and validation details. A trace ID is not a stored transcript or workflow proof. If memory is insufficient, free RAM before another explicitly authorized attempt.
- `npm test` uses injected offline responses, not the local server. The fake Tirion subprocess is a separate adapter experiment, not evidence of generation.

## Optional provider and Sonar configuration

Set the variables named in `.env.example` in the launching environment, not in Git. For one explicitly requested OpenAI SDK probe, configure `OMEGA_MODEL=openai:<model>` and the vendor's `OPENAI_API_KEY`, then run `npm run smoke:omega -- --live`. This checks a short text response, not tool or schema compatibility. It disables retries, limits the transport to one request and never falls back to Echo. Omega CLI ChatGPT OAuth is not a documented credential source for this SDK route. Never copy OAuth tokens into environment variables.

The local doctor checks configuration presence only. The [Sonar workflow](.github/workflows/sonar.yml) runs on manual dispatch from main or an explicitly marked main commit containing `[scan-both]`. It sends source to SonarCloud. Protect main and the sonar environment. Configure a fresh `SONAR_TOKEN` secret with analysis and project read access. The organization and product key are fixed for this repo. Override `SONAR_LAB_PROJECT_KEY` if needed. Disable automatic analysis before running CI scans.

Run `npm run test:sonar` for offline gate tests and `npm run sonar:prepare` to reconstruct the separate lab commit locally. The workflow checks the trusted checkout, lab parent, patch, test hash, compute task, analysis revision, freshness and exact analysis gate. Only an OK lab result backed by the Docker proof qualifies for human review. The workflow never approves or merges. Inspect the sanitized receipt artifact on GitHub Actions. Missing lab issue data blocks review. See [Omega review of SonarQube results](#omega-review-of-sonarqube-results). A product scan cannot qualify the lab patch.

## Phase 2C crash recovery

This separate drill stops a worker process. Leave the computer and Docker running. From the repository root, with Git, Node.js 22.18+ and Docker running Linux containers, prepare once (use `npm.cmd` for npm in PowerShell if needed).

```sh
npm ci --ignore-scripts
docker pull node@sha256:9f6d5975c7dca860947d3915877f85607946403fc55349f39b4bc3688448bb6e
npm run demo:prepare
```

**If preparation fails**, run `docker version`, check that the server is Linux and confirm the exact image above is cached. Rerun `npm run demo:prepare` and look for `"ready":true`.

**For the automated drill**, run `npm run test:recovery`. It kills a child process at two different boundaries, starts a fresh verifier for each, then resumes each completed job again to check idempotence. The test compares the local inference ledger before and after.

**For the manual drill**, choose one shell. When the JSON shows `"point":"generation"`, copy the 64-character `id`, press Ctrl+C and wait for the worker to exit. Run the remaining commands with that same ID. Expect `journal-replay` and `LOCAL_PROOF_VERIFIED`.

macOS or Linux (bash or zsh)

```sh
npm run demo:run -- --pause-after generation
# After Ctrl+C, paste the saved id between the quotes.
job='PASTE_ID_HERE'
npm run demo:resume -- --job "$job"
npm run demo:inspect -- --job "$job"
```

Windows PowerShell

```powershell
npm.cmd run demo:run -- --pause-after generation
# After Ctrl+C, paste the saved id between the quotes.
$job = 'PASTE_ID_HERE'
npm.cmd run demo:resume -- --job $job
npm.cmd run demo:inspect -- --job $job
```

The printed id identifies this drill under `runs/recovery/`. The report also includes the stable source job, effect, invocation, test and patch identifiers. The input in `examples/recorded-generation.json` is an exact recorded handoff from the previously successful isolated Tirion run. A pinned digest limits replay to this reviewed example. The demo never starts a generation worker or requests inference. It runs the real Omega Verifier against fresh offline Docker copies of both revisions. A successful report requires the expected assertion failure on the original, three passes on the fix and a passing suite after both baselines pass.

- `generation` pauses after Omega records success. Resume requires journal replay.
- `sealed` pauses after the handoff is sealed and before Omega records success. Resume uses the validated receipt and preserves the unfinished journal.
- `started` pauses before output capture. Resume blocks for review because the outcome is unknown.

Evidence includes the intent, one sealed test, Omega journal, recovery owner, per-step results and final report. The original worker must be gone before another process claims recovery. A second interruption during verification requires manual review of the existing owner and evidence. The files provide consistency checks within a trusted local workspace. They are not signed attestations. Arbitrary live jobs, unattended scheduling, Sonar analysis and publication remain outside this drill.

## Omega review of SonarQube results

After the overnight experiment we added a deterministic, tool-free Omega Verifier turn to each CI scan. It consumes the revision-checked gate and bounded Regression Lab findings. Failed metrics block the job. Missing or incomplete lab issue data and critical or blocker findings in `src/discount.js` also block review. Other flagged lines go to a human with rule and line references. The Actions summary and receipt include the decision and trace ID. No model calls are needed. These scans run separately from the saved overnight shift. GitHub branch protection is a separate administrative control.
