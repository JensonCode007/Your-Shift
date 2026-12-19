import { FileOmegaDurableTaskJournalStore, runOmegaDurableTaskEpoch } from '@future-agi/omega-core';
import { writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import type { Role } from '../agents/contracts.js';
import { Blocked } from './budget.js';
import { engineerClaim, engineerEvidence, recoveryFingerprint } from './recovery.js';

interface Identity { runId: string; traceId: string }

// One operation across concurrent controllers and restarts. A stale claim, even
// without an inference slot, is an ambiguous effect for a human to reconcile.
export async function liveEpoch(dir: string, jobId: string, activities: Record<Role, () => Promise<Identity>>,
  recovery?: { fingerprint: string; remaining: number; engineerOnly?: boolean }) {
  if (!/^[a-f0-9]{64}$/.test(jobId)) throw new Blocked('Invalid operation identity');
  const engineerOnly = recovery?.engineerOnly === true;
  const order: Role[] = engineerOnly ? ['engineer','verifier'] : ['scout','engineer','verifier'];
  const reviewed = recovery && engineerOnly ? engineerEvidence(dirname(dir), jobId, recovery.remaining) : undefined;
  if (recovery && (reviewed ? reviewed.fingerprint :
    recoveryFingerprint(dirname(dir), jobId, recovery.remaining)) !== recovery.fingerprint) {
    throw new Blocked('Recovery fingerprint changed');
  }
  const intent = { jobId, evidence: basename(dir), startedAt: new Date().toISOString(), recovery };
  try {
    const name = reviewed ? engineerClaim(jobId, reviewed.claims) :
      (recovery ? 'recovery-' : 'operation-') + jobId + '.json';
    writeFileSync(join(dirname(dir), name), JSON.stringify(intent), { flag: 'wx', flush: true, mode: 0o600 });
  } catch { throw new Blocked('Operation already claimed or storage unavailable; reconcile before retry'); }
  let failure: unknown;
  const receipt = await runOmegaDurableTaskEpoch({
    taskId: jobId, epochId: reviewed ? 'engineer-retry-v' + (reviewed.claims + 1) : recovery ? 'reviewed-recovery-v1' : 'isolated-generation-v1',
    journal: new FileOmegaDurableTaskJournalStore(join(dir, 'omega-journal.jsonl')),
    steps: order.map(stepId => ({
      stepId, stepKind: 'activity',
      async handler() {
        try {
          const { runId, traceId } = await activities[stepId]();
          if (!runId || !traceId) throw new Blocked('Missing Omega execution identity');
          return { result: { runId, traceId, evidence: `${stepId}.json` } };
        } catch (error) {
          failure = error;
          throw new Error('Role did not complete; inspect local evidence');
        }
      },
    })),
  });
  if (failure) throw failure;
  if (receipt.status !== 'succeeded' || receipt.steps.length !== order.length || receipt.steps.some((step, i) =>
    step.stepId !== order[i] || step.status !== 'succeeded' || step.replayed || !step.journalRecordId)) {
    throw new Blocked('Incomplete Omega journal; manual reconciliation required');
  }
  return receipt;
}
