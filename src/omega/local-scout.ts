import { isDeepStrictEqual } from 'node:util';
import { createOmega } from '@future-agi/omega-sdk';
import { agentSpec } from '../agents/contracts.js';
import { LocalInferenceError, localProvider, localReadiness } from './ollama.js';

const prompt = `Find the missing regression test for this synthetic bug fix.
The function isAdult(age) should accept adults starting on their 18th birthday.
OLD: return age > 18;   // excludes the boundary
NEW: return age >= 18;  // includes the boundary
Existing tests cover ages 17 and 19. Pick the single integer age where the two versions disagree.
Evaluate both comparisons for that SAME age. Return only a JSON object:
- buggyResult: boolean returned by OLD, not whether there is a bug.
- expectedAssertion.input: the missing integer age.
- expectedAssertion.equals: boolean returned by NEW.`;

const format = {
  type: 'object', additionalProperties: false, required: ['buggyResult', 'expectedAssertion'],
  properties: {
    buggyResult: { type: 'boolean' },
    expectedAssertion: {
      type: 'object', additionalProperties: false, required: ['input', 'equals'],
      properties: { input: { type: 'integer' }, equals: { type: 'boolean' } },
    },
  },
};

// The schema constrains shape, not correctness. Never execute output or salvage
// JSON from prose, reasoning tags, code fences or truncated completions.
function inspectScout(content: unknown) {
  if (typeof content !== 'string' || Buffer.byteLength(content) > 2048) return { reason: 'Invalid output type or size' };
  let value;
  try {
    value = JSON.parse(content);
  } catch {
    return { reason: 'Malformed Scout JSON' };
  }
  const buggyResult = value?.buggyResult;
  const input = value?.expectedAssertion?.input;
  const equals = value?.expectedAssertion?.equals;
  const answer = { buggyResult, expectedAssertion: { input, equals } };
  if (typeof buggyResult !== 'boolean' || !Number.isSafeInteger(input) || typeof equals !== 'boolean' ||
      !isDeepStrictEqual(value, answer)) return { reason: 'Scout schema mismatch' };
  const mismatches = [];
  if (input !== 18) mismatches.push('expectedAssertion.input');
  if (equals !== true) mismatches.push('expectedAssertion.equals');
  if (buggyResult !== false) mismatches.push('buggyResult');
  if (mismatches.length) return { reason: `Incorrect ${mismatches.join(', ')}`, observed: answer };
  return { answer };
}

export function validateScout(content: unknown) {
  return inspectScout(content).answer;
}

export async function runLocalScout(env: NodeJS.ProcessEnv, transport = fetch) {
  const readiness = await localReadiness(env, transport);
  if (!readiness.ready) return { status: 'BLOCKED', reason: readiness.reason, validated: false } as const;
  const { local } = readiness;
  const provider = await localProvider(local, format, transport);
  const app = createOmega({ agents: [agentSpec('scout', provider.id)], providers: [provider], maxTurns: 1 });
  const base = { role: 'scout', provider: provider.id, ...local, startedAt: new Date().toISOString() };
  const signal = AbortSignal.timeout(local.timeoutMs);
  const start = performance.now();
  const elapsed = () => Math.round(performance.now() - start);
  try {
    const result = await app.run('scout', prompt, { signal, modelSettings: { temperature: 0, maxOutputTokens: 160 } });
    const evidence = { ...base, latencyMs: elapsed(), traceId: result.traceId, runId: result.id,
      inputTokens: result.usage?.inputTokens, outputTokens: result.usage?.outputTokens };
    const checks = {
      deadline: !signal.aborted, role: result.agentId === 'scout', runId: !!result.id, traceId: !!result.traceId,
      completed: !result.stopReason, untruncated: !result.truncated && !result.outputTruncation,
      noHandoff: !result.handoff, noTools: !result.toolResults.length, noMemory: !result.memoriesWritten.length,
    };
    const failed = Object.entries(checks).filter(([, passed]) => !passed).map(([name]) => name);
    if (failed.length) {
      return { ...evidence, status: 'FAIL', validated: false, reason: `Failed receipt checks: ${failed.join(', ')}` } as const;
    }
    const output = inspectScout(result.content);
    if (!output.answer) return { ...evidence, status: 'FAIL', validated: false, ...output } as const;
    return { ...evidence, status: 'PASS', validated: true, answer: output.answer } as const;
  } catch (error) {
    const timeout = signal.aborted || (error instanceof Error && error.name === 'TimeoutError');
    const reason = timeout ? 'Local inference timed out' :
      error instanceof LocalInferenceError ? error.message : 'Local inference failed';
    return { ...base, latencyMs: elapsed(), status: 'FAIL', validated: false, reason } as const;
  }
}
