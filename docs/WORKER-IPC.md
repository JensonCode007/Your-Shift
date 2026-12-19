# Phase 2B.2 — Tirion-only Linux IPC worker

## Verified live run

The local run `runs/live/proof-JyD0lD` reused Scout evidence from `proof-n7p9ax`. Engineer invoked headless Tirion with local Qwen on reservation 5. The controller preserved the CLI messages and requested a single native Ollama JSON reply containing only `testContent`. For streaming clients the validated answer travels as one final frame. The controller compares the response with the CLI receipt before accepting the test.

Both baselines passed. The generated test failed at the original boundary assertion for 1000, passed three fresh runs on the fixed revision and passed with the full Regression Lab suite. The SHA-256 of the saved test matches the report and generation receipt. The result is `LOCAL_PROOF_VERIFIED`. SonarQube and human review remain pending. Evidence lives under the ignored local runs directory.

## Docker-only review build

The Linux CLI and production IPC path passed an offline exchange with a synthetic model reply. The image ID below is approved for this local workflow. No real model was loaded. The test does not establish model memory requirements or prove generation.

```powershell
node --import tsx tests/worker.integration.ts sha256:4eeb50c0c9e01f311b73e4a8787d77fcb50c15498afab3230bd64840e4637610 --slow
```

The original nested sandbox failed because Docker denied namespace creation. The worker now uses Tirion’s external mode. Docker provides the sole OS isolation boundary. The original diagnostic script targets the earlier image. The integration test above checks the new image, including the real entrypoint, session notice, controller and receipt validation. The test has no host inference transport or production ledger.

**Rebuilt images require fresh review.** Do not use the earlier co-located Ollama prototype (`worker/entry.mjs`); it is excluded from staging. The old Ollama archive pin is historical only. `approvedWorkers` in `src/tirion/runner.ts` pins the reviewed tuple. The review matched the four worker files by SHA-256, verified the pinned model metadata on loopback, confirmed UID/GID 1000 and no image volumes, and reproduced the isolation policy hash. Nothing below updates the allowlist automatically. No setup step requires inference.

## What crosses the boundary

The Windows Omega controller owns a durable three-activity epoch and an exclusive operation intent. Scout validates the Regression Lab gap, Engineer runs Omega 1.5.0's `CommandSubagentRunner` with a closed `Sandbox.run`, and Verifier invokes the independent seven-step proof engine. The installed `dist/subagents.js` passes `stdin`, `args`, `env` and `signal` to `sandbox.run`; the default command runner closes stdin after one input. Our sandbox supplies the duplex transport. It refuses all filesystem methods and does not mount a working copy. Only an in-memory receipt issued by the approved runner can create a live artifact.

- Docker Desktop's Linux engine is reached through its local Windows named pipe. A fresh empty client config, restricted client environment, `--pull=never`, immutable ID, no TTY, no mounts, no published ports, no inherited worker credentials, `--network=none`, `--read-only`, no capabilities, no-new-privileges and UID/GID 1000 apply to both check and generation. The built-in entrypoint checks OS, architecture, Node, UID/GID, seccomp, capabilities, mounts, loopback and socket absence. No host Docker socket is available to Tirion.
- The only listener is **inside** the container on `127.0.0.1:11434`. `GET /api/version`, `GET /api/tags` and `POST /api/show` for the exact model use a prevalidated snapshot, once each. The host sends no other models, file paths, templates, license text, raw `/show`, headers or credentials. There is no metadata forwarding. The CLI receives only the sanitized prompt on a separate stdin pipe; captured CLI stdout is data and quiet mode permits only one session notice matching the receipt. Two local GET requests to `/api/ps` may receive a fixed empty list without host access.
- Dedicated pipes carry canonical UTF-8 JSON arrays, LF terminated: `["start",prompt,snapshotJSON]`, `["chat",nativeBodyJSON]`, `["reply",nonce,nativeResponse]`, `["result",nonce,cliReceiptJSON]`. All fields are strings. No other message types, paths, destinations, concurrent frames or trailing data. The nonce prevents a precomputed result, not impersonation by a malicious CLI. Host checks the model, request shape and included prompt, reconstructs the body, compares actual model text with `final_text` and requires clean exit. No reply or CLI text is reinterpreted as control. The worker never chooses the host path or headers.
- Host uses a fresh IPv4 HTTP connection to **127.0.0.1:11434 only**, no HTTP agent, redirects, retries, inherited provider settings or fallback. The only inference is one native `POST /api/chat` requested by Tirion. Host checks pinned `/api/tags` immediately before and after it, rejects remote models, overrides options to 8192 context, 512 output, temperature 0, no thinking/tools, unload after use. We trust the local daemon, Docker engine, Windows controller and reviewed image; `/tags` cannot attest to a malicious daemon or atomically lock a mutable tag. Keep the host model unchanged and Ollama loopback-only. This is not a machine-wide quota on other local applications.
- Limits: prompt 4096 bytes, native request 128 KiB, upstream response 256 KiB, worker-to-host aggregate 512 KiB, result 64 KiB, test 32 KiB. Metadata timeout 4 s per call, chat 420 s, Tirion CLI 450 s, child process 460 s, worker 475 s and controller 520 s. Cancellation aborts HTTP, reaps the client and attempts named-container cleanup. No automatic retry on ambiguous failure.

