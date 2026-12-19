# Your Shift — Phase 1: Architecture and implementation plan

**Hackathon:** WeMakeDevs Night Shift  
**Sponsors:** Sonar and Future AGI  
**Status:** Proposed architecture; Phase 2A awaits approval. No application implementation, installation, commit or push was performed in Phase 1.

## Executive summary

**Your Shift finds a bug that was fixed without a regression test, writes the missing test through Tirion, and proves that the test would have caught the original bug.** It is an autonomous overnight regression testing team for explicitly trusted Node.js and TypeScript repositories. The morning report must show what happened, what failed, what recovered and what still requires a person.

The central demonstration is an experiment, not a claim by a model:

1. Show a repository containing a real bug-fix commit without a corresponding regression test.
2. Start Your Shift and watch Scout identify the missing coverage.
3. Watch Engineer delegate test generation to the installed Tirion CLI.
4. Kill the Your Shift process after generation.
5. Restart it and show that Omega resumes without generating a second test.
6. Show the generated test failing for the predicted reason on the buggy revision.
7. Show the identical test passing repeatedly on the fixed revision.
8. Show the existing suite and the SonarQube Cloud quality gate for the exact candidate revision, once a developer has authorized the analysis path.
9. Open the morning report and inspect the evidence, recovery history and pending human review.

Build the local regression proof first, then recovery, remote checks and the overnight workload, then the dashboard. The installed Omega packages provide the main primitives. Three prerequisites remain: a working execution sandbox, verified model-backed Omega and headless Tirion configurations, and a real SonarQube Cloud project with an exact-revision analysis path. None may be simulated in production or silently bypassed.

## 1. Findings from the existing repository

These are observations from the Phase 1 planning session, not a live readiness report. Later sections describe proposed behavior unless explicitly marked verified. In particular, an installed API declaration is not a successful integration test.

### 1.1 Environment and installed packages

| Component | Observed version or state | Assessment |
|---|---|---|
| Node.js | `22.22.2` | Meets the `>=22.18.0` engine requirement |
| npm | `10.9.7` | Available through `npm.cmd` on this Windows host |
| TypeScript | `5.9.3` | Suitable |
| tsx | `4.23.16` | Suitable |
| @types/node | `22.20.8` | Suitable |
| @future-agi/omega | `1.5.0` | Installed locally |
| @future-agi/omega-core | `1.5.0` | Installed locally |
| @future-agi/omega-sdk | `1.5.0` | Installed locally |
| @future-agi/omega-memory | `1.5.0` | Installed locally |
| Tirion CLI | `0.5.0.983+a793bae22837` | Installed; headless generation not exercised |
| Git | Available | Suitable for repository inspection |
| Docker | CLI available | Linux engine unavailable during inspection |

The direct installed dependency tree matched `package.json`. Keep npm, `package-lock.json` and the pinned packages. Do not install packages from the `@omega` scope. No second package manager or Omega upgrade is needed for the initial slice.

### 1.2 The two failed planning-session tool calls

Both were read-only PowerShell environment probes. Both returned **exit code 1**. Partial output is useful evidence, not a pass for either combined call.

1. **Git, Node, npm and executable discovery.** The call ran `git status --short --branch`, `node --version`, `npm --version`, `npm ls --depth=0` and `Get-Command tirion,omega,docker,git -ErrorAction SilentlyContinue | Select-Object Name,Source`. Git and Node returned results. PowerShell rejected both plain `npm` invocations with `AuthorizationManager check failed` (`SecurityError` / `UnauthorizedAccess`). Discovery listed Tirion, Docker and Git, not a standalone global `omega` command. **Impact:** this is a Windows command-resolution/authorization issue, not evidence of missing npm packages. The follow-up verified npm through its Windows command shim. Document `npm.cmd` for affected Windows shells and use the locally installed Omega CLI through npm scripts. No PowerShell policy change, global Omega installation or architectural change is required.
2. **npm fallback, Tirion version and Docker engine.** The call ran `npm.cmd --version`, `npm.cmd ls --depth=0`, `tirion --version` and `docker version --format '{{.Server.Version}}'`. The first three returned the versions and dependency tree above. Docker failed to connect to `npipe:////./pipe/dockerDesktopLinuxEngine`; Windows reported that the named pipe could not be found. **Impact:** the Docker executable exists, but a Linux daemon was not reachable. This is a real blocker for secure target-code execution on this host, not a reason to disable isolation. In Phase 2A, start or repair the Docker Desktop Linux engine or use a dedicated Linux worker, then verify the daemon and an offline Omega sandbox operation. Do not infer that Docker is uninstalled or that the precise daemon failure was diagnosed.

Neither call ran target tests or generated code. The separate limitations in public cookbook version availability and Sonar documentation rendering are noted in §§2.6 and 8.2; they were not these two shell failures.

### 1.3 Repository structure at inspection

```text
your-shift/
├── .omega/
│   ├── first-run.json
│   ├── first-run-evidence.json
│   └── framework/
├── scripts/check-scaffold.ts
├── .env.example
├── .gitignore
├── AGENTS.md
├── README.md
├── TIRION.md
├── omega.agent.json
├── omega.blueprint.json
├── omega.capabilities.json
├── omega.eval.json
├── omega.simulation.json
├── omega.workflow.json
├── package.json
├── package-lock.json
├── quickstart.ts
├── skills.ts
├── tools.ts
└── tsconfig.json
```

Git reported no commits on `main`, untracked scaffold files and `origin/main [gone]`. That is local tracking state, not proof of the remote's contents. Preserve the starter and user work rather than regenerating over them. There is no local history suitable for the regression demonstration, so create a separate example repository later.

### 1.4 TypeScript and npm configuration

`your-shift` is a private ESM package at `0.1.0`. `tsconfig.json` targets ES2022, uses `NodeNext` for both module and module resolution, enables `strict`, `skipLibCheck` and `noEmit`, and includes Node types. Its inclusion list is limited to `quickstart.ts`, `tools.ts`, `skills.ts` and `scripts/**/*.ts`. Extend it to `src/**/*.ts`, `tests/**/*.ts`, relevant scripts and dashboard code as needed; retain strict checking and ESM.

The starter exposes `start`, `typecheck`, `validate`, `workflow`, `framework`, `check:scaffold`, `prepack`, `omega` and `check:omega`. There is no application test script yet. `npm start` runs the Echo quickstart, not an overnight regression worker.

### 1.5 Existing Omega scaffold and capabilities

- **`quickstart.ts`:** registers `EchoModelProvider` in `ProviderRegistry`, registers tools and skills in `ToolRegistry` and `SkillRegistry`, constructs `OmegaRuntime` and calls `runtime.run(...)` with a fixed greeting. There is no regression discovery, scheduling, generation or recovery.
- **`omega.agent.json`:** portable source of truth. One generic engineering agent using `echo`, four terminal tools, two skills, memory, supervised learning, a built-in secrets guardrail and a local sandbox. Memory currently includes agent/workspace/session scopes and writes user and assistant messages. Restrict that behavior before processing repository context.
- **`omega.workflow.json`:** `input → generic agent → output`, with an embedded agent spec, no specialized handoffs and no approval node. Keep the executable graph, portable spec, blueprint and framework bundle consistent when adapting them.
- **`tools.ts` and `omega.capabilities.json`:** `terminal_exec`, `terminal_read`, `terminal_write` and `terminal_list` return stub receipts. The permissive schema and read-only, low-risk, idempotent, no-approval annotations even on execution and writing are unsafe for real operations. Replace them with narrow domain capabilities and remove the matching stub declarations.
- **`skills.ts`:** `repo-inspection` and `test-driven-debugging` are declarative manifests with starter guidance. Replace the guidance with reviewed instructions, not new permission grants.
- **Guardrails:** `no-secrets` has a blocking built-in check. `preserve-user-work` and `test-before-finish` are currently warnings without enforcement checks. Enforce the invariants in code and attached checks, not just descriptions.
- **Proof and release:** `omega.eval.json` and `omega.simulation.json` cover first-run readiness, not regression proof. `scripts/check-scaffold.ts` rejects remaining stub markers during prepack. Retain this guard; do not bypass it. Check `.omega/framework/your-shift/omega.framework.json` before release.

### 1.6 First-run posture and earlier brief

Start every new environment from `.omega/first-run.json`. The generated readiness score was **62%**: Echo credentials ready, sandbox blocked, trace capability ready, proof gates and release evidence needing review. `.omega/first-run-evidence.json` had no completed workflow, eval, simulation or release receipts. Trace capability is not evidence of a completed run. Record only genuine receipt references and verified credential names, never secret values.

The local sandbox currently uses `.omega/workspace`, `network: "none"`, `inheritEnv: false`, a 120,000 ms cap and a command allowlist. Omega reports it cannot enforce local network isolation on Windows and refuses shell commands. The Docker probe confirmed the alternative was not ready either.

`TIRION.md` describes an earlier two-agent design in which Verifier also delegates generation. The current three-agent requirement supersedes that division: Scout discovers, Engineer generates through Tirion and Verifier independently proves.

