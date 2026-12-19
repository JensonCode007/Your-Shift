import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { freemem } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { Blocked, phaseLimit } from './budget.js';

export async function stableMemory(signal: AbortSignal, sample = freemem,
  pause: () => Promise<void> = () => delay(1000, undefined, { signal }), samples = 90) {
  let consecutive = 0;
  for (let i = 0; i < samples; i++) {
    signal.throwIfAborted();
    consecutive = sample() >= 6 * 1024 ** 3 + 128 * 1024 ** 2 ? consecutive + 1 : 0;
    if (consecutive === 5) return;
    if (i + 1 < samples) await pause();
  }
  throw new Blocked('Available memory did not stay at 6 GiB plus 128 MiB headroom for five samples');
}

function requireSafe(ok: unknown): asserts ok {
  if (!ok) throw new Blocked('Recovery evidence is inconsistent or dispatch cannot be excluded');
}

// Explicit operator review binds the original claim, report, candidate, journal,
// events and every prior reservation. Only a failed pre-Scout capacity check qualifies.
export function recoveryFingerprint(root: string, jobId: string, remaining: number) {
  requireSafe(/^[a-f0-9]{64}$/.test(jobId) && remaining >= 2 && remaining <= phaseLimit);
  const hash = createHash('sha256');
  function read(path: string) {
    const stat = lstatSync(path);
    requireSafe(stat.isFile() && stat.nlink === 1 && stat.size <= 256 * 1024);
    const bytes = readFileSync(path);
    hash.update(createHash('sha256').update(bytes).digest());
    return bytes.toString('utf8');
  }
  const original = JSON.parse(read(join(root, 'operation-' + jobId + '.json')));
  requireSafe(original.jobId === jobId && /^proof-[A-Za-z0-9]{6}$/.test(original.evidence));
  const dir = join(root, original.evidence);
  requireSafe(lstatSync(dir).isDirectory() && readdirSync(dir).sort().join(',') ===
    'candidate.json,events.jsonl,omega-journal.jsonl,report.json,report.md');
  const report = JSON.parse(read(join(dir, 'report.json')));
  const candidate = JSON.parse(read(join(dir, 'candidate.json')));
  const lines = (name: string) => read(join(dir, name)).trim().split('\n').map(line => JSON.parse(line));
  const journal = lines('omega-journal.jsonl');
  const events = lines('events.jsonl');
  requireSafe(report.jobId === jobId && candidate.jobId === jobId && report.candidateId === candidate.candidateId &&
    report.buggySha === candidate.buggySha && report.fixedSha === candidate.fixedSha &&
    report.verdict === 'BLOCKED' && report.remaining === remaining && report.steps.length === 0 &&
    report.reason === 'Need amd64 Docker, two CPUs, 7 GiB engine RAM and 6 GiB available host RAM' &&
    events.length === 3 && events[1].status === 'READY' && events[2].detail === report.reason &&
    events.every(e => e.jobId === jobId && e.remaining === remaining) &&
    JSON.stringify(events) === JSON.stringify(report.events) &&
    journal.length === 2 && journal[0].status === 'started' && journal[1].status === 'failed' &&
    journal.every(row => row.taskId === jobId && row.stepId === 'scout' && row.recordId === journal[0].recordId));
  const ledger = join(root, '..', 'phase-2b2');
  requireSafe(lstatSync(ledger).isDirectory() && readdirSync(ledger).length === phaseLimit - remaining);
  for (let n = 1; n <= phaseLimit - remaining; n++) {
    const slot = JSON.parse(read(join(ledger, 'request-' + n + '.json')));
    requireSafe(slot.attempt === n && Date.parse(slot.timestamp) < Date.parse(original.startedAt) &&
      !(slot.jobId === jobId && slot.purpose === 'tirion'));
  }
  return hash.digest('hex');
}

