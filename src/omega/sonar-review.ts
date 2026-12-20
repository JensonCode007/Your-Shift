import type { ModelProvider } from '@future-agi/omega-core';
import { createOmega } from '@future-agi/omega-sdk';
import { agentSpec } from '../agents/contracts.js';
import { GateError, type gate } from '../sonar/cloud.js';

type Receipt = Awaited<ReturnType<typeof gate>>;

// Only consume receipts from gate(), after revision and freshness checks.
// Issue metadata can tighten the gate but can never turn a failure into a pass.
export async function reviewScan(result: Receipt) {
  const lab = result.branch === 'master';
  const handoff = JSON.stringify({
    project:result.project, revision:result.revision, analysis:result.analysisId,
    status:result.status, passed:result.passed, failed:result.failed, findings:result.findings
  });
  let used = false;
  const provider: ModelProvider = {
    id:'sonar-review-policy', supports:['text'],
    async generate(request) {
      const prompts = request.messages.filter(m => m.role === 'user');
      if (used || request.agent.id !== 'verifier' || request.tools.length ||
          prompts.length !== 1 || prompts[0].content !== handoff) throw new GateError('INVALID_REVIEW_HANDOFF');
      used = true;
      const scan = JSON.parse(handoff);
      if (!scan.passed || scan.status !== 'OK' || scan.failed.length) return {content:'FIX_GATE'};
      if (!lab) return {content:'PRODUCT_GATE_PASSED'};
      if (!Array.isArray(scan.findings)) return {content:'RETRY_ISSUE_LOOKUP'};
      if (scan.findings.some((f:{severity:string}) => ['BLOCKER','CRITICAL'].includes(f.severity))) {
        return {content:'RESOLVE_CRITICAL_FINDINGS'};
      }
      return {content:scan.findings.length ? 'REVIEW_FLAGGED_LINES' : 'REVIEW_TEST'};
    }
  };
  const app = createOmega({agents:[agentSpec('verifier',provider.id)], providers:[provider], maxTurns:1});
  const turn = await app.run('verifier',handoff,{signal:AbortSignal.timeout(15000)});
  if (!used || typeof turn.content !== 'string' || !turn.id || !turn.traceId || turn.agentId !== 'verifier' || turn.stopReason ||
      turn.truncated || turn.outputTruncation || turn.toolResults.length || turn.handoff ||
      turn.memoriesWritten.length) throw new GateError('INCOMPLETE_REVIEW');
  const action = turn.content;
  const eligible = lab ? ['REVIEW_TEST','REVIEW_FLAGGED_LINES'].includes(action) : action === 'PRODUCT_GATE_PASSED';
  const outcome = eligible && result.passed ? (lab ? 'ELIGIBLE_FOR_HUMAN_REVIEW' : 'PRODUCT_GATE_PASSED') : 'BLOCKED';
  return { outcome, approved:false, action, traceId:turn.traceId, runId:turn.id };
}