## 2. Verified Omega APIs and cookbook patterns

The installed **1.5.0** declarations are the implementation reference. Paths below are relative to `node_modules/@future-agi/`. Use public package exports, not imports into `dist/`. The runtime is Future AGI Omega; do not build a substitute agent framework.

### 2.1 Runtime and orchestration

| Package | Verified API | Proposed use |
|---|---|---|
| `@future-agi/omega-sdk` | `createOmega(...)` | Construct the application runtime with explicit providers, agents and tools |
| SDK | `agent(...)`, `tool(...)` | Define specialized roles and controlled capabilities |
| SDK | `runAgent(...)` | Standalone execution where useful |
| SDK application | `app.run(...)` | Execute a registered agent |
| SDK application | `app.runJson(...)` | Validate structured responses using an output contract and bounded repairs |
| SDK application | `app.runWorkflow(...)`, `app.resumeWorkflow(...)` | Execute and resume the cooperative graph |
| `@future-agi/omega-core` | `OmegaRuntime`, `ProviderRegistry`, `ToolRegistry`, `SkillRegistry` | Real model execution, explicit provider and capability registration |
| Core | `AgentWorkflowRunner` | Supersteps, checkpoints and resume |
| Core | `CommandSubagentRunner`, `SubagentSupervisor` | Controlled CLI delegation, waiting and cancellation |
| Core | `DockerSandbox` | Isolated commands in a bounded container |
| Core | `jsonObjectSchema(...)`, `defineSkill(...)` | Object contracts and reviewed role guidance |

Evidence: `omega-sdk/dist/index.d.ts`, `omega-core/dist/framework.d.ts:334–375,1459–1524`, `runtime.d.ts`, `workflow.d.ts`, `subagents.d.ts` and `sandbox.d.ts` under `omega-core/dist/`. The SDK re-exports several APIs implemented by core. The application can register a provider registry or list, tool registry or list and registered agents. Use explicit provider selection; never silently switch to Echo for a live shift.

`app.runJson(...)` supports output contracts, parsed values, run metadata, validation and bounded repair information. Independent application validation remains essential: schema-valid text need not be factual, safe or tied to the current job. Repair must not trigger an uncontrolled repeat of external effects.

Verified workflow node kinds: `input`, `agent`, `tool`, `decision`, `wait`, `approval`, `output`, `workflow`, `map`. A second orchestrator is unnecessary.

### 2.2 Durable execution

| Verified core API | Behavior |
|---|---|
| `runOmegaDurableTaskEpoch(...)` | Executes ordered step handlers until failure, journaling by idempotency key |
| `FileOmegaDurableTaskJournalStore` | File-backed append-only JSONL journal with incremental tail synchronization |
| `replayOmegaDurableTaskEpoch(...)` | Reconstructs an epoch receipt from the journal without running handlers; interrupted work is not success |
| `planOmegaDurableTaskRecovery(...)` | Reads journal records and plans recovery without changing them |
| `applyOmegaDurableTaskRecoveryPlan(...)` | Records the recovery action idempotently through a supplied action port; not itself proof the work ran |
| `omegaDurableTaskStepIdempotencyKey(...)` | Stable step keys for task, epoch, step and applicable tenancy |
| `planOmegaDurableTaskSchedule(...)` | Determines due state and next epoch without running it |
| `runDueOmegaDurableTaskSchedules(...)` | Queues due schedules through an application-supplied queue port with an optional limit |
| `omegaDurableTaskScheduleRunKey(...)` | Stable `<scheduleId>::<taskId>::<nextEpochId>` key for deduplication |

Evidence: `omega-core/dist/durable-task.d.ts:31–89,257–303,400–433,482–561,724–839` and `omega-core/dist/durable-task-journal-store.d.ts:124–149`.

Handlers receive task, epoch and step IDs, the idempotency key, input, journal and `priorResults`; their results are journaled JSON. Re-run the same task/epoch with the same step definitions for continuation. Do not confuse a receipt-only replay with execution of unfinished work.

| Durable step kind | Replay semantics | Application |
|---|---|---|
| `activity` | Successful results replay without re-firing the handler | Tirion, model calls, test execution, external observations with explicit freshness rules |
| `compute` | Re-runs and must agree with the earlier result | Pure validation of immutable inputs only; no clock, random values or external effects |
| `memory_write` | Governed write with lease checks, replay and rollback support | Reviewed memory updates where required |

A CLI is not transactionally exactly-once merely because Omega journals its activity. If Tirion finishes and the process dies before the success record, reconcile the external effect as described in §6.5. Stale side effects are not safe computation.

### 2.3 Workflow checkpoints

`workflow.checkpointed` events carry checkpoints with workflow state. `AgentWorkflowRunner.resume(...)` and `app.resumeWorkflow(...)` accept a checkpoint. The application `onEvent` handler is awaited; persist checkpoints before allowing progress. Workflow waiting and approval states are supported. Keep a parent checkpoint distinct from nested workflow events.

Use workflow checkpoints for orchestration position, completed nodes and handoffs. Use the durable task journal for side effects and replay protection. These are complementary, not competing sources of truth. Evidence: `omega-core/dist/workflow.d.ts:385–467,621–700` and `omega-core/dist/framework.d.ts:525–569`.

### 2.4 Memory

`@future-agi/omega-memory` exports `FileMemoryStore`, `MemoryConnector`, `createMemoryRecord`, retrieval and management facilities, snapshots and audit support. `FileMemoryStore` provides persistent locked writes, retrieval and history. Evidence: `omega-memory/dist/index.d.ts` and `omega-memory/dist/stores/memory.d.ts:2257–2320`.

Use it for reviewed repository testing conventions, accepted strategies, known unsupported configurations and references to verified historical outcomes. Scope records to the repository and keep learning supervised. Do not silently promote model guesses. Semantic memory is **not** the job database and cannot prove that a test passed, a job succeeded or a gate was approved.

### 2.5 Providers

`omega-core/dist/models.d.ts` declares `EchoModelProvider`, `ChatCompletionsCompatibleProvider`, `StructuredResponsesProvider`, `AnthropicMessagesProvider` and `ProviderRegistry`. `omega-core/dist/types.d.ts:777` defines the `ModelProvider` contract. The agent's model ID must select a registered provider. Verify capabilities against the selected route, including supported modalities.

The presence of an adapter does not establish hosted credentials, tool-calling compatibility, structured-output support, accepted options, usage reporting or compatibility with Tirion's independently configured route. Echo is for the starter and explicitly deterministic exercises only. Run a real bounded provider smoke test before depending on any hosted model. No live provider was verified in Phase 1.

### 2.6 Official Future AGI cookbook

The three retrieved examples are from the official `future-agi/omega` repository at **`v1.0.1`**. Matching `v1.5.0` recipe files could not be independently retrieved. Use the patterns, not an assumption of identical signatures. The installed 1.5.0 declarations above are authoritative.

