# Phase 2B.2: isolated generation worker provisioning

**Current procedure: [Tirion-only worker with bounded controller IPC](WORKER-IPC.md).** Use that guide for all commands, pins, limits, approvals and recovery. The controller now implements the lighter alternative below. No image is approved and no Linux generation has been verified.

<details>
<summary>Historical feasibility notes only — superseded co-located Ollama design. Do not run these obsolete commands.</summary>


**Prepared, not provisioned.** No worker is approved. The historical `runs/live/proof-WCdSQs` used one Scout reservation before the gate was moved. Do not delete `runs/phase-2b2` or spend its five remaining slots during provisioning. The `approvedWorkers` list is intentionally empty. A build or `check` result never modifies it.

## Inputs verified from metadata (18 December 2026)

Docker Desktop reported Linux x86_64 under WSL2, 16 virtual CPUs and 7,935,492,096 bytes RAM (7.39 GiB). Windows reported 16,388,083,712 bytes RAM, 5,998,043,136 then free. Docker's cached Debian Node 22.22.2 linux/amd64 base matches the Dockerfile digest; no additional base image is planned. [Docker's WSL backend](https://docs.docker.com/desktop/features/wsl) supports Linux containers. [Network none](https://docs.docker.com/engine/network/drivers/none/) leaves only container loopback. The host's Windows Tirion binary is not the Linux executable.

The [Tirion release metadata](https://api.github.com/repos/tirioncode/tirion/releases/latest) resolved to **v0.5.0.983**. Use only the pinned tag below, not `latest`. Bundled help `getting-started/platforms.md` (a793bae22837) identifies the static x86_64 musl CLI; no desktop or global install is needed. Check the [publisher's signing instructions and license](https://github.com/tirioncode/tirion). The [Ollama release](https://api.github.com/repos/ollama/ollama/releases/tags/v0.17.0) matches the installed Windows runtime version. Its [Linux manual install](https://docs.ollama.com/linux) extracts under `/usr` and uses `ollama serve`. CPU-only operation is proposed; no GPU access, ROCm package, systemd or host daemon connection.

| Approved download candidate | Bytes |
|---|---:|
| `tirion-x86_64-unknown-linux-musl.tar.gz` | 287,815,231 |
| `tirion-x86_64-unknown-linux-musl.tar.gz.asc` | 833 |
| `tirion-release-key.pgp` | 5,649 |
| `tirion-release-manifest.json` | 1,018 |
| `tirion-release-manifest.json.asc` | 833 |
| `ollama-linux-amd64.tar.zst` | 1,783,935,937 |
| **Total, excluding transport overhead** | **2,071,759,501** |

All six sizes and SHA-256 values are pinned in `worker/pins.json` from GitHub metadata. They are not claims that we downloaded or verified the archives. Verify the SonarSource fingerprint `679F1EE92B19609DE816FDE81DB198F93525EC1A` independently. The staging script requires both valid signatures in an isolated temporary GPG home. Git for Windows GPG 2.4.8, zstd and bsdtar with zstd support were found locally. Stop on expired/revoked signatures, unexpected layout or hash drift. Do not publish the resulting image or assume redistribution rights.

## Model reuse and sizing

`ollama show qwen3:4b --modelfile` identified `E:\blobs` rather than the incomplete default user cache. The `E:\manifests\registry.ollama.ai\library\qwen3\4b` manifest (859 bytes) and all five referenced blobs (2,497,293,931 bytes) passed SHA-256 checks. The config reports linux/amd64, GGUF Qwen3 4.0B Q4_K_M. The active model supports completion, tools and thinking. Reuse this exact model including its template, parameters and license; no pull, conversion, private keys, host home or whole-drive copy. `OLLAMA_MODELS=/opt/models` selects the staged layout. Confirm real [tags](https://docs.ollama.com/api/tags) and digest inside the worker before admission.

Read-only local check (no server needed): `node scripts/stage-worker.mjs --check-model E:\`.

- Planned generation: two CPUs, 6 GiB cgroup ceiling, 256 MiB tmpfs, 4,096 tokens of context, one parallel chat, 512 generated tokens, 120 s outer limit, 64 KiB captured process output. Require at least 7 GiB Docker engine memory and 6 GiB **free host** memory before Scout. The measured free RAM was below that threshold; close other workloads and remeasure, without changing machine settings. These are conservative admission limits, not measured peak or minimum RAM. WSL shares host RAM; check competing containers and actual peak before pinning.
- Exact input plus context staging on E: is 2,071,759,501 + 287,815,231 + 2,497,294,790 = **4,856,869,522 bytes** plus the decompressed Ollama tar, small kit files and filesystem overhead. Plan **15 GiB free on E:** and **25 GiB additional Docker data-disk headroom** for layers, context and build cache. These are estimates. Decompressed sizes, layer reuse and actual peak cannot be verified before acquisition/build. Measured free bytes: E: 80,222,711,808; C: 21,594,247,168. Verify Docker Desktop's data disk location and VHD capacity first; if on C:, it falls short of this planning allowance. Do not prune unrelated data or relocate Docker automatically.

## Future commands: stop at each approval gate

**1. Approve six downloads, staging disk and private model copy first.** Review the pins. The following PowerShell is for a future operator, not a bootstrap run by `proof:live`. Use a new private directory. Never pipe a downloaded installer into a shell.

```powershell
$ErrorActionPreference = 'Stop'
$inputs = New-Item -ItemType Directory -Path '.\runs\worker-inputs'
$pins = Get-Content -Raw .\worker\pins.json | ConvertFrom-Json
foreach ($asset in $pins.assets.PSObject.Properties) {
  $base = if ($asset.Name -like 'ollama-*') { 'https://github.com/ollama/ollama/releases/download/v0.17.0/' } else { 'https://github.com/tirioncode/tirion/releases/download/v0.5.0.983/' }
  $dest = Join-Path $inputs.FullName $asset.Name
  Invoke-WebRequest -UseBasicParsing -Uri ($base + $asset.Name) -OutFile $dest
  if ((Get-FileHash $dest -Algorithm SHA256).Hash -ne $asset.Value[1]) { throw 'Release hash mismatch' }
}
$staged = node scripts/stage-worker.mjs --stage E:\ $inputs.FullName
if ($LASTEXITCODE -ne 0) { throw 'Staging failed; do not use partial contexts' }
$ctx = ($staged | ConvertFrom-Json).context
tar -tzf (Join-Path $ctx 'tirion.tar.gz')
tar -tf (Join-Path $ctx 'ollama.tar') | Select-Object -First 25
```

Confirm paths manually: top-level `tirion` and licenses; `bin/ollama` and `lib/ollama/` in the Linux tar. The script never executes archive contents. Use only the newly printed context, never `.` or `E:\` as the Docker build context.

**2. Separate approval for an offline build.** Ensure the local Docker builder can use the cached digest with registry access blocked. `--network=none` controls build steps, not registry resolution; disconnect external registry access before building. If the builder cannot resolve the local base, stop; do not fetch a replacement. No build step installs packages.

```powershell
docker build --pull=false --network=none --platform=linux/amd64 --load -t your-shift-worker:review $ctx
if ($LASTEXITCODE -ne 0) { throw 'Build failed' }
$image = docker image inspect --format '{{.Id}}' your-shift-worker:review
if ($LASTEXITCODE -ne 0 -or $image -notmatch '^sha256:[0-9a-f]{64}$') { throw 'No immutable image ID' }
```

**3. Separate approval for a non-inference container check.** No mounts, no exposed ports, no device grants or inherited host environment. `check` admits no chat. Verify runtime, shared libs, nested sandbox and engine behavior; inspect `doctor --linux-sandbox` results, not just exit code. Required sandbox failures or missing executables are blockers, not reasons to allow extra capabilities, disable seccomp or use privileged mode.

```powershell
docker run --rm --pull=never --init --read-only --network=none --cap-drop=ALL --security-opt=no-new-privileges --pids-limit=256 --cpus=2 --memory=6g --memory-swap=6g --tmpfs /tmp:rw,nosuid,nodev,size=256m --user 1000:1000 $image check
```

**4. Security review and separate inference authorization.** The fixed entrypoint runs only the version probe, check or exact restricted Tirion argv. A private relay on 127.0.0.1:11434 forwards only metadata and one [native chat](https://docs.ollama.com/api/chat) to Ollama on 127.0.0.1:11435. It consumes the slot before forwarding and rejects retries. `OLLAMA_NO_CLOUD=1`, `TIRION_OFFLINE=1`, no model tools, required shell sandbox, disposable cwd and `network:none` are complementary. The same network namespace does **not** prevent a compromised client from contacting the backend directly. Treat this as a trusted-binary prototype, not an OS-enforced one-request boundary. Require demonstrated non-bypassable mediation (e.g. separate network namespaces and a restricted IPC bridge or an audited OS connect filter) before adding a reviewed image ID, exact CLI version and model digest to `approvedWorkers`. Confirm the real receipt shape and CPU/time limits under review. No pin or inference is authorized by this plan.

## Lighter alternatives

- A Tirion-only Linux container with an in-container loopback stub and controller-owned, one-use IPC to host Ollama could avoid copying weights and the Ollama archive. Keep `network:none`, validate request shape and budget at the host bridge, never expose the Docker socket or a general proxy. Omega 1.5.0's current one-shot stdin/stdout runner does not supply this bidirectional broker; it is not ready for use.
- Windows Tirion offline mode and `--shell-sandbox required` protect routing and shell children, not the whole CLI filesystem or a transport-level request quota. Ordinary WSL exposes host paths and does not add these boundaries either. Neither is an equivalent drop-in. Do not use host networking, a LAN endpoint or a weaker sandbox.

</details>