## Evidence and remaining compatibility checks

The disposable settings file contains only an empty Ollama provider profile. Tirion rejects TIRION_OFFLINE=1 with external mode. The worker therefore relies on Docker network isolation. Never run these arguments directly on the host. The controller requires one exact user message matching the prompt. Tirion can append internal messages. The worker checks cgroup v2 limits, network routes and the Docker controls listed above before both preflight and generation. The posture hash identifies the checked policy version. It is not independent attestation of the host or image.

## Assets and capacity

Reuse the cached official Debian `node:22.22.2-bookworm-slim` linux/amd64 digest in `worker/Dockerfile`, existing Windows Ollama **0.17.0** and `qwen3:4b` GGUF (`359d7dd4bcdab3d86b87d73ac27966f4dbb9f5efdfcc75d34a8764a09474fae7`). Read-only recheck: `node scripts/stage-worker.mjs --check-model E:\` verifies 859 manifest bytes and five blobs totaling 2,497,293,931 bytes. Neither weights nor a Linux Ollama runtime are staged.

Official Tirion release **v0.5.0.983**. Byte counts and SHA-256 pins are from the project's `worker/pins.json`, not freshly acquired release files:

| Asset | Bytes |
|---|---:|
| `tirion-x86_64-unknown-linux-musl.tar.gz` | 287,815,231 |
| `tirion-x86_64-unknown-linux-musl.tar.gz.asc` | 833 |
| `tirion-release-key.pgp` | 5,649 |
| `tirion-release-manifest.json` | 1,018 |
| `tirion-release-manifest.json.asc` | 833 |
| **Total before cache hits and transport overhead** | **287,823,564** |

Inputs plus one staged compressed archive: **575,638,795 bytes** plus five small kit files and filesystem overhead. Allow **1 GiB free on E:** and **4 GiB additional Docker data-disk space** as planning estimates, not measured layer sizes. Check the VHD location, available space, actual archive expansion and image size before proceeding. No 1,783,935,937-byte Linux Ollama download or 2,497,294,790-byte model copy. Engine observed: x86_64, 16 CPUs, 7,935,492,096 bytes. Admission retains two CPUs, 7 GiB engine RAM and 6 GiB free host RAM. The CLI-only container is capped at 2 CPUs, 1 GiB including a 128 MiB `noexec,nosuid,nodev` tmpfs, no additional swap and 128 processes. Validate measured peak under review; WSL shares host RAM.

## Future operator commands — separate approvals required

**1. Acquire and stage only after download/storage approval.** Review publisher license and independently confirm the SonarSource key fingerprint `679F1EE92B19609DE816FDE81DB198F93525EC1A` using the [publisher's instructions](https://github.com/tirioncode/tirion). Use a private, non-linked directory. Reuse existing files only if exact size and hash match; never overwrite a bad cache. From the project root in PowerShell:

```powershell
$ErrorActionPreference = 'Stop'
$inputs = Join-Path $PWD 'runs\worker-inputs'
if (!(Test-Path -LiteralPath $inputs)) { New-Item -ItemType Directory -Path $inputs | Out-Null }
$pins = Get-Content -Raw .\worker\pins.json | ConvertFrom-Json
$base = 'https://github.com/tirioncode/tirion/releases/download/v0.5.0.983/'
foreach ($asset in $pins.assets.PSObject.Properties) {
  if ($asset.Name -notlike 'tirion-*') { continue }
  $dest = Join-Path $inputs $asset.Name
  if (!(Test-Path -LiteralPath $dest)) { Invoke-WebRequest -UseBasicParsing -Uri ($base + $asset.Name) -OutFile $dest }
  if ((Get-Item -LiteralPath $dest).Length -ne $asset.Value[0] -or (Get-FileHash -LiteralPath $dest -Algorithm SHA256).Hash -ne $asset.Value[1]) { throw 'Release input mismatch' }
}
$staged = node scripts/stage-worker.mjs --stage-ipc $inputs
if ($LASTEXITCODE -ne 0) { throw 'Staging failed; do not use partial contexts' }
$ctx = ($staged | ConvertFrom-Json).context
tar -tvzf (Join-Path $ctx 'tirion.tar.gz')
if ($LASTEXITCODE -ne 0) { throw 'Archive inspection failed' }
```

Staging rechecks all five pins, both detached signatures in an isolated temporary Git-for-Windows GPG home, signed manifest references and the copied archive digest. Inspect the signed manifest for exact filename/hash association and archive layout for a top-level executable `tirion`, licenses and no unsafe paths or links. Stop on mismatch, signature expiry/revocation, unexpected layout or missing tooling. Never use the checkout or model directory as the build context.

**2. Only after build approval**, block external registry access first (`--network=none` governs build steps, not registry resolution). Use only the cached digest. Do not fetch anything if resolution fails.

```powershell
docker image inspect node@sha256:9f6d5975c7dca860947d3915877f85607946403fc55349f39b4bc3688448bb6e --format '{{.Id}} {{.Os}} {{.Architecture}}'
if ($LASTEXITCODE -ne 0) { throw 'Missing cached base' }
docker build --pull=false --network=none --platform=linux/amd64 --load -t your-shift-worker:review $ctx
if ($LASTEXITCODE -ne 0) { throw 'Build failed' }
$image = docker image inspect --format '{{.Id}}' your-shift-worker:review
if ($LASTEXITCODE -ne 0 -or $image -notmatch '^sha256:[0-9a-f]{64}$') { throw 'No immutable ID' }
docker image inspect --format '{{.Id}} {{.Os}} {{.Architecture}} {{.Config.User}} {{json .Config.Entrypoint}} {{json .Config.Volumes}} {{.Size}}' $image
```

**3. Only after non-inference container approval**, inspect the reviewed immutable ID with the exact production restrictions. This does not run a prompt or grant approval.

```powershell
node --import tsx scripts/check-worker.ts $image
if ($LASTEXITCODE -ne 0) { throw 'Worker not ready' }
```

Review the container settings, version, external-mode compatibility, repeatability of `sandboxHash`, no volumes, isolation, cgroup limits and cleanup. Review the staged code and provenance. Only a separately approved source review may add `{ imageId, digest, version, sandboxHash }` to `approvedWorkers`; `digest` is the pinned model digest. Do not pin an unsupported, degraded or changing diagnostic. A check is not proof of generation.

**4. Only with explicit live authorization**, after all gates and enough RAM, `npm.cmd run proof:live -- --json` can spend one Scout slot and at most one Engineer slot. Require authentic role/trace IDs, exactly one mediated chat, approved receipt, matching SHA-256 test bytes and revisions, closed AST, both clean baselines, precise original assertion failure, three fresh fixed passes and complete fixed suite. Review `runs/live/proof-*/` including `omega-journal.jsonl`, role receipts, `generation.json`, sealed artifact, step records and report. SonarQube stays pending and a person must review. No automatic publication or approval.

## Recovery

### Engineer-only retry

After reviewing the successful Scout and failed Engineer, authorize one `npm run proof:live -- --retry-engineer REVIEWED_HASH`. Inspect the claims, candidate, journal, receipts, reports and reservations before using `engineerEvidence` in `src/omega/recovery.ts`. The CLI rechecks the fingerprint and candidate, records a Scout reference and exclusively creates a new numbered claim. Each additional review must account for all earlier claims. A terminal pre-dispatch memory refusal uses no slot. A failed dispatch must have a matching spent slot, failed Engineer journal and terminal report. Missing or ambiguous evidence blocks recovery. Each new epoch runs only Engineer and Verifier. Never delete claims, repeat Scout or refund a reservation.

### Memory and initial recovery

Once the CLI requests a chat, the controller samples memory again for up to twenty readings within the CLI deadline. It checks the model digest and reserves a slot only after this final wait passes.

Before taking a claim, the CLI checks available RAM before and after worker preflight. It also waits between Scout and Engineer. Each wait allows up to 90 samples, one second apart, and requires five consecutive readings of at least 6 GiB plus 128 MiB. The 6 GiB dispatch checks still apply.

For a manually reconciled original capacity failure only, use `npm run proof:live -- --recover REVIEWED_HASH`. Review the original claim, job, revision hashes, journal, events, report, ledger and process state first. Compute the hash with `recoveryFingerprint` in `src/omega/recovery.ts` using the live evidence root, job ID and remaining slot count. Review the inputs before authorizing the hash. Never derive and submit it automatically. The CLI rechecks these files and exclusively creates a separate `recovery-<jobId>.json` claim. Preserve that claim permanently. An interrupted recovery, any reservation since the original claim, or an ambiguous dispatch requires separate review. This path cannot retry a model call.

Never remove or rewrite `runs/phase-2b2/request-*.json`, `runs/live/operation-*.json`, journals or evidence. Read the ledger for the current balance against the six-request ceiling. Exclusive intent blocks competing launches after preflight, including after interruption. A failed, incomplete or crashed POST is never refunded. Reconcile the intent's evidence directory, Omega activity records, slot, hashes and prior process state manually. Journal replay cannot mint an in-memory generation receipt. No automatic regeneration or live resume. Inspect `docker ps -a --filter 'name=shift-'` after interruption; only stop a positively identified session-owned orphan with operator approval. Normal runs use `--rm`; dispose only of reviewed private staging contexts and unneeded review images after recording IDs, not unrelated caches or existing evidence. No global prune or settings changes.
