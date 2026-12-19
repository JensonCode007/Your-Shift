import { createOmega } from '@future-agi/omega-sdk';
import type { ModelProvider } from '@future-agi/omega-core';
import { agentSpec } from '../agents/contracts.js';
import { AttemptFailure, delegateTest, type Generation } from '../tirion/runner.js';
import type { Inspection } from '../proof/inspect.js';
import { Blocked, type Ledger } from './budget.js';
import type { regressionScout } from './regression-scout.js';

// An Omega provider for one controller-owned operation, not a second LLM. Keep the
// untrusted source out of agent messages and tracing; return only the operation status.
export async function engineer(inspection: Inspection, scout: Awaited<ReturnType<typeof regressionScout>>,
  ledger: Ledger, signal: AbortSignal) {
  if (!scout.analysis || !('runId' in scout) || !scout.runId || !scout.traceId) throw new Blocked('Validated Scout required');
  const { jobId, candidateId, fixedSha, buggySha } = inspection.candidate;
  const { input, before, after } = scout.analysis;
  const expectedAssertion = `qualifiesForDiscount(${input}) === ${after} (original: ${before})`;
  if (scout.candidateId !== candidateId || scout.jobId !== jobId || expectedAssertion !== inspection.candidate.expectedAssertion) {
    throw new Blocked('Scout evidence does not match the candidate');
  }
  const reviewed = { ...inspection, candidate: { ...inspection.candidate, expectedAssertion } };
  const handoff = JSON.stringify({ jobId, candidateId, fixedSha, buggySha, scoutRun: scout.runId, decision: scout.analysis });
  const state: { attempted: boolean; generation?: Generation; reason?: string; failedSlot?: AttemptFailure['attempt'] } = { attempted: false };
  const provider: ModelProvider = {
    id: 'isolated-tirion-delegate', supports: ['text'],
    async generate(request) {
      const users = request.messages.filter(message => message.role === 'user');
      if (state.attempted || request.agent.id !== 'engineer' || request.tools.length || users.length !== 1 ||
          users[0].content !== handoff) throw new Blocked('Invalid Engineer handoff');
      state.attempted = true;
      try {
        state.generation = await delegateTest(reviewed, scout.digest, ledger, request.signal ?? signal);
      } catch (error) {
        if (error instanceof AttemptFailure) state.failedSlot = error.attempt;
        state.reason = error instanceof Blocked ? error.message : 'Isolated generation failed or cancelled';
      }
      return { content: state.generation ? 'RECEIPT_CAPTURED' : 'BLOCKED' };
    },
  };
  const app = createOmega({ agents: [agentSpec('engineer', provider.id)], providers: [provider], maxTurns: 1 });
  const result = await app.run('engineer', handoff, { signal });
  if (!state.attempted || result.agentId !== 'engineer' || !result.id || !result.traceId || result.stopReason ||
      result.truncated || result.outputTruncation || result.toolResults.length || result.handoff || result.memoriesWritten.length ||
      result.content !== (state.generation ? 'RECEIPT_CAPTURED' : 'BLOCKED')) throw new Blocked('Incomplete Engineer execution');
  return { runId: result.id, traceId: result.traceId, scoutRunId: scout.runId, generation: state.generation, reason: state.reason, failedSlot: state.failedSlot };
}