// Read only the reviewed pre-dispatch failure. A fresh Scout result, changed
// journal or new ledger entry requires a separate review.
export function engineerEvidence(root: string, jobId: string, remaining: number, activeHash?: string) {
  requireSafe(/^[a-f0-9]{64}$/.test(jobId) && remaining >= 1 && remaining < phaseLimit);
  const hash = createHash('sha256');
  function read(path: string) {
    const stat = lstatSync(path);
    requireSafe(stat.isFile() && stat.nlink === 1 && stat.size <= 256 * 1024);
    const bytes = readFileSync(path);
    hash.update(createHash('sha256').update(bytes).digest());
    return bytes.toString('utf8');
  }
  const original = JSON.parse(read(join(root, 'operation-' + jobId + '.json')));
  const claim = JSON.parse(read(join(root, 'recovery-' + jobId + '.json')));
  requireSafe(original.jobId === jobId && claim.jobId === jobId && /^proof-[A-Za-z0-9]{6}$/.test(claim.evidence) &&
    Number.isInteger(claim.recovery?.remaining) && claim.recovery.remaining <= phaseLimit &&
    claim.recovery.remaining > remaining);
  const afterScout = claim.recovery.remaining - 1;
  const dir = join(root, claim.evidence);
  requireSafe(lstatSync(dir).isDirectory() && readdirSync(dir).sort().join(',') ===
    'candidate.json,engineer.json,events.jsonl,omega-journal.jsonl,report.json,report.md,scout.json');
  const candidate = JSON.parse(read(join(dir,'candidate.json')));
  const scout = JSON.parse(read(join(dir,'scout.json')));
  const engineer = JSON.parse(read(join(dir,'engineer.json')));
  const report = JSON.parse(read(join(dir,'report.json')));
  const lines = (name: string) => read(join(dir,name)).trim().split('\n').map(line => JSON.parse(line));
  const events = lines('events.jsonl');
  const journal = lines('omega-journal.jsonl');
  requireSafe([candidate, scout, engineer, report].every(item =>
    item.jobId === jobId && item.candidateId === candidate.candidateId) &&
    report.verdict === 'BLOCKED' && report.remaining === afterScout && report.steps.length === 0 &&
    report.reason === 'PROCESS_FAILED' && engineer.reason === report.reason && !engineer.failedSlot &&
    engineer.scoutRunId === scout.runId && scout.runId && scout.traceId &&
    JSON.stringify(events) === JSON.stringify(report.events) &&
    journal.every(row => row.taskId === jobId && row.epochId === 'reviewed-recovery-v1') &&
    journal.map(row => row.stepId + '/' + row.status).join(',') ===
      'scout/started,scout/succeeded,engineer/started,engineer/failed' &&
    journal[1].result.runId === scout.runId && journal[1].result.traceId === scout.traceId);
  const ledger = join(root, '..', 'phase-2b2');
  const count = phaseLimit - remaining;
  requireSafe(lstatSync(ledger).isDirectory() && readdirSync(ledger).length === count);
  const scoutIndex = phaseLimit - afterScout;
  for (let n = 1; n <= scoutIndex; n++) {
    const slot = JSON.parse(read(join(ledger, 'request-' + n + '.json')));
    requireSafe(slot.attempt === n && !(slot.jobId === jobId && slot.purpose === 'tirion'));
    if (n === scoutIndex) requireSafe(slot.jobId === jobId && slot.purpose === 'scout' &&
      JSON.stringify(slot) === JSON.stringify(scout.slot) && Date.parse(slot.timestamp) >= Date.parse(claim.startedAt));
  }
  // Each additional request must be accounted for by a terminal failure and
  // its exclusive claim bound to the preceding fingerprint. Never replay a POST.
  const failed: number[] = [];
  let claims = 0;
  const names = new Set(readdirSync(root));
  while (names.has(engineerClaim(jobId, claims))) {
    const n = scoutIndex + failed.length + 1;
    const priorHash = hash.copy().digest('hex');
    const name = engineerClaim(jobId, claims++);
    if (priorHash === activeHash) {
      const current = JSON.parse(readFileSync(join(root,name),'utf8'));
      requireSafe(current.jobId === jobId && current.recovery?.fingerprint === priorHash &&
        current.recovery.remaining === remaining && current.recovery.engineerOnly === true &&
        n === count + 1 && !names.has(engineerClaim(jobId, claims)));
      return { fingerprint: priorHash, scout, candidate, source: claim.evidence, failed, claims };
    }
    const intent = JSON.parse(read(join(root, name)));
    requireSafe(intent.jobId === jobId && /^proof-[A-Za-z0-9]{6}$/.test(intent.evidence) &&
      intent.recovery?.fingerprint === priorHash && intent.recovery.engineerOnly === true &&
      intent.recovery.remaining === phaseLimit - n + 1);
    const path = join(root, intent.evidence);
    requireSafe(lstatSync(path).isDirectory());
    requireSafe(readdirSync(path).includes('engineer.json'));
    const receipt = JSON.parse(read(join(path,'engineer.json')));
    const end = JSON.parse(read(join(path,'report.json')));
    const slot = receipt.failedSlot && n <= count ? JSON.parse(read(join(ledger,'request-' + n + '.json'))) : undefined;
    const journalRows = read(join(path,'omega-journal.jsonl')).trim().split('\n').map(line => JSON.parse(line));
    const files = ['candidate.json','engineer.json','events.jsonl','omega-journal.jsonl','report.json','report.md','scout-reference.json'];
    if (receipt.failedSlot) files.push('rejection.json');
    requireSafe(readdirSync(path).sort().join(',') === files.sort().join(',') &&
      receipt.scoutRunId === scout.runId &&
      receipt.jobId === jobId && receipt.candidateId === candidate.candidateId &&
      end.jobId === jobId && end.remaining === phaseLimit - n + (receipt.failedSlot ? 0 : 1) && end.verdict === 'BLOCKED' &&
      end.reason === receipt.reason && end.steps.length === 0 &&
      journalRows.length === 2 && journalRows.every(row => row.taskId === jobId && row.stepId === 'engineer') &&
      journalRows[0].status === 'started' && journalRows[1].status === 'failed');
    if (!receipt.failedSlot) {
      requireSafe(receipt.reason === 'Available memory did not stay at 6 GiB plus 128 MiB headroom for five samples');
      continue;
    }
    requireSafe(n <= count);
    requireSafe(slot?.jobId === jobId && slot.attempt === n && slot.purpose === 'tirion' &&
      JSON.stringify(slot) === JSON.stringify(receipt.failedSlot));
    failed.push(n);
  }
  requireSafe(scoutIndex + failed.length === count && !activeHash);
  return { fingerprint: hash.digest('hex'), scout, candidate, source: claim.evidence, failed, claims };
}

export function engineerClaim(jobId: string, failures: number) {
  return 'engineer-retry-' + jobId + (failures ? '-' + failures : '') + '.json';
}
