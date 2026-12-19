import assert from 'node:assert/strict';
import test from 'node:test';
import { agentSpec, type Candidate } from '../src/agents/contracts.js';
import { completedReceipt, runTirion, tirionRequest } from '../src/tirion/runner.js';
import { durabilityProof } from '../src/omega/durability.js';

const candidate: Candidate = {
  jobId: 'fixture', buggySha: 'a'.repeat(40), fixedSha: 'b'.repeat(40), evidenceRefs: [],
  expectedAssertion: 'untrusted input; $(echo ignored)\n--allow-network',
};

test('three distinct Omega roles have no implicit tool, shell, memory or handoff authority', () => {
  const roles = ['scout', 'engineer', 'verifier'] as const;
  const specs = roles.map(role => agentSpec(role, 'echo'));
  assert.deepEqual(specs.map(spec => spec.id), roles);
  assert.equal(new Set(specs.map(spec => spec.instructions)).size, 3);
  for (const spec of specs) {
    assert.deepEqual(spec.tools, []);
    assert.deepEqual(spec.handoffs, []);
    assert.equal(spec.memory?.enabled, false);
    assert.equal(spec.sandbox?.mode, 'none');
    assert.ok(spec.guardrails?.some(rule => rule.builtin === 'secrets' && rule.severity === 'block'));
  }
});

test('Tirion passes repository data only over stdin, never as options or shell input', () => {
  const request = tirionRequest(candidate);
  assert.equal(request.profile.command, 'tirion');
  assert.deepEqual(request.profile.args, ['--mode', 'build', '--prompt', '-', '--format', 'result-json',
    '--prompt-permission-mode', 'fail-on-ask', '--timeout', '300']);
  assert.ok(request.stdin?.includes(JSON.stringify(candidate.expectedAssertion)));
  assert.equal(request.timeoutMs, 300_000);
  assert.equal(request.traceValueFree, true);
  assert.equal(request.previewChars, 0);
  assert.throws(() => tirionRequest({ ...candidate, expectedAssertion: 'x'.repeat(65_536) }));
});

test('no Tirion subprocess without an isolated worker and immutable image', async () => {
  assert.equal(await runTirion(candidate), 'blocked');
  assert.equal(await runTirion(candidate, { isolatedCopy: '.', localImageId: 'latest' }), 'blocked');
});

test('only a bounded, complete, non-degraded result counts as CLI completion', () => {
  const receipt = { schema_version: 1, exit_code: 0, outcome: { status: 'completed' } };
  assert.equal(completedReceipt(JSON.stringify(receipt)), true);
  for (const changes of [{ schema_version: 2 }, { exit_code: 1 }, { outcome: { status: 'incomplete' } },
    { sandbox_degraded: true }, { approval_bypass: true }, { final_text: 'x'.repeat(65_536) }]) {
    assert.equal(completedReceipt(JSON.stringify({ ...receipt, ...changes })), false);
  }
  for (const malformed of ['', 'null', 'not-json', '{}']) assert.equal(completedReceipt(malformed), false);
});

test('fresh worker replays the native Omega journal after a forced kill', { timeout: 70_000 }, async () => {
  const proof = await durabilityProof();
  assert.notEqual(proof.terminatedPid, proof.recoveredPid);
  assert.equal(proof.executions, 1);
  assert.ok(proof.journalRecordId);
  assert.equal(proof.replayed, true);
});
