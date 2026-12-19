import { FileOmegaDurableTaskJournalStore, runOmegaDurableTaskEpoch } from '@future-agi/omega-core';
import { randomUUID } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { checkFile, recordedSubmission, recordingHash, validate } from '../proof/artifact.js';
import { sha256, type Inspection } from '../proof/inspect.js';
import { runRoot } from '../security/probes.js';

const epochId = 'recorded-generation-v1';
const engineerRunId = 'run_a9db2744-f503-41a1-8361-9d554c80e0f2';
const journal = 'omega-journal.jsonl';
const now = () => new Date().toISOString();
const encode = (data: unknown) => JSON.stringify(data) + '\n';

function read(path: string) {
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > 128 * 1024) throw new Error('Unsafe evidence file');
  const text = readFileSync(path, 'utf8');
  checkFile(path, text);
  return text;
}

// Single writer only. A partial temporary file is never consumed as a checkpoint.
export function publish(dir: string, name: string, data: unknown) {
  const path = join(dir, name);
  const temp = path + '.partial';
  if (existsSync(path)) throw new Error('Duplicate checkpoint');
  writeFileSync(temp, encode(data), { flag: 'wx', flush: true, mode: 0o600 });
  renameSync(temp, path);
}

export function recording(inspection: Inspection) {
  const raw = read(join(process.cwd(), 'examples', 'recorded-generation.json'));
  const submission = recordedSubmission(inspection.candidate, raw);
  validate(inspection.candidate, submission);
  return submission;
}

function identity(inspection: Inspection) {
  const { jobId, candidateId, buggySha, fixedSha } = inspection.candidate;
  return { jobId, candidateId, buggySha, fixedSha, engineerRunId, recordingHash,
    effectId: sha256(epochId + ':' + jobId + ':' + candidateId) };
}

function epoch(dir: string, id: string, handler: () => Promise<string>) {
  return runOmegaDurableTaskEpoch({
    taskId: id, epochId, journal: new FileOmegaDurableTaskJournalStore(join(dir, journal)),
    steps: [{ stepId: 'generation', stepKind: 'activity', async handler() { return { result: await handler() }; } }],
  });
}

export async function capture(inspection: Inspection, pause: (point: string, id: string) => Promise<void>) {
  const intent = { ...identity(inspection), pid: process.pid, nonce: randomUUID(), startedAt: now() };
  const id = sha256(encode(intent));
  const dir = join(runRoot('recovery'), id);
  mkdirSync(dir, { mode: 0o700 });
  publish(dir, 'intent.json', intent);
  const result = await epoch(dir, id, async () => {
    await pause('started', id);
    const { artifact, content, generation } = recording(inspection);
    const seal = { id, sealedAt: now(), effectId: intent.effectId, artifact, content, receipt: generation!.receipt,
      startedHash: sha256(read(join(dir, journal))) };
    publish(dir, 'seal.json', seal);
    await pause('sealed', id);
    return sha256(encode(seal));
  });
  const step = result.steps[0];
  if (result.status !== 'succeeded' || step.replayed || !step.journalRecordId) throw new Error('Capture incomplete');
  publish(dir, 'checkpoint.json', { id, recordId: step.journalRecordId, sealHash: step.result,
    journalHash: sha256(read(join(dir, journal))), completedAt: now() });
  await pause('generation', id);
  return id;
}