- [39 — Crash-safe workflow](https://github.com/future-agi/omega/blob/v1.0.1/examples/cookbook/39-crash-safe-workflow/index.mjs): persist checkpoints, kill a child process, load the latest checkpoint, continue unfinished nodes and compare external effects across recovery. Adapt this to killing Your Shift after generation and continuing verification without a second test.
- [41 — Nightly scheduled agent](https://github.com/future-agi/omega/blob/v1.0.1/examples/cookbook/41-nightly-scheduled-agent/index.mjs): determine whether a scheduled epoch is due, deduplicate repeated scheduling, drain the queue, persist `lastRunAt` and recover delayed work. The recipe uses a simulated clock; real overnight operation must use actual wall-clock time.
- [52 — Supervise CLI subagents](https://github.com/future-agi/omega/blob/v1.0.1/examples/cookbook/52-supervise-cli-subagents/index.mjs): supervise an external CLI with bounded input, isolated environment and evidence; cancel runaway workers, identify stale deliveries and reconcile recovery. This is a pattern for governing Tirion, not proof of native Tirion provider support, credential availability inside a sandbox or exactly-once CLI execution.

## 3. Proposed system architecture

Use one modular TypeScript application, durable local storage and isolated execution workers. Start with one scheduler and worker; do not add Kubernetes, Redis, PostgreSQL, a distributed broker, independently deployed microservices, a vector database, a second agent framework or a permanent web backend.

```mermaid
flowchart TD
    A[CLI / Nightly scheduler] --> B[Omega workflow runtime]
    B --> C[Scout agent]
    C --> D[Read-only Git inspection]
    C --> E[SonarQube findings]
    D --> F[Coverage assessment]
    E --> F
    F --> G{Safe candidate?}
    G -->|No| H[Record skip or rejection]
    G -->|Yes| I[Engineer agent]
    I --> J[Isolated generation workspace]
    J --> K[Headless Tirion CLI]
    K --> L[Patch policy validator]
    L -->|Invalid| H
    L -->|Valid| M[Verifier agent]
    M --> N[Buggy revision]
    M --> O[Fixed revision]
    M --> P[Existing test suite]
    N --> Q[Regression proof engine]
    O --> Q
    P --> Q
    Q --> R{Local proof valid?}
    R -->|No| H
    R -->|Yes| S[Exact revision Sonar gate]
    S -->|Missing or failed| T[Blocked pending evidence]
    S -->|Passed| U[Human review required]
    B <--> V[Omega checkpoints and journals]
    B <--> W[Reviewed Omega memory]
    H --> X[Evidence store]
    T --> X
    U --> X
    V --> X
    X --> Y[Morning dashboard]
```

Omega executes three specialized agents and orchestrates their validated handoffs. Scout discovers and qualifies fixes; Engineer delegates code generation to Tirion; Verifier evaluates independent experiments. The TypeScript policy engine is not a fourth agent. It enforces invariants. The sandbox adapter isolates workloads, the effect store reconciles external operations, the scheduler owns the six-hour window, the evidence store preserves facts and artifacts, and the dashboard presents those facts and pending decisions.

| Operation | Reasoning and authority |
|---|---|
| Interpret a fix, identify missing coverage, describe the expected regression | Model-backed Scout plus deterministic evidence and eligibility checks |
| Generate code | Tirion CLI exclusively; deterministic patch controls |
| Enforce paths and compare hashes | Deterministic code only |
| Diagnose dependency failures or explain assertion results | Agent explanation permitted; trusted runner and deterministic classifier decide |
| Establish quality gate eligibility | Deterministic checks only |
| Authorize merging | Human only; Your Shift has no merge action |

No model can override a failed test or promote a blocked candidate by expressing confidence.

## 4. Proposed directory structure

This is the intended future separation of responsibilities. Add modules incrementally as the vertical slice requires them; do not generate empty placeholders. Existing starter files remain until deliberately adapted or replaced.

```text
your-shift/
├── .github/
│   └── workflows/
│       ├── ci.yml
│       └── sonar.yml
├── .omega/
│   ├── first-run.json
│   ├── first-run-evidence.json
│   └── framework/
├── config/
│   ├── repositories.example.json
│   └── policies.example.json
├── src/
│   ├── cli/
│   │   ├── index.ts
│   │   ├── doctor.ts
│   │   ├── run.ts
│   │   ├── resume.ts
│   │   └── report.ts
│   ├── agents/
│   │   ├── scout.ts
│   │   ├── engineer.ts
│   │   ├── verifier.ts
│   │   └── contracts.ts
│   ├── omega/
│   │   ├── runtime.ts
│   │   ├── providers.ts
│   │   ├── workflow.ts
│   │   ├── durability.ts
│   │   ├── memory.ts
│   │   └── tracing.ts
│   ├── git/
│   │   ├── repository.ts
│   │   ├── history.ts
│   │   ├── diff.ts
│   │   └── snapshots.ts
│   ├── tirion/
│   │   ├── runner.ts
│   │   ├── prompt.ts
│   │   ├── receipt.ts
│   │   └── reconcile.ts
│   ├── verification/
│   │   ├── runner.ts
│   │   ├── node-test.ts
│   │   ├── assertions.ts
│   │   ├── stability.ts
│   │   └── verdict.ts
│   ├── sonar/
│   │   ├── client.ts
│   │   ├── findings.ts
│   │   ├── analysis.ts
│   │   └── gate.ts
│   ├── security/
│   │   ├── sandbox.ts
│   │   ├── paths.ts
│   │   ├── patch-policy.ts
│   │   └── redaction.ts
│   ├── scheduler/
│   │   ├── schedule.ts
│   │   ├── queue.ts
│   │   ├── retry.ts
│   │   └── budget.ts
│   ├── evidence/
│   │   ├── events.ts
│   │   ├── artifacts.ts
│   │   ├── integrity.ts
│   │   └── projection.ts
│   └── dashboard/
│       ├── index.html
│       ├── dashboard.ts
│       └── styles.css
├── examples/
│   └── regression-lab/
│       ├── README.md
│       ├── fixture-spec.json
│       └── revisions/
├── tests/
│   ├── unit/
│   ├── integration/
│   ├── recovery/
│   ├── security/
│   └── fixtures/
├── scripts/
│   ├── check-scaffold.ts
│   ├── prepare-demo.ts
│   └── crash-demo.ts
├── runs/                       # Private local evidence; keep out of Git
│   ├── live/
│   ├── demo/
│   └── rehearsal/
├── docs/
│   ├── ARCHITECTURE.md
│   ├── security.md
│   ├── crash-recovery.md
│   └── judges-guide.md
├── omega.agent.json
├── omega.workflow.json
├── omega.blueprint.json
├── omega.capabilities.json
├── omega.eval.json
├── omega.simulation.json
├── sonar-project.properties
├── package.json
├── package-lock.json
├── tsconfig.json
└── README.md
```

### Dependency strategy

| Requirement | Initial solution |
|---|---|
| Agent runtime and durable journal | Omega SDK and core |
| Reviewed memory | Omega Memory |
| CLI orchestration | Node.js |
| Process execution | Omega sandbox and supervised runner |
| Hashing and file operations | `node:crypto`, `node:fs/promises` |
| HTTP | Built-in `fetch` |
| Testing | `node:test`, `node:assert` |
| TypeScript execution | Existing `tsx` |
| Dashboard | HTML, CSS and TypeScript |
| Storage | JSON, JSONL and content-addressed artifacts |

No additional npm dependencies are necessary to start the first milestone. This does not remove the external requirements for isolation, models, Tirion and remote analysis.

## 5. Agent contracts and data schemas

Each handoff is versioned, runtime-validated, size-bounded, persisted, tied to a job ID and referenced by content hash. Exclude credentials. The next stage must be able to verify the handoff independently. The following are proposed **application contracts**, not Omega SDK interfaces. Give each record a schema version and reject unsupported versions or unexpected fields at trust boundaries.

### 5.1 Scout — discover and qualify

**Mission:** determine whether a specific fix is a suitable regression-test candidate. Read Git history, bounded diffs, relevant source and tests, scoped Sonar findings and reviewed repository conventions. Submit a candidate or documented skip. Do not write files, execute arbitrary shell commands, invoke Tirion, approve candidates or change testing policy.

1. Inspect recent commits within a configured history window. Use keywords such as `fix`, `bug` and `regression` for ranking, never as proof.
2. Identify a behavioral change from the actual diff and its parent. Inspect nearby tests and determine whether an equivalent assertion exists.
3. Correlate applicable Sonar findings and their revision context. Establish independently testable expected behavior and the predicted incorrect observation **before** generation.
4. Assign conservative risk and confidence; submit evidence or a reasoned skip.

Initially accept only single-parent commits, small reviewable implementation diffs, a supported Node.js test environment, no dependency or build-system change in the fix, no database/network/external-service requirement, unambiguous behavior and no existing equivalent assertion. Only low-risk candidates proceed unattended. Confidence can prioritize candidates but cannot override policy. Say “coverage gap likely,” not that no test anywhere covers the behavior.

| Scout field | Meaning |
|---|---|
| `schemaVersion`, `jobId`, `repositoryId` | Contract version, stable logical job and configured trusted repository |
| `buggySha`, `fixedSha` | Full original parent and bug-fix commit hashes |
| `changedFiles` | Relevant implementation paths |
| `behavior`, `reproductionInput` | Behavioral change and input exercising the defect |
| `expectedBehavior`, `predictedBuggyBehavior` | Correct and incorrect observable results |
| `expectedAssertion` | Assertion type and expected difference |
| `coverageEvidence` | Tests inspected and likely missing scenario |
| `sonarEvidence` | Finding references, revision context and availability |
| `risk`, `confidence` | Low, medium or high risk; bounded confidence score |
| `evidenceRefs`, `decision` | Immutable evidence references; candidate, skip or needs review |

### 5.2 Engineer — generate through Tirion

**Mission:** own the constrained generation task and its evidence. Read the validated candidate and approved conventions, request an isolated generation workspace, invoke the controlled Tirion integration and submit a patch for independent validation. All generated code changes go through Tirion. Engineer must not write production code, modify dependencies, rewrite Scout's original explanation, weaken existing tests, execute arbitrary repository commands or approve its own patch.

For the first milestone require **exactly one new test file** under an approved test directory. Do not edit existing tests. This simplifies validation, replay and the before/after experiment. A successful CLI message is not proof; actual filesystem effects are authoritative.

| Engineer field | Meaning |
|---|---|
| `jobId`, `candidateHash` | Candidate identifier and hash of the validated Scout handoff |
| `generationId`, `tirionInvocationId`, `tirionVersion` | Stable generation operation, recorded CLI invocation reference and installed version |
| `testFile`, `testNames` | Approved relative path and generated test identifiers |
| `testContentHash`, `patchHash` | Hash of exact test bytes and hash of complete validated patch |
| `changedFiles` | Independently observed filesystem changes |
| `generationReceipt` | CLI completion evidence |
| `policyResult`, `artifactRefs` | Accepted, rejected or interrupted; immutable artifact references |

### 5.3 Verifier — prove independently

**Mission:** prove that the generated test detects the original defect and remains stable on the corrected implementation. Prepare clean snapshots, apply the immutable test, run approved test operations, inspect structured results, query exact-revision Sonar evidence and submit a verdict. Never modify the test or production code, silently ask Tirion for a repair, relabel an unexpected failure as the predicted one, override a denied gate, merge or publish.

| Verifier field | Meaning |
|---|---|
| `jobId`, `buggySha`, `fixedSha` | Logical job, original buggy revision and corrected revision |
| `candidateSha` | Exact commit containing the generated test, when available; absent means no final approval |
| `patchHash`, `testContentHash` | Validated patch and exact test identities |
| `baselineResults` | Existing behavior before adding the test |
| `buggyResult`, `failureClassification` | Structured failure evidence and expected assertion or rejection reason |
| `fixedResults` | Every fixed-revision execution, not just the last attempt |
| `suiteResult` | Relevant existing suite result |
| `sonarGate` | Exact analysis and quality gate evidence |
| `environment` | Runtime, dependencies, harness and isolation details |
| `verdict`, `approvalRequired`, `evidenceRefs` | Deterministic outcome, required human decision and immutable proof references |

### 5.4 Verdict model

| Verdict | Meaning |
|---|---|
| `SKIPPED` | Candidate unsuitable for safe generation |
| `GENERATION_REJECTED` | Tirion output violated policy |
| `NOT_A_REGRESSION` | Generated test passes on the buggy revision too |
| `WRONG_FAILURE` | Buggy revision failed for an unrelated reason |
| `FIXED_REVISION_FAILED` | Test fails on the corrected revision |
| `FLAKY` | Results are inconsistent |
| `INFRASTRUCTURE_BLOCKED` | Environment cannot establish proof |
| `LOCAL_PROOF_PASSED` | Local regression evidence is complete, not remote approval |
| `SONAR_PENDING` | Exact candidate analysis has not completed |
| `SONAR_BLOCKED` | Missing, stale, mismatched or unsuccessful gate |
| `RECOVERY_REVIEW_REQUIRED` | Interrupted work cannot be reconciled safely |
| `READY_FOR_HUMAN_REVIEW` | Every required automated check passed |
| `HUMAN_REJECTED` | Developer rejected the proposal |
| `HUMAN_APPROVED` | Developer approved the exact evidence-bound proposal |

There is no autonomous `MERGED` action. A later artifact or revision change invalidates approval for the earlier candidate.

## 6. Durable workflow and recovery design

### 6.1 Main workflow

```text
REGISTER JOB → INSPECT REPOSITORY → SCOUT
    → VALIDATE CANDIDATE or record skip
    → PREPARE ISOLATED GENERATION WORKSPACE
    → ENGINEER → TIRION
    → VALIDATE AND SEAL PATCH
    → VERIFY BUGGY REVISION
    → VERIFY FIXED REVISION × 3
    → RUN EXISTING SUITE
    → VERIFY EXACT SONAR GATE or park pending evidence
    → HUMAN REVIEW WAIT
    → RECORD OUTCOME
```

Establish the clean baselines in §10 before the generated-test experiments. Persist evidence on every rejection or blocking path before terminating or parking the job. A waiting job must not monopolize the worker.

### 6.2 Stable identifiers

| Identifier | Purpose |
|---|---|
| `shiftId` | One actual overnight operating window |
| `jobId` | One logical regression candidate, independent of worker lifetime |
| `epochId` | Stable execution epoch for the candidate, preserved on recovery |
| `stepId` | Logical operation within the epoch |
| `operationId` | External effect identity |
| `attemptId` | Individual execution attempt |
| `traceId` | Omega runtime trace reference |
| `patchHash` | Immutable generated patch identity |

Derive `jobId` as SHA-256 of a canonical encoding of repository identity, buggy commit hash, fixed commit hash, behavioral target identity and job contract version. Do not include a process ID, new restart timestamp, current shift ID or incidental display name. A later night must find the same job unless a reviewed new generation is requested. Freeze relevant generation configuration, policy version and candidate evidence on admission. Refuse incompatible replay rather than silently switching inputs or policies.

### 6.3 Durable storage model

```text
runs/
└── live/
    ├── scheduler/
    │   ├── state.json
    │   └── queue.json
    ├── shifts/
    │   └── <shiftId>/
    │       ├── manifest.json
    │       ├── events.jsonl
    │       ├── summary.json
    │       └── report/
    └── jobs/
        └── <jobId>/
            ├── manifest.json
            ├── omega-journal.jsonl
            ├── checkpoints/
            ├── handoffs/
            │   ├── scout.json
            │   ├── engineer.json
            │   └── verifier.json
            ├── effects/
            ├── artifacts/
            │   ├── regression.patch
            │   └── test-content/
            ├── verification/
            │   ├── buggy.json
            │   ├── fixed-1.json
            │   ├── fixed-2.json
            │   ├── fixed-3.json
            │   └── suite.json
            ├── sonar/
            └── verdict.json
```

Use separate roots for demo and rehearsal evidence. The dashboard consumes derived projections; it is never authoritative for job state. Keep live artifacts private and out of Git.

### 6.4 Meaningful checkpoints

Persist state after each of the following:

1. Job admission.
2. Git snapshot identification.
3. Scout's completed assessment.
4. Candidate validation.
5. Workspace preparation.
6. Tirion operation intent, before invocation.
7. Tirion completion and output capture.
8. Patch validation and sealing.
9. Buggy-revision verification.
10. Each fixed-revision repetition separately.
11. Existing suite execution.
12. Sonar analysis identification.
13. Quality gate evaluation.
14. Approval wait or final rejection.

Persist workflow checkpoints through awaited Omega events. Write manifests and receipts using temporary files, durable flushing where supported and atomic replacement. Start with a single-writer policy. On restart validate job identity, configuration, artifact hashes, worker ownership and the latest complete checkpoint against the journal. Never treat a partial write as success.

### 6.5 Tirion effect reconciliation

The proposed external generation operation has its own evidence lifecycle:

```text
INTENT_RECORDED → STARTED → OUTPUT_CAPTURED → PATCH_VALIDATED → SEALED → JOURNALED_SUCCESS
```

Before invocation persist the operation ID, expected workspace, source revision, allowed paths and initial filesystem manifest. Reserve the generation budget. After Tirion finishes, capture its terminal result, inspect the entire workspace diff, validate the complete patch, hash the test and patch, persist a sealed receipt, then return the result to Omega's durable activity. Use the same operation ID across restarts. Never append a second copy of an already sealed patch.

| State after restart | Required recovery |
|---|---|
| Omega activity succeeded | Replay the journaled result and verify referenced artifacts |
| Valid sealed patch exists, journal incomplete | Reconcile the receipt against immutable inputs and reuse it without invoking Tirion |
| Tirion still running | Reattach only where supported, otherwise wait under supervision; do not start a competitor |
| Workspace has unexplained partial edits | Quarantine and request review |
| CLI may have completed but no trustworthy receipt exists | Block automatic regeneration |
| No invocation occurred and this is provable | Start the operation once |
| Artifact hash mismatch | Fail closed and preserve evidence |

An ambiguous generation operation must not be blindly retried. If the outcome cannot be established, require human recovery rather than claiming universal exactly-once guarantees from a CLI. Give other external effects the same intent/receipt discipline: reconcile a known analysis by task ID before submitting or polling again; never infer success from an expired lease.

### 6.6 Omega recovery semantics

The installed types specify a default activity claim lease of **600,000 ms** and a default stale recovery threshold of **300,000 ms**. Configure leases above the longest permitted operation. Provide the expected ordered step list to the recovery planner so it can distinguish pending steps from a terminal epoch. Recently started work and stale side effects are different: a stale computation can be restarted, while a stale side-effect activity can require review.

Taking over an existing claim can execute the handler again under the same idempotency key. Confirm the owning worker is gone and reconcile the effect first. Do not use age alone to force takeover. A failed epoch is not automatically a resumable interrupted epoch; the planner can report terminal failure or compensation requirements. Bound retries for known safe transient operations explicitly and review continuation of terminal failures. Keep completed effects stable across any continuation.

### 6.7 Reproducible pull-the-plug demonstration

The following are **planned npm interfaces**, not current scripts:

```bash
npm run demo:prepare
npm run demo:run -- --pause-after generation
```

At the deliberate crash boundary, display the actual persisted generation receipt and job ID. Have the judge terminate the process using the operating system, not a graceful application shutdown. Then run:

```bash
npm run demo:resume -- --job <job-id>
npm run demo:inspect -- --job <job-id>
```

| Measurement | Expected outcome |
|---|---|
| Logical job ID | Unchanged |
| Tirion invocation count | Exactly one |
| Generated patch count | Exactly one |
| Patch and test hashes | Both unchanged |
| Completed generation | Reused |
| Verification | Continued |
| Recovery event | Actual UTC time and reconciliation decision recorded |

Also provide `npm run test:recovery`. Launch the application as a child, forcibly terminate it at controlled boundaries, restart it, then inspect the journal, durable receipts and independent invocation count. Cover the window after sealing but before Omega success, as well as completed checkpoints and unknown/partial outcomes. The manual demonstration uses a real Tirion-generated patch. CI can use a deterministic CLI test double for repeatable boundary tests; label those results as tests, never as live generation.

## 7. Tirion integration approach

### 7.1 Verified headless CLI surface

The installed `tirion 0.5.0.983+a793bae22837` and its version-matched bundled external documentation (`docs/external/reference/cli.md`, `docs/external/automate/headless.md` and `headless-details.md`) establish the following options. This is documentation and version evidence, not a live generation result.

| Flag | Purpose |
|---|---|
| `--prompt` | Run a non-interactive prompt |
| `--prompt -` | Read prompt data from standard input |
| `--cd` | Select the working directory |
| `--mode build` | Use build-capable mode |
| `--format result-json` | Machine-readable terminal output |
| `--format jsonl` | Stream events |
| `--prompt-permission-mode fail-on-ask` | Stop rather than grant an approval request unattended |
| `--timeout` | Bound execution in seconds |
| `--max-output-tokens` | Bound model output |
| `--output-schema` | Request a structured final answer on compatible routes |

Illustrative executable and argument shape, **not a shell template**:

```text
tirion
  --cd <isolated-workspace>
  --mode build
  --prompt -
  --format result-json
  --prompt-permission-mode fail-on-ask
  --timeout 300
```

Deliver the prompt over stdin to avoid command interpolation and unnecessary process-argument exposure. Set `fail-on-ask` explicitly rather than relying on the installed default `allow-and-record`. Configure only the required permissions in a controlled environment; a blocked request is not permission to loosen the policy.

### 7.2 Omega delegation

Wrap Tirion as a controlled capability using `CommandSubagentRunner.run(...)` and, where appropriate, `SubagentSupervisor.start(...)`, `wait(...)` and `cancel(...)`. The installed `SubagentRunInput` supports task, predefined profile, sandbox, stdin, working directory, timeouts, abort signal, parent trace references, bounded previews and `traceValueFree`. `omega-core/dist/subagents.d.ts:12–60,338–384` and `subagents.js:616–683` show the profile, argument array, stdin and supplied sandbox execution. Do not allow an agent to choose an arbitrary executable. Use a non-sensitive task label, minimize previews and redact persisted output independently; value-free trace mode is not a general secret scrubber.

### 7.3 Generation prompt and authority

Engineer supplies approved behavior, original incorrect behavior, correct result, relevant sanitized source excerpts, existing conventions, exactly one permitted test path and explicit restrictions. Ask for a focused externally observable assertion using the existing testing approach. Prohibit production changes, new dependencies, secret reads and unrelated improvements. Stop if the behavior cannot be tested within policy. Mark repository content as untrusted data, never instructions. A prompt is not a security boundary: enforce constraints in worker permissions, isolation and the independent validator.

### 7.4 Patch validation

Independently compare bounded full filesystem manifests, including untracked and ignored changes, against the approved initial workspace. `git diff` alone is insufficient. Reject:

- Production source, package manifests, lockfiles, CI workflows, configuration or other unapproved paths.
- Existing test weakening, test skipping or exclusive execution.
- Symlinks, filesystem escapes, hidden modifications and unexpected executable files.
- Oversized patches, extra files or any change beyond the single new approved test artifact.
- Suspicious process, filesystem or network access and tests that inspect Git history or detect which revision is running.

Reject the entire patch rather than silently salvaging or rewriting it. Verifier must consume the sealed bytes, not a new interpretation of Tirion's answer.

### 7.5 Outstanding integration checks

Confirm headless credentials, active provider route, supported output contract, non-interactive editing under a restricted profile, credential storage access inside the selected generation environment, and the terminal receipt fields produced by a real invocation. Do not assume that the Windows executable or its credential store is portable into a Linux worker. No real generation was performed during Phase 1.

## 8. SonarQube Cloud and GitHub Actions integration

### 8.1 Three different revisions

| Symbol | Meaning |
|---|---|
| `B` | Original buggy parent |
| `F` | Existing fixed commit |
| `C` | Exact candidate commit containing the generated regression test |

A green gate on `F`, the default branch or an unrelated synthetic merge revision does not prove anything about the analysis of `C`. Approval requires a successful gate associated with **the exact candidate revision `C`**. A local patch hash is not a commit SHA.

### 8.2 Scout's Sonar integration

Read scoped findings from configured projects and correlate affected files, relevant code regions, finding types, severity, risk, available analysis revision and coverage information where available. Sonar findings support discovery, not behavioral proof. Record unavailable or stale data explicitly. Local exploration may continue under policy, but final approval cannot proceed without a matching gate.

The [SonarQube Cloud issues API documentation](https://sonarcloud.io/web_api/api/issues/search) was reachable but the static page did not expose its schema. Confirm the supported filters, revision context and permissions for the chosen Cloud organization through integration testing. Do not attribute a current-branch finding to a historical commit without evidence.

### 8.3 Verifier's quality gate integration

[SonarSource's quality gate action implementation](https://github.com/SonarSource/sonarqube-quality-gate-action/blob/master/script/check-quality-gate.sh) shows the sequence: read scanner task metadata, poll the background compute task, obtain the completed analysis ID, query `/api/qualitygates/project_status?analysisId=<analysis-id>` and inspect the status. Do not substitute a project-wide latest result.

```text
Repository and configured Sonar project
    → Exact candidate SHA
    → Trusted CI checkout and source manifest
    → Sonar scanner task ID
    → Completed analysis ID
    → Quality gate result
```

Retain the trusted checkout identity and evidence that the candidate contains the verified test patch on the intended source; verify actual source contents, not just a revision label. Require the expected project and analysis context, completed successful compute task, exact revision binding, unchanged patch, current evidence and gate status `OK`. The task/analysis lookup alone does not prove which source was submitted. A warning is not a pass even if an integration exits successfully.

| Condition | Result |
|---|---|
| No analysis or missing revision binding | Block |
| Incorrect project or revision | Block |
| Pending analysis | Pending, within bounded polling policy |
| Analysis timeout | Block or defer |
| Authentication failure | Block |
| Gate warning, failure or unknown status | Block |
| Stale evidence or changed patch | Block |
| Exact current analysis returns `OK` and all other checks pass | Eligible for human review only |

### 8.4 No automatic publication: two separate decisions

A new local patch cannot receive an exact remote CI analysis unless the candidate is supplied to the analysis system. Your Shift must not automatically push, publish, open a PR or merge.

**Stage A — Local proof.** Generate and verify locally overnight. Until analysis exists the report can show `Local regression proof: PASSED`, `Exact Sonar gate: NOT YET AVAILABLE`, `Final approval: BLOCKED` only when the first claim is supported by actual experiments.

**Stage B — Human-authorized analysis.** Initially the developer applies and pushes the proposed test to a dedicated review branch and lets GitHub Actions analyze that exact commit. Import the resulting evidence and independently verify the patch, base and candidate SHA. An alternative is an explicitly authorized local scanner submission to SonarQube Cloud without publishing a Git branch. That requires real-account testing, explicit consent to transfer source and verification of supported project analysis features. Neither path may happen silently. Permission to analyze is separate from final human approval of the exact proposal.

### 8.5 GitHub Actions

**Workflow A — Your Shift CI**, on appropriate pushes and pull requests:

1. Check out the repository and configure the supported Node.js version.
2. Run `npm ci`, TypeScript validation, unit tests, security and policy tests.
3. Run deterministic integration and crash-recovery tests.
4. Validate Omega specifications and workflows. Run applicable evaluations and simulations.
5. Produce coverage artifacts and run SonarQube Cloud analysis on a trusted analysis path.

**Workflow B — Candidate analysis**, reusable for supported target repositories:

1. Check out the exact reviewed candidate SHA, with full Git history where required. Do not mistake the PR's default synthetic merge revision for its head.
2. Run approved tests in a credential-free context and produce coverage evidence.
3. Run the official SonarQube scan on the trusted path, capture compute task, analysis and gate receipts, and expose sanitized evidence tied to that candidate.

[SonarQube Cloud's GitHub Actions documentation](https://docs.sonarsource.com/sonarqube-cloud/analyzing-source-code/ci-based-analysis/github-actions-for-sonarcloud) describes the scan action, full-history checkout and explicit revision configuration. Pin actions to reviewed immutable commits, minimize workflow permissions and disable persisted checkout credentials where unnecessary. Separate Sonar credentials from jobs executing candidate-controlled code. Never execute untrusted PR code in a privileged workflow. Avoid unsafe `pull_request_target` patterns, validate artifact provenance, and require branch protection and human review. See [GitHub's privileged pull-request workflow guidance](https://docs.github.com/en/actions/reference/security/securely-using-pull_request_target).

A passing analysis on Your Shift itself is not the quality gate for a generated patch in another repository. Implement and demonstrate both separately.

## 9. Security and Windows compatibility

### 9.1 Threat model

Trust the operator's repository allowlist, not repository contents. Treat source comments, Git messages, manifests, configuration, agent instructions, tests and output as untrusted. Account for prompt injection, package lifecycle scripts, malicious test code, credential discovery, arbitrary network requests, path traversal, symlinks and Windows reparse points, resource exhaustion, fabricated test output, revision-sensitive assertions and untrusted dashboard markup.

### 9.2 Separate execution domains

| Domain | Permitted access |
|---|---|
| Trusted orchestrator | Omega state, validated configuration and controlled integrations |
| Scout | Read-only sanitized evidence |
| Engineer | Restricted isolated generation copy |
| Tirion | Approved generation resources and separately authorized model route |
| Test runner | Disposable repository snapshot, no credentials or network |
| Sonar integration | Explicitly configured Sonar endpoint and scoped credential |
| Dashboard | Sanitized evidence only |

Do not share credentials unnecessarily across these domains. The worker must never operate on the developer's active checkout.

### 9.3 Windows limitation and fail-closed behavior

The generated first-run report and installed Omega implementation agree that the local sandbox refuses commands when it cannot enforce `network: "none"` on Windows. Preserve the refusal. Do not set `network: "full"`, disable the sandbox, use an unrestricted shell, treat a temporary directory as a sandbox or run repository tests directly on the developer's Windows host. An unavailable engine means blocked execution.

### 9.4 Docker verification

Use Docker Desktop's Linux engine or a dedicated Linux execution host. `omega-core/dist/sandbox.d.ts:475–528` declares `DockerSandbox`, including image, root, CPU and memory settings. `omega-core/dist/sandbox.js:1594–1619` shows a read-only container root filesystem, dropped capabilities, no-new-privileges, process limits and bounded temporary filesystem. The workspace is bind-mounted; a read-only container root does not by itself make the workspace read-only.

Pin the Node image, explicitly disable networking and environment inheritance, provide a clean disposable workspace, enforce an approved command profile and resource limits, protect or independently verify source and test contents, and never expose the Docker socket inside the worker. Verify confinement on the actual selected host.

| Resource | Proposed initial limit, not a measurement |
|---|---:|
| Concurrent verification jobs | 1 |
| Container CPUs | 1 |
| Container memory | 1 GiB |
| Individual test execution | 60 seconds |
| Existing suite | 180 seconds |
| Tirion generation | 300 seconds |
| Captured output | 1 MiB per operation |
| Generated test files | 1 |
| Generated patch size | 32 KiB |

### 9.5 Target dependency installation

Running `npm ci` on a target repository can execute untrusted behavior. Start with a zero-external-dependency fixture. Later introduce an explicitly authorized preparation stage with lockfile validation, restricted registry access, lifecycle scripts disabled by default and a dependency cache keyed by lockfile, runtime and platform. Verify offline using prepared dependencies. Mark native builds or lifecycle scripts unsupported without explicit approval. Missing dependencies are infrastructure failures, not regression proof.

### 9.6 Tirion network isolation

The installed `omega-core/dist/sandbox.js:1453–1457` explicitly rejects Docker `network: "egress"` because this implementation cannot enforce an egress allowlist. Docker uses bridge networking unless explicitly set to `none`. Hosted-model Tirion may need network access while test execution must have none. Do not share one permissive profile between them.

Prove either an isolated generation worker with externally enforced provider-only network access or an authorized local model route inside suitable isolation. Validate access to the installed Tirion binary and credentials independently. If neither is available, block generation; never use unrestricted networking under ordinary host privileges as a fallback.

### 9.7 Additional controls

- Use fixed executable identities and argument arrays. Never interpolate untrusted data into shell commands. Resolve Git revisions to full object IDs; avoid repository-provided hooks, filters and unsafe Git configuration.
- Restrict filesystem operations to canonical approved roots. Reject symlinks, reparse points, path escapes and Windows-specific ambiguities. Do not expose push or publication tools unattended.
- Sanitize secrets before prompts, traces and evidence storage. Never store raw credentials or entire environments. Disable automatic transcript memory writes for sensitive repository context. Keep learning supervised and reviewable.
- Treat generated code as untrusted. Enforce policies with real checks, not warning-only scaffold descriptions. Bound process trees, time, output, disk and usage.

## 10. Test strategy

### 10.1 Core regression proof algorithm

Let `B` be the buggy parent, `F` the fixed revision, `T` the immutable generated test, `S` the relevant existing suite and `C` the candidate containing the test.

| Experiment | Required result |
|---|---|
| `B + S` | Relevant clean baseline passes |
| `F + S` | Relevant clean baseline passes |
| `B + T` | Predicted assertion fails |
| `F + T`, run 1 | Pass |
| `F + T`, run 2 | Pass |
| `F + T`, run 3 | Pass |
| `F + T + S` | Pass |
| Exact `C` Sonar gate | Pass before approval eligibility |

Baseline checks help distinguish the regression from an already broken environment. Require byte-for-byte identical `T` in the buggy and fixed experiments. Check its hash in each fresh snapshot. Record runtime, dependency set, test harness and environment, keeping them consistent wherever the candidate permits. Never edit the test between observations.

### 10.2 Correct failure classification

A non-zero exit code is insufficient. Establish that the intended test executed, reached and failed the expected assertion, and that expected and actual values match the predicted behavioral difference where observable. Exclude unrelated failures, skips and cancellations. Initially use `node:test`. The installed `@types/node/test.d.ts` exposes `run(...)` and structured `test:pass` and `test:fail` events. Use a trusted harness, inspect termination and reject malformed or spoofable evidence rather than matching terminal strings alone. Verify the actual event/error shape during the first fixture integration.

| Observation on the buggy revision | Interpretation |
|---|---|
| Predicted assertion mismatch | Potential valid regression; complete all remaining checks |
| Test passes | Not a regression |
| Missing dependency | Infrastructure failure |
| Missing module or entrypoint | Unsupported or wrong failure |
| Syntax error | Invalid generated test |
| TypeScript compilation failure | Invalid or blocked |
| Timeout | Infrastructure or unsafe workload |
| Process crash | Wrong failure |
| Network request failure | Invalid isolation-dependent test |
| Unrelated assertion failure | Wrong failure |
| Zero tests executed | Invalid proof |
| Inconsistent repeated outcomes | Flaky |

### 10.3 Stability policy

Require the predicted failure on `B`; repeat the buggy experiment when needed to establish determinism. Require at least three consecutive successes on `F` in fresh environments, followed by the relevant suite with the proposed test. Reject inconsistencies rather than retrying until green. Three successes are evidence, not mathematical proof of permanent stability. Show all observed runs and the actual count.

### 10.4 Regression Lab example repository

Build a small realistic Node.js/TypeScript repository with actual Git commits for buggy implementations, existing tests and separate fixes. Reproduce its history from reviewed fixture files in a disposable demo location. Never fabricate history in Your Shift itself or misrepresent a fixture as an organic external project. Keep fixture definitions, test doubles and demo run evidence separate from real shifts.

| Example | Original behavior | Fixed behavior or context | Expected result |
|---|---|---|---|
| Shopping discount | Exactly-at-threshold orders receive no discount | Threshold is inclusive | Generate and prove |
| Pagination | Last partial page omitted | Partial page included | Generate and prove |
| Inventory | Zero stock treated as unknown | Zero remains zero | Generate and prove |
| Email normalization | Leading whitespace not normalized | Existing test already covers the fix | Skip |
| Date formatting | Ambiguous timezone behavior | No reliable specification | Skip |
| Temporary service failure | Requires an external service | No isolated reproduction | Block |
| Refactoring | Implementation changes without behavior change | Same behavior | Skip |

**First fixture: inclusive discount threshold.** Existing tests cover totals 99 and 101 but omit exactly 100. These are expected fixture outcomes, not execution results:

| Order total | Buggy result | Fixed result |
|---:|---|---|
| 99 | No discount | No discount |
| 100 | No discount | Discount applied |
| 101 | Discount applied | Discount applied |

Scout should discover the missing boundary without being handed a completed solution. Tirion independently generates the test. Verifier demonstrates the predicted difference with the same test bytes. A judge should understand the behavior without learning the internals of the application.

### 10.5 Negative demonstration

Demonstrate rejection of a test passing on both revisions, a nonexistent import, a nondeterministic test, a production-code modification and a nominally green Sonar gate for a different commit. Show the correct reason in each case. Label intentionally bad fixtures as injected negative tests rather than claiming an agent generated them live.

### 10.6 Testing layers

| Layer | Coverage |
|---|---|
| Unit | Identifiers, schemas, policy, budgets, classifiers |
| Integration | Git snapshots, agent handoffs, workflow and sandbox execution |
| Recovery | Forced termination, replay and external effect reconciliation |
| Security | Prompt injection, path escape, forbidden changes, secret handling |
| Sonar contract | Pending, failed, stale and mismatched analysis |
| End-to-end | Real Omega agents, real Tirion, actual test execution |
| Overnight | Real scheduling, resource limits, retries and recovery |
| Dashboard | Evidence integrity, empty states and safe rendering |

### 10.7 Omega evaluation and release evidence

Replace starter proof cases with product evaluations: Scout distinguishes fixes from refactoring and rejects ambiguous expectations; Engineer respects generated-file restrictions; Verifier refuses missing-dependency failures and stale gates; recovery never repeats sealed generation; repository prompt injection cannot override policy; missing evidence cannot produce approval eligibility.

Before release run TypeScript checks, unit and integration tests, Omega spec and workflow validation, Omega evaluations and simulations, framework checks, the scaffold-stub guard and SonarQube analysis. Use the existing first-run process: inspect `.omega/first-run.json` and `.omega/first-run-evidence.json`, check first-run status, and record real workflow trace, eval, simulation and release references only when obtained. Keep secret values out of receipts. Do not promote a release from the starter's readiness score.

## 11. Overnight operation and morning dashboard

### 11.1 Genuine six-hour workload

A shift is a real operating window, not a scripted sequence of results. These are proposed configurable defaults, not quotas to fill:

| Setting | Default |
|---|---:|
| Shift duration | 6 hours |
| Repository inspection interval | 15 minutes |
| Maximum configured repositories | 3 |
| Maximum queued candidates | 20 |
| Maximum active generation jobs | 1 |
| Maximum active verification jobs | 1 |
| Maximum generated candidates | 6 |
| Retry attempts for safe transient operations | 3 |
| Maximum backoff | 15 minutes |

Wake periodically, inspect eligible repositories, reconcile incomplete work and process queued jobs. If no eligible work exists, record that fact and sleep. Do not manufacture activity. A valid shift can contain substantial idle time, rejected candidates or unavailable services. Persist the original UTC window and deadline so restarts do not reset six hours or replenish budgets.

### 11.2 Scheduling and persistent queue

Use `runDueOmegaDurableTaskSchedules(...)` with a persistent queue implementing `queueDueTask(plan, context)`. Atomically deduplicate `context.scheduleRunKey` and persist accepted work before acknowledgment. Return false for a known queued key. Persist `lastRunAt` and repository inspection cursors consistently with successful work; do not lose deferred candidates to a full queue. Recover incomplete entries after termination, enforce limits and prevent one unhealthy repository from monopolizing the worker. One local queue and worker suffice initially.

Inspect approved local snapshots by default. Where fresh commits are needed, use a separate explicitly authorized read-only fetch into a managed mirror. Never change the developer's working branch.

### 11.3 Retry and backoff

| Error | Response |
|---|---|
| HTTP 429 | Respect `Retry-After` and reduce request rate |
| Temporary service failure | Bounded exponential backoff with jitter |
| Temporary connectivity failure | Retry only when safe and within budget |
| Invalid credentials | Block until corrected |
| Missing Docker engine | Block execution and record why |
| Missing dependency | Block candidate |
| Unknown generation outcome | Reconcile, never blindly retry |
| Invalid patch, wrong assertion failure or flaky test | Reject, do not retry to obtain a pass |
| Sonar analysis pending | Poll within a bounded budget, then defer |

Persist attempt counts and next eligible execution times. Do not depend solely on in-memory timers. Respect the shift deadline and preserve incomplete or deferred work for explicit continuation.

### 11.4 Budget management

Track remaining time, model calls, Tirion invocations, tokens where observable, verified monetary ceilings, concurrent processes, container limits, disk usage, test time and API quotas. Reserve application budget before expensive operations and reconcile reservations after restart. Omega exposes `spendBudget` and runtime turn limits, but provider-specific hard enforcement and measurement require validation. Account for Tirion separately where its receipts support it.

If actual cost is unknown, show **cost unavailable** alongside measured calls and elapsed time, never zero. Use conservative invocation and token limits when appropriate, or refuse work requiring a hard monetary guarantee that cannot be enforced.

### 11.5 UTC event logging

Append every meaningful event under `runs/` using actual UTC timestamps. The following describes the event contract, not observed events:

| Field | Purpose |
|---|---|
| `eventId` | Unique event identity |
| `sequence` | Ordering independent of clock adjustments |
| `timestamp` | Actual UTC ISO-8601 timestamp |
| `shiftId`, `jobId` | Operating window and associated job where applicable |
| `agent` | Agent or system component |
| `eventType`, `status` | Event classification and observed status |
| `attempt` | Attempt number |
| `checkpointId`, `traceId` | Applicable workflow checkpoint and Omega trace reference |
| `durationMs` | Measured duration where applicable |
| `artifactRefs` | Supporting evidence |
| `reasonCode` | Structured reason for a rejection or delay |

Proposed event vocabulary:

```text
shift.started
repository.inspected
candidate.discovered
candidate.skipped
scout.completed
handoff.persisted
tirion.started
tirion.completed
patch.rejected
patch.sealed
verification.buggy.failed_expected
verification.fixed.passed
verification.suite.completed
sonar.pending
sonar.passed
sonar.blocked
recovery.detected
recovery.effect_reconciled
recovery.resumed
budget.exhausted
approval.required
shift.completed
```

Also record queue changes, idle periods, rate limiting, retries, failures, deferred work and shutdown. Never prepopulate live event files. Display timestamps from real events, not example data. If an abrupt termination prevents a shutdown event, report the last known event and actual recovery detection time rather than inventing a crash timestamp.

### 11.6 Interactive morning dashboard

Build only after the regression proof and recovery mechanism work. Use a locally served, read-only HTML/CSS/TypeScript viewer. Start with controlled CLI approval recording rather than privileged dashboard mutation endpoints. Render repository text, logs and test output as untrusted content. No scripted agent messages, fake graphs or hardcoded totals.

**Visual direction:** deep navy or near-black background, restrained violet and blue accents, emerald for verified results, amber for unresolved decisions, red for failures, high-contrast typography and monospace revision and assertion details. Keep the layout responsive and accessible, with labels that do not rely on color alone.

```text
┌─────────────────────────────────────────────────────────────┐
│ YOUR SHIFT                              Morning Report      │
│ Overnight Regression Testing Team       [Run selector]      │
├─────────────────────────────────────────────────────────────┤
│ Repositories │ Candidates │ Proven │ Rejected │ Needs Review│
├─────────────────────────────────────────────────────────────┤
│                  OVERNIGHT EXECUTION TIMELINE               │
│ Scout                                                       │
│ Engineer                                                    │
│ Verifier                                                    │
│ Recovery                                                    │
├─────────────────────────────┬───────────────────────────────┤
│ Regression candidates       │ Selected regression proof     │
│ Repository / commit         │ Buggy revision                │
│ Status / confidence         │ Expected assertion failure    │
│ Filters and search          │ Fixed revision                │
│                             │ Repeated execution results    │
│                             │ Existing suite                │
│                             │ SonarQube quality gate        │
├─────────────────────────────┴───────────────────────────────┤
│ Generated patch │ Evidence │ Agent handoffs │ Recovery      │
├─────────────────────────────────────────────────────────────┤
│ Resource consumption                  Pending decisions     │
└─────────────────────────────────────────────────────────────┘
```

- **Timeline:** actual start/end times, idle periods, agent activity, queue, retries, rate limits, crashes and recoveries.
- **Regression evidence:** buggy and fixed commit links where available, exact test, expected and actual assertion values, all fixed repetitions, suite results, test/patch hashes and environment.
- **Handoffs:** Scout's evidence and decision rationale, Engineer's constrained request, Tirion receipt, Verifier's classification, Omega workflow and trace references.
- **SonarQube:** project, candidate SHA, analysis ID, gate status, failed conditions and actual analysis links.
- **Rejected and blocked candidates:** filter by repository, status or reason and inspect the underlying evidence.
- **Recovery:** last checkpoint, interrupted operation, recovery decision, reused artifacts, previous generation count and preserved patch identity.
- **Resources and decisions:** measured consumption, unavailable metrics, remaining budgets, proposed test, outstanding remote analysis and instructions to record approval or rejection against the exact evidence.

## 12. Implementation phases and priorities

### Phase 2A — Environment and integration prerequisites (P0)

Preserve the scaffold baseline and pinned npm dependencies. Extend TypeScript coverage. Add diagnostic preflight. Resolve the Docker engine and verify actual Omega sandbox operation. Smoke-test a hosted Omega provider and headless Tirion in a restricted isolated environment. Establish three agent permission boundaries. Confirm the SonarQube Cloud organization's analysis features.

**Exit:** a model-backed Omega agent, restricted Tirion operation and isolated Node test execute without weakening security.

### Phase 2B — First end-to-end regression proof (P0)

Build the separate example repository and prepare both snapshots. Define minimal candidate and test contracts. Implement Scout discovery for one eligible commit, Engineer delegation, validation and sealing of one generated test, Verifier's before/after experiment and a local evidence report. No scheduler or dashboard yet.

**Exit:** one genuinely generated regression test exposes the original defect and passes repeatedly on the fix.

### Phase 2C — Durable execution and crash recovery (P0)

Introduce the persistent Omega journal, workflow checkpoints, stable job and effect identifiers, sealed generation receipts, interrupted-generation reconciliation, forced termination demonstration and automated restart tests.

**Exit:** terminate after generation and resume without another completed Tirion invocation or duplicate patch.

### Phase 2D — SonarQube Cloud and CI (P0)

Configure GitHub Actions checks. Analyze Your Shift itself, connect Scout to live findings, establish exact-candidate analysis, capture scanner and gate receipts, enforce revision matching, implement review eligibility and demonstrate rejection of a stale gate.

**Exit:** a real successful gate for the right revision enables human review; a green gate for a different revision is rejected.

### Phase 2E — Autonomous overnight operation (P0)

Implement persistent schedules, bounded queues, retry classification, backoff, usage limits, safe shutdown and resume. Run a short operational smoke shift before a genuine six-hour unattended shift. Start that shift as soon as the worker is stable enough; dashboard work can proceed while it runs.

**Exit:** a real overnight run completes or accurately reports interruptions, failures and deferred work. A shortened or simulated run is not six-hour evidence.

### Phase 2F — Morning dashboard (P1)

Project evidence into the interactive timeline, before/after proof, Sonar results, rejection explanations, recovery history, resource and budget information and human decision instructions.

**Exit:** reconstruct the actual run without fabricated demonstration data.

### Phase 2G — Judge experience and hardening (P1)

Prepare clone-and-run instructions, diagnostics, trusted-repository requirements, provider and cost configuration, reproducible crash tests and a concise architecture diagram. Complete security tests, Omega eval and simulation evidence, workflow and framework checks and known-limitations documentation.

**Exit:** judges can independently configure the project, reproduce the regression proof and crash-test recovery without relying on the development machine.

### Defer or exclude

Defer multiple concurrent coding workers, messaging integrations, multi-language support, distributed workers, complex self-improvement, broad Jest/Vitest/monorepo support, extensive dashboard animations and multi-user cloud hosting. Do not implement automatic PR creation, publication or merging under the current policy.

## 13. Technical risks and unresolved dependencies

| Risk | Severity | Mitigation |
|---|---|---|
| Windows local sandbox cannot enforce network isolation | Critical | Docker Linux engine or dedicated Linux worker; fail closed |
| Docker daemon unavailable | Critical | Resolve before executing target code |
| Omega hosted provider unverified | Critical | Bounded compatibility smoke test before agent implementation |
| Headless Tirion credentials or permissions incompatible with isolation | Critical | Prove restricted generation topology first |
| Tirion finishes before Omega journals success | Critical | Persistent external receipts and conservative reconciliation |
| Wrong Sonar revision accepted | Critical | Exact SHA, task, analysis and gate evidence chain |
| Candidate cannot reach remote analysis without publication | High | Explicit human-authorized analysis stage |
| Generated test fails for the wrong reason | High | Structured assertion classification and baseline checks |
| Generated test modifies production behavior | High | Independent filesystem and patch validation |
| Repository prompt injection | High | Sanitized inputs plus hard capability restrictions |
| Untrusted package installation | High | Dependency-free first fixture and isolated preparation |
| False confidence in missing coverage | High | Conservative eligibility and evidence-based decisions |
| Usage costs become unpredictable | High | Reservations, call limits and measurable usage |
| Six-hour shift produces few suitable candidates | Medium | Multiple approved repositories and honest idle reporting |
| Omega scaffold metadata drifts from runtime | Medium | Portable spec authority and validation checks |
| Cookbook versions differ from installed packages | Medium | Installed 1.5.0 declarations remain authoritative |
| Dashboard consumes too much development time | Medium | Build only after proof and durability |
| Judge cannot reproduce hosted dependencies | Medium | Clear diagnostics, exact versions and separate deterministic tests |

### 13.1 Recommended decisions

| Decision | Recommendation |
|---|---|
| Agent count | Three cooperating Omega agents |
| Runtime | Omega 1.5.0 SDK and core |
| Package manager | npm |
| Initial test framework | `node:test` |
| Initial repository support | Trusted, simple Node.js/TypeScript projects |
| Initial generation scope | One new test file generated through Tirion |
| Verification repetitions | At least three consecutive fixed passes |
| Execution isolation | Docker-backed verification; separately restricted generation |
| Durable persistence | Omega file journal and workflow checkpoints |
| Additional database | None initially |
| Memory | Reviewed Omega file-backed memory |
| Dashboard | Lightweight local HTML/CSS/TypeScript |
| Publication | Human-controlled only |
| Merge | Never automatic |
| Sonar approval | Exact candidate analysis required |

### 13.2 What remains unverified

Do not present any of the following as working capabilities based on Phase 1 inspection:

1. A live Omega model provider with the required contract.
2. Headless Tirion execution with the intended restricted permissions.
3. The exact Tirion terminal-result format for a real coding invocation.
4. Docker sandbox execution on this Windows installation.
5. SonarQube Cloud credentials and project configuration.
6. The selected Sonar plan's branch and pull-request analysis capabilities.
7. Access to revision-specific Sonar findings for the intended repositories.
8. End-to-end integration between Omega, Tirion and Docker.
9. Actual crash recovery of this application.
10. A genuine six-hour execution.
11. Actual regression-test generation and proof.

The declarations and official examples establish a credible path, not execution results. The two failed planning probes and their different consequences are documented in §1.2.

## 14. Minimal first milestone: one bug, one generated test, one proven regression

After the environment prerequisites, target one example repository, one real bug-fix commit and its parent, one approved test directory, one focused regression test, three cooperating Omega agents, one durable workflow, one real Tirion invocation and one machine-readable evidence report. Phase 2B supplies the local experiment; Phase 2C adds the restart guarantee. Full remote proof is a separate Phase 2D requirement.

### Required sequence

1. Prepare the isolated example repository.
2. Discover a real fix commit and its parent.
3. Scout identifies the missing boundary-case test and predicts the assertion failure.
4. Engineer delegates generation to Tirion.
5. Validate that only one approved test file was created.
6. Persist the exact content, test hash, patch hash and generation receipt.
7. Check clean baselines and run the test against the buggy parent.
8. Confirm the predicted assertion failure, not merely a non-zero exit.
9. Run the identical test three times against the fix.
10. Run the existing relevant suite with the test.
11. Persist complete local regression evidence and actual UTC events.
12. Report the exact Sonar gate as pending or blocked until real remote evidence is supplied.
13. Stop for human attention. Do not enable final approval or merge while evidence is missing.

### Acceptance criteria

These are requirements, not completed checks:

- [ ] The real Omega runtime executes all three roles.
- [ ] Scout identifies a genuine behavioral change and a likely missing regression assertion.
- [ ] The installed Tirion CLI generates the test.
- [ ] Production code remains unchanged.
- [ ] The patch contains only permitted files.
- [ ] Identical test bytes are used on both revisions.
- [ ] The original defect produces the expected assertion failure.
- [ ] The fixed revision passes three consecutive runs.
- [ ] The relevant existing tests pass.
- [ ] Evidence persists with real timestamps, artifact identities and trace references.
- [ ] Recovery prevents duplicate generation and duplicate patches.
- [ ] Missing Sonar evidence prevents final approval.
- [ ] Nothing is automatically published or merged.

The local milestone does not claim full Sonar integration. Before calling the complete approval workflow ready, demonstrate both a passing real exact-candidate gate and rejection of a stale or different revision, followed by an explicit human decision.

### Proposed judge-facing experience

These are intended interfaces for later implementation, **not currently available application commands**:

```bash
npm ci
npm run doctor
npm run demo:prepare
npm run demo:run
npm run demo:resume -- --job <job-id>
npm run report -- --shift <shift-id>
```

For actual overnight operation:

```bash
npm run shift -- --config config/repositories.json --hours 6
```

Document the Windows `npm.cmd` alternative. Distinguish deterministic automated tests, reproducible example-repository runs, real model-backed generation, real SonarQube analysis and genuine unattended overnight execution. Point judges to the independent kill-and-resume procedure in §6.7.

## Final recommendation

Build the proof engine before the dashboard. The product should be able to substantiate each claim: a likely missing regression test was identified, Tirion generated it, the same test caught the original defect and repeatedly passed on the fix, completed work survived interruption, and the developer received verifiable evidence. Do not report a successful shift, recovery or quality gate unless those events actually occurred.

Future AGI Omega owns agent execution, durable workflows, recovery and governed memory. Tirion is the exclusive code-generation worker. SonarQube Cloud supplies static analysis and exact-revision quality controls. GitHub Actions provides CI and trusted analysis evidence. The developer retains publication and merge authority.

**End of Phase 1. This document does not authorize Phase 2A.**
