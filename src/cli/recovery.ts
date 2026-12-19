import { capture, openJob, publish, recording } from '../omega/checkpoint.js';
import { verifier } from '../omega/verifier.js';
import { candidate } from '../proof/inspect.js';
import { dockerRunner } from '../proof/runner.js';
import type { Step } from '../proof/verify.js';
import { dockerReadiness } from '../security/sandbox.js';

const [action, flag, value, ...extra] = process.argv.slice(2);
function output(data: object) { console.log(JSON.stringify(data)); }

async function main() {
  const inspection = candidate();
  if (action === 'prepare') {
    const { artifact } = recording(inspection);
    const { imageId } = dockerReadiness();
    output({ source: 'recorded-tirion', artifact, imageId, ready: !!imageId });
    return imageId ? 0 : 2;
  }
  const fresh = action === 'run';
  if (extra.length || (fresh ? flag !== undefined && (flag !== '--pause-after' ||
      !['started','sealed','generation'].includes(value)) :
      !['resume','inspect'].includes(action) || flag !== '--job' || !value)) throw new Error('Invalid recovery arguments');
  const id = fresh ? await capture(inspection, async (point,id) => {
    if (point !== value) return;
    const ready = { point, id, pid: process.pid };
    output(ready);
    process.send?.(ready);
    await new Promise<void>(() => setInterval(() => {}, 60000));
  }) : value;
  const job = openJob(inspection,id);
  const prior = job.inspect();
  if (action === 'inspect' || prior.decision) {
    output(prior);
    return prior.decision && prior.decision.verdict !== 'LOCAL_PROOF_VERIFIED' ? 1 : 0;
  }
  const { imageId } = dockerReadiness();
  if (!imageId) throw new Error('Pinned local Docker image unavailable');
  const owner = await job.claim(fresh);
  const steps: Step[] = [];
  const abort = new AbortController();
  process.once('SIGINT', () => abort.abort());
  process.once('SIGTERM', () => abort.abort());
  const decision = await verifier(inspection, job.submission, job.summary.engineerRunId,
    dockerRunner(imageId, abort.signal), step => {
      const row = { ...step, timestamp: new Date().toISOString() };
      publish(job.dir, 'step-' + (steps.length + 1) + '.json', row);
      steps.push(row);
    }, job.check, abort.signal);
  job.check();
  const report = { summary: job.summary, owner, journalHash: job.journalHash, imageId, steps, decision,
    finishedAt: new Date().toISOString(), humanReview: 'REQUIRED', sonar: 'PENDING' };
  publish(job.dir, 'report.json', report);
  output(job.inspect());
  return decision.verdict === 'LOCAL_PROOF_VERIFIED' ? 0 : 1;
}

try { process.exitCode = await main(); }
catch (err) {
  output({ status: 'BLOCKED', reason: err instanceof Error ? err.message : 'Recovery failed' });
  process.exitCode = 2;
}