export function openJob(inspection: Inspection, id: string) {
  if (!/^[a-f0-9]{64}$/.test(id)) throw new Error('Invalid recovery id');
  const dir = join(runRoot('recovery'), id);
  const directory = () => {
    if (!lstatSync(dir).isDirectory() || realpathSync.native(dir) !== dir) throw new Error('Unsafe recovery directory');
  };
  directory();
  const files = new Map<string,string>();
  function load(name: string) {
    const text = read(join(dir, name));
    files.set(name, text);
    return text;
  }
  const intentText = load('intent.json');
  const intent = JSON.parse(intentText);
  const expected = identity(inspection);
  if (sha256(intentText) !== id || !isDeepStrictEqual(intent, { ...intent, ...expected }) ||
      !Number.isSafeInteger(intent.pid) || intent.pid <= 0) throw new Error('Changed intent');
  if (!existsSync(join(dir, 'seal.json'))) throw new Error('Unknown generation outcome. Manual review required');
  const sealText = load('seal.json');
  const seal = JSON.parse(sealText);
  if (seal.id !== id || seal.effectId !== expected.effectId || !Number.isFinite(Date.parse(seal.sealedAt))) {
    throw new Error('Changed seal');
  }
  const submission = recordedSubmission(inspection.candidate, JSON.stringify({
    artifact: seal.artifact, content: seal.content, receipt: seal.receipt,
  }));
  validate(inspection.candidate, submission);
  const sealHash = sha256(sealText);
  const log = load(journal);
  const rows = log.trimEnd().split('\n').map(line => JSON.parse(line));
  const done = rows.length === 2;
  const recordId = rows[0].recordId;
  if (!recordId || seal.startedHash !== sha256(log.slice(0,log.indexOf('\n') + 1)) ||
      !log.endsWith('\n') || rows.length > 2 || rows.some((r,i) =>
    r.taskId !== id || r.epochId !== epochId || r.stepId !== 'generation' || r.stepKind !== 'activity' ||
    r.recordId !== recordId || r.idempotencyKey !== rows[0].idempotencyKey ||
    r.status !== (i ? 'succeeded' : 'started')) || (done && rows[1].result !== sealHash)) {
    throw new Error('Inconsistent generation journal');
  }
  if (existsSync(join(dir, 'checkpoint.json'))) {
    const checkpoint = JSON.parse(load('checkpoint.json'));
    if (!done || checkpoint.id !== id || checkpoint.recordId !== recordId ||
        checkpoint.sealHash !== sealHash || checkpoint.journalHash !== sha256(log)) throw new Error('Checkpoint mismatch');
  }
  function check() {
    directory();
    for (const [name,text] of files) checkFile(join(dir,name), text);
  }
  const summary = { id, ...expected, recordId, sealHash, originalPid: intent.pid, startedAt: intent.startedAt,
    sealedAt: seal.sealedAt, invocationId: submission.artifact.generationReceipt,
    testHash: submission.artifact.testContentHash, patchHash: submission.artifact.patchHash,
    source: 'recorded-tirion', recovery: done ? 'journal-replay' : 'seal-reconciliation' };
  async function claim(sameProcess = false) {
    check();
    if (!sameProcess || process.pid !== intent.pid) {
      try { process.kill(intent.pid, 0); throw new Error('Original worker still active'); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error; }
    }
    const owner = { id, pid: process.pid, resumedAt: now() };
    writeFileSync(join(dir,'owner.json'), encode(owner), { flag: 'wx', flush: true, mode: 0o600 });
    checkFile(join(dir,'owner.json'),encode(owner));
    files.set('owner.json', encode(owner));
    if (done) {
      const replay = await epoch(dir, id, async () => { throw new Error('Refusing regeneration'); });
      const step = replay.steps[0];
      if (replay.status !== 'succeeded' || !step.replayed || step.result !== sealHash ||
          step.journalRecordId !== recordId) throw new Error('Omega replay mismatch');
    }
    check();
    const recovered = { ...summary, ...owner, replayed: done };
    publish(dir, 'recovered.json', recovered);
    files.set('recovered.json', encode(recovered));
    return owner;
  }
  function inspect() {
    if (!existsSync(join(dir,'report.json'))) return { ...summary, status: 'INCOMPLETE' };
    const report = JSON.parse(load('report.json'));
    const owner = JSON.parse(load('owner.json'));
    const decision = report.decision;
    if (!isDeepStrictEqual(report.summary, summary) || report.journalHash !== sha256(log) ||
        owner.id !== id || !isDeepStrictEqual(owner, report.owner) ||
        !isDeepStrictEqual(JSON.parse(load('recovered.json')), { ...summary, ...owner, replayed: done }) ||
        !decision?.runId || !decision.traceId || decision.jobId !== expected.jobId ||
        decision.candidateId !== expected.candidateId || decision.engineerRunId !== engineerRunId ||
        decision.testContentHash !== summary.testHash || !Array.isArray(report.steps) || report.steps.length > 7) {
      throw new Error('Report mismatch');
    }
    const order = ['baseline-original','baseline-fixed','original','fixed-1','fixed-2','fixed-3','suite'];
    const verified = decision.verdict === 'LOCAL_PROOF_VERIFIED';
    if (verified && (decision.reason !== 'PASS' || report.steps.length !== order.length)) throw new Error('Incomplete proof');
    for (const [i, step] of report.steps.entries()) {
      if (!isDeepStrictEqual(step, JSON.parse(load('step-' + (i+1) + '.json'))) ||
          (verified && (step.step !== order[i] || step.outcome !== (i === 2 ? 'EXPECTED_ASSERTION_FAILURE' : 'PASS') ||
          step.revision !== (i === 0 || i === 2 ? expected.buggySha : expected.fixedSha) ||
          (i >= 2 && step.verifiedHash !== summary.testHash)))) throw new Error('Step evidence mismatch');
    }
    check();
    return report;
  }
  return { dir, summary, submission, check, claim, inspect, journalHash: sha256(log) };
}
