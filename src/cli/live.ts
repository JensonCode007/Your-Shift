import { appendFileSync, mkdtempSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { Blocked, budget, phaseLimit } from '../omega/budget.js';
import { engineer } from '../omega/engineer.js';
import { regressionScout } from '../omega/regression-scout.js';
import { liveEpoch } from '../omega/live-epoch.js';
import { engineerEvidence, stableMemory } from '../omega/recovery.js';
import { isDeepStrictEqual } from 'node:util';
import { verifier } from '../omega/verifier.js';
import { checkFile, fromGeneration, validate, type Submission } from '../proof/artifact.js';
import { candidate, IntegrityError, PolicyError } from '../proof/inspect.js';
import { dockerRunner } from '../proof/runner.js';
import { errorCode, type Step, type Verdict } from '../proof/verify.js';
import { probe, runRoot } from '../security/probes.js';
import { dockerReadiness } from '../security/sandbox.js';
import { checkWorker, readyForScout, targetDigest } from '../tirion/runner.js';

const args = process.argv.slice(2);
const json = args[0] === '--json';
if (json) args.shift();
const encode = (value: unknown) => JSON.stringify(value, null, 2) + '\n';
const abort = new AbortController();
process.once('SIGINT', () => abort.abort());
process.once('SIGTERM', () => abort.abort());

async function main() {
  const engineerOnly = args[0] === '--retry-engineer';
  if (args.length && !(args.length === 2 && (engineerOnly || args[0] === '--recover') && /^[a-f0-9]{64}$/.test(args[1]))) {
    throw new Blocked('Usage: npm run proof:live -- [--json] [--recover HASH | --retry-engineer HASH]');
  }
  const dir = mkdtempSync(join(runRoot('live'), 'proof-'));
  const evidence = relative(process.cwd(), dir);
  const start = performance.now();
  const ledger = budget(undefined, engineerOnly ? args[1] : undefined);
  const inspection = candidate();
  const { jobId, candidateId, buggySha, fixedSha } = inspection.candidate;
  const hostTirion = probe('tirion', ['--version'])?.match(/^tirion ([\d.]+(?:\+[a-f0-9]+)?)$/)?.[1];
  const save = (file: string, text: string) => writeFileSync(join(dir, file), text, { flag: 'wx', mode: 0o600, flush: true });
  const events: object[] = [];
  const steps: Step[] = [];
  const labels: string[] = [];
  let verdict: Verdict = 'BLOCKED';
  let reason = 'Workflow incomplete';
  let artifactHash: string | undefined;
  save('candidate.json', encode(inspection.candidate));
  save('events.jsonl', '');
  function event(component: string, status: string, detail: string, durationMs?: number, revision = fixedSha) {
    const row = { timestamp: new Date().toISOString(), sequence: events.length + 1, jobId, component, status,
      detail, revision, artifactHash, durationMs, remaining: ledger.remaining() };
    appendFileSync(join(dir, 'events.jsonl'), JSON.stringify(row) + '\n', { flush: true });
    events.push(row);
    if (!json) console.log(`${component.padEnd(18)} ${status}  ${detail}`);
  }
  event('Regression Lab', 'INSPECTED', `${buggySha} -> ${fixedSha}`);
  let scout: Awaited<ReturnType<typeof regressionScout>>;
  let submission: Submission;
  let engineerRunId: string;
  let sealed: string[][];
  async function scoutStep() {
    scout = await regressionScout(inspection, ledger, abort.signal, fetch, targetDigest);
    save('scout.json', encode(scout));
    if ('runId' in scout && scout.runId && scout.traceId) labels.push('EXECUTION: OMEGA');
    if (!scout.analysis) throw new Blocked(scout.reason ?? 'Scout validation failed');
    labels.push(`MODEL: LOCAL OLLAMA (${scout.model})`);
    event('Scout', 'VALIDATED', `input ${scout.analysis.input}, ${scout.analysis.before} -> ${scout.analysis.after}`, scout.durationMs);
    if (!('runId' in scout) || !scout.runId || !scout.traceId) throw new Blocked('Missing Scout identity');
    return { runId: scout.runId, traceId: scout.traceId };
  }
  async function engineerStep() {
    if (!engineerOnly) await stableMemory(abort.signal);
    const handoff = performance.now();
    const { generation, ...engineerReceipt } = await engineer(inspection, scout, ledger, abort.signal);
    const elapsed = Math.round(performance.now() - handoff);
    save('engineer.json', encode({ ...engineerReceipt, durationMs: elapsed, candidateId, jobId }));
    event('Engineer', generation ? 'RECEIVED' : 'BLOCKED', engineerReceipt.reason ?? 'Isolated generation completed', elapsed);
    if (!generation) {
      if (engineerReceipt.failedSlot) save('rejection.json', encode({ ...engineerReceipt, jobId, candidateId }));
      throw new Blocked(engineerReceipt.reason ?? 'No authenticated Tirion submission');
    }
    labels.push('GENERATION SOURCE: TIRION HEADLESS');
    artifactHash = generation.receipt.testContentHash;
    save('generation.json', encode(generation.receipt));
    submission = fromGeneration(inspection.candidate, generation);
    validate(inspection.candidate, submission);
    sealed = [['candidate.json', encode(inspection.candidate)], ['generation.json', encode(generation.receipt)],
      ['artifact.json', encode(submission.artifact)], ['regression.test.js.txt', submission.content]];
    for (const [name, text] of sealed.slice(2)) save(name, text);
    checkSeal();
    event('artifact', 'VALIDATED', artifactHash);
    engineerRunId = engineerReceipt.runId;
    return engineerReceipt;
  }
  function checkSeal() {
    try { for (const [name, text] of sealed) checkFile(join(dir, name), text); }
    catch { throw new IntegrityError('Evidence changed'); }
  }
  async function verifierStep() {
    const docker = dockerReadiness();
    if (!docker.imageId) throw new Blocked('Pinned Node image or Linux Docker engine unavailable');
    save('docker.json', encode(docker));
    const decision = await verifier(inspection, submission, engineerRunId, dockerRunner(docker.imageId, abort.signal), step => {
      steps.push(step);
      save(`${step.step}.json`, encode(step));
      event(step.step, step.outcome, step.tests?.join('; ') ?? 'Verification stopped', step.durationMs, step.revision);
    }, checkSeal, abort.signal);
    checkSeal();
    save('verifier.json', encode(decision));
    if (steps.some(step => step.tests?.length)) labels.push('VERIFICATION: DOCKER');
    return decision;
  }
  try {
    if (engineerOnly) {
      const prior = engineerEvidence(runRoot('live'), jobId, ledger.remaining());
      if (prior.fingerprint !== args[1] || !isDeepStrictEqual(prior.candidate, inspection.candidate) ||
          prior.scout.digest !== targetDigest || prior.scout.model !== 'qwen3:4b') throw new Blocked('Scout evidence changed');
      scout = prior.scout;
      save('scout-reference.json', encode({ source: prior.source, fingerprint: prior.fingerprint, runId: prior.scout.runId }));
      labels.push('SCOUT: REUSED ' + prior.source);
      event('Scout', 'REUSED', prior.scout.runId);
    }
    await stableMemory(abort.signal);
    const worker = readyForScout(ledger, targetDigest, engineerOnly);
    await checkWorker(worker, abort.signal);
    await stableMemory(abort.signal);
    readyForScout(ledger, targetDigest, engineerOnly);
    event('worker preflight', 'READY', worker.imageId);
    let decision: Awaited<ReturnType<typeof verifier>> | undefined;
    const epoch = await liveEpoch(dir, jobId, { scout: scoutStep, engineer: engineerStep,
      verifier: async () => (decision = await verifierStep()) },
      args.length ? { fingerprint: args[1], remaining: ledger.remaining(), engineerOnly } : undefined);
    if (!decision) throw new Blocked('No Verifier decision');
    save('epoch.json', encode(epoch));
    checkSeal();
    verdict = decision.verdict;
    reason = decision.reason;
  } catch (error) {
    reason = error instanceof Blocked ? error.message : errorCode(error);
    if (error instanceof IntegrityError || error instanceof PolicyError) {
      verdict = 'REJECTED';
      save('rejection.json', encode({ reason, artifactHash, jobId, candidateId }));
    }
  }
  labels.push('SONARQUBE: PENDING', 'HUMAN REVIEW: REQUIRED');
  event('verdict', verdict, reason, Math.round(performance.now() - start));
  const report = { kind: 'live-attempt', evidence, jobId, candidateId, buggySha, fixedSha, hostTirion, labels,
    verdict, reason, artifactHash, steps, events, phaseLimit, remaining: ledger.remaining() };
  save('report.json', encode(report));
  const summary = [...labels, `${verdict}: ${reason}`, `Budget: ${report.remaining}/${phaseLimit} remaining`, `Evidence: ${evidence}`];
  save('report.md', `# Regression Lab — live attempt\n\n${summary.join('\n\n')}\n`);
  console.log(json ? JSON.stringify(report) : summary.join('\n'));
  return verdict === 'BLOCKED' ? 2 : verdict === 'REJECTED' ? 1 : 0;
}

try { process.exitCode = await main(); }
catch (error) {
  const reason = error instanceof Blocked ? error.message : 'Lab, inference ledger or evidence storage unavailable';
  console.log(json ? JSON.stringify({ verdict: 'BLOCKED', reason }) : `BLOCKED: ${reason}`);
  process.exitCode = 2;
}
