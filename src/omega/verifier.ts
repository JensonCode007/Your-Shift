import type { ModelProvider } from '@future-agi/omega-core';
import { createOmega } from '@future-agi/omega-sdk';
import { agentSpec } from '../agents/contracts.js';
import { validate, type Submission } from '../proof/artifact.js';
import { validateInspection, type Inspection } from '../proof/inspect.js';
import type { Runner } from '../proof/runner.js';
import { verify, type Decision, type Step } from '../proof/verify.js';
import { Blocked } from './budget.js';

// The verifier delegates only to the independent proof engine. Never trust an
// Engineer verdict, pass generated source to a model, or grant agent tools.
export async function verifier(inspection: Inspection, submission: Submission, engineerRunId: string,
  run: Runner, record: (step: Step) => void, checkSeal: () => void, signal: AbortSignal) {
  validateInspection(inspection);
  validate(inspection.candidate, submission);
  if (!engineerRunId) throw new Blocked('Missing Engineer identity');
  const { jobId, candidateId, repositoryId, buggySha, fixedSha, testContentHash, generationReceipt } = submission.artifact;
  const handoff = JSON.stringify({ jobId, candidateId, repositoryId, buggySha, fixedSha, testContentHash, generationReceipt, engineerRunId });
  let attempted = false;
  let decision: Decision | undefined;
  const provider: ModelProvider = {
    id: 'independent-regression-verifier', supports: ['text'],
    async generate(request) {
      const users = request.messages.filter(m => m.role === 'user');
      if (attempted || request.agent.id !== 'verifier' || request.tools.length || users.length !== 1 ||
          users[0].content !== handoff) throw new Blocked('Invalid Verifier handoff');
      attempted = true;
      decision = await verify(inspection, submission, async (root, step) => {
        signal.throwIfAborted();
        return run(root, step);
      }, record, checkSeal);
      return { content: decision.verdict };
    },
  };
  const app = createOmega({ agents: [agentSpec('verifier', provider.id)], providers: [provider], maxTurns: 1 });
  const result = await app.run('verifier', handoff, { signal });
  signal.throwIfAborted();
  if (!decision || result.agentId !== 'verifier' || !result.id || !result.traceId || result.stopReason ||
      result.truncated || result.outputTruncation || result.toolResults.length || result.handoff || result.memoriesWritten.length ||
      result.content !== decision.verdict) throw new Blocked('Incomplete Verifier execution');
  return { runId: result.id, traceId: result.traceId, engineerRunId, jobId, candidateId, testContentHash, ...decision };
}
