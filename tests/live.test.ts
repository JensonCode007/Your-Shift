import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test, type TestContext } from 'node:test';
import { budget, phaseLimit } from '../src/omega/budget.js';
import { engineer } from '../src/omega/engineer.js';
import { verifier } from '../src/omega/verifier.js';
import { analyze, model, regressionScout, scoutPrompt } from '../src/omega/regression-scout.js';
import { developmentFixture, fromGeneration, validate } from '../src/proof/artifact.js';
import { inspectFix, PolicyError, type Inspection } from '../src/proof/inspect.js';
import { createLab } from '../src/proof/lab.js';
import { testIdentity } from '../src/proof/syntax.js';
import { classify } from '../src/proof/runner.js';
import { completion, headlessRequest, parseReceipt } from '../src/tirion/headless.js';
import { isolationBlock, readyForScout, targetDigest, type Generation } from '../src/tirion/runner.js';

// All providers and receipts here are synthetic. No real request or Tirion process.
let inspection: Inspection;
let lab: ReturnType<typeof createLab>;
before(() => {
  lab = createLab();
  inspection = inspectFix(lab.root, lab.fixedSha, 'test-job');
});
after(() => { if (lab) rmSync(lab.root, { recursive: true }); });
function temp(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'shift-ledger-'));
  t.after(() => rmSync(dir, { recursive: true }));
  return dir;
}
const source = `import { test } from "node:test";
import assert from "node:assert/strict";
import {qualifiesForDiscount} from "../src/discount.js";


test("includes threshold", () =>
  assert.strictEqual(qualifiesForDiscount(1000), true));`;
const limits = { deny_patterns: ['*'], unmatched_deny: [], no_subagents: true, no_memory_auto_save: true,
  max_model_requests: 1, max_output_tokens: 512 };
const receipt = { schema_version: 1, outcome: { status: 'completed' }, stop_reason: 'end_turn', exit_code: 0,
  provider: 'ollama', effective_model: model, configured_model: model, model_steps: 1,
  sandbox_degraded: false, approval_bypass: false, tools: { calls: 0 }, permissions: { mode: 'fail-on-ask', auto_approved: 0, denied: 0 },
  effective_restrictions: limits, final_text: JSON.stringify({ testContent: source }) };

test('closed AST accepts alternate imports, names, formatting and expression bodies without running JS', () => {
  assert.deepEqual(testIdentity(source), { name: 'includes threshold', testLine: 6, assertionLine: 7 });
  assert.equal(testIdentity(source.replaceAll('\n', '\r\n')).assertionLine, 7);
  assert.equal(testIdentity(developmentFixture(inspection.candidate, false).content).assertionLine, 6);
});

test('a forged boundary flag cannot hide a mismatched stack location or changed bytes', () => {
  const identity = testIdentity(source);
  const request = { mode: 'regression', hash: 'a'.repeat(64), weak: false, identity } as const;
  const event = { name: identity.name, file: 'tests/regression.test.js', line: identity.testLine, passed: false,
    ran: true, code: 'ERR_ASSERTION', operator: 'strictEqual', actual: false, expected: true, atBoundary: true };
  const run = (line: number, after: string) => classify({ exitCode: 1, timedOut: false, stderr: '', stdout: JSON.stringify({
    node: 'v22.22.2', before: request.hash, after, success: false, problem: null, cases: [{ ...event, assertionLine: line }],
    counts: { tests: 1, passed: 0, failed: 1, skipped: 0, cancelled: 0, todo: 0, suites: 0 },
  }) }, request);
  assert.equal(run(6, request.hash).outcome, 'UNEXPECTED_ASSERTION_FAILURE');
  assert.equal(run(7, 'changed').outcome, 'ARTIFACT_INTEGRITY_FAILURE');
  assert.equal(run(7, request.hash).outcome, 'EXPECTED_ASSERTION_FAILURE');
});

test('closed AST rejects unsafe JavaScript, missed behavior and parser recovery', () => {
  for (const other of ['process.exit(0)', 'fetch("https:")', 'import("node:fs")', 'eval("true")', 'true',
    'qualifiesForDiscount(1001)', 'qualifiesForDiscount(1000, globalThis)', 'Function("return true")()']) {
    assert.throws(() => testIdentity(source.replace('qualifiesForDiscount(1000)', other)), PolicyError);
  }
  for (const unsafe of [source + '\nprocess.exit(0)', source.replace('node:test', 'node:child_process'),
    source.replace('node:assert/strict', 'node:fs'), source.replace('test("', 'test.skip("'),
    source.replace('test("', 'test.only("'), source.replace('true', 'false'), source.replace('strictEqual', 'notEqual'),
    source.replace('() =>', '(x = process.env) =>'), source.replace('() =>', 'async () =>'),
    source.replace('assert.strictEqual', 'console.log'), source.slice(0, -2), source + '\u0000', source + ' '.repeat(32768)]) {
    assert.throws(() => testIdentity(unsafe), PolicyError);
  }
});

test('offline: Omega Verifier uses the proof engine on controls, not an Engineer verdict', async () => {
  for (const weak of [false, true]) {
    const submission = developmentFixture(inspection.candidate, weak);
    const steps: string[] = [];
    const proof = await verifier(inspection, submission, 'synthetic-engineer', async (_, { hash }) => ({
      outcome: !weak && steps.length === 2 ? 'EXPECTED_ASSERTION_FAILURE' : 'PASS', verifiedHash: hash ?? undefined,
    }), step => steps.push(step.step), () => {}, AbortSignal.timeout(10000));
    assert.ok(proof.runId && proof.traceId);
    assert.equal(proof.engineerRunId, 'synthetic-engineer');
    assert.equal(proof.verdict, weak ? 'REJECTED' : 'LOCAL_PROOF_VERIFIED');
    assert.equal(steps.length, weak ? 4 : 7);
    assert.equal(steps.at(-1), weak ? 'fixed-control' : 'suite');
  }
});

test('strict receipt checks reject provider drift, tool calls, approval, extra requests and truncation', () => {
  assert.equal(parseReceipt(JSON.stringify(receipt))?.content, source);
  for (const change of [{ provider: 'hosted' }, { effective_model: 'other' }, { model_steps: 2 }, { approval_bypass: true },
    { sandbox_degraded: true }, { tools: { calls: 1 } }, { permissions: { asks: 1 } }, { stop_reason: 'max_tokens' },
    { exit_code: 1 }, { truncated: true }, { effective_restrictions: undefined }, { structured_output_error: 'invalid' },
    { final_text: JSON.stringify({ testContent: source, more: true }) }, { final_text: '```json' }, { final_text: 'x'.repeat(66000) }]) {
    assert.equal(parseReceipt(JSON.stringify({ ...receipt, ...change })), undefined);
  }
  for (const change of [{ no_subagents: false }, { no_memory_auto_save: false }, { deny_patterns: [] },
    { unmatched_deny: ['*'] }, { max_model_requests: 2 }, { max_output_tokens: 9000 }]) {
    assert.equal(parseReceipt(JSON.stringify({ ...receipt, effective_restrictions: { ...limits, ...change } })), undefined);
  }
});

test('parsed data alone cannot mint live provenance or relabel a fixture', () => {
  const { candidate } = inspection;
  const parsed = parseReceipt(JSON.stringify(receipt));
  assert.throws(() => fromGeneration(candidate, parsed as Generation), PolicyError);
  const control = developmentFixture(candidate, false);
  assert.throws(() => validate(candidate, { ...control, artifact: { ...control.artifact, generationSource: 'isolated-tirion' } }), PolicyError);
});

test('headless request uses fixed restrictions, loopback and stdin, without giving away the fixture', () => {
  const signal = new AbortController().signal;
  const request = headlessRequest(inspection, signal);
  assert.equal(request.signal, signal);
  assert.equal(request.env?.TIRION_OFFLINE, undefined);
  assert.equal(request.env?.OLLAMA_NUM_CTX, '8192');
  assert.ok(request.profile.args?.includes('external'));
  assert.equal(request.env?.OLLAMA_BASE_URL, 'http://127.0.0.1:11434/api');
  assert.equal(request.env?.TIRION_BUILD_BASE_MODEL, model);
  assert.equal(request.env?.TIRION_BUILD_PROVIDER_PROFILE, 'ollama');
  assert.equal(request.profile.command, 'tirion');
  assert.ok(request.profile.args?.includes('--no-subagents'));
  assert.ok(request.profile.args?.includes('--ephemeral'));
  assert.ok(request.stdin?.includes('testContent'));
  assert.ok(!request.stdin?.includes(developmentFixture(inspection.candidate, false).content));
  assert.ok(!JSON.stringify(request.profile.args).includes('qualifiesForDiscount'));
});

test('timeout, signal and cancellation defeat a nominally successful receipt', () => {
  const result = { status: 'succeeded', timedOut: false, cancelled: false, exitCode: 0, stderr: '', stdout: JSON.stringify(receipt) } as const;
  const controller = new AbortController();
  assert.equal(completion({ ...result, timedOut: true }, controller.signal), 'TIMEOUT');
  assert.equal(completion({ ...result, cancelled: true }, controller.signal), 'CANCELLED');
  assert.equal(completion({ ...result, exitCode: 1 }, controller.signal), 'PROCESS_FAILED');
  controller.abort();
  assert.equal(completion(result, controller.signal), 'CANCELLED');
});

const free = 5 * 1024 ** 3;
test('persistent slots survive restarts, count failed attempts and refuse request seven', t => {
  const dir = temp(t);
  assert.throws(() => budget(dir).reserve('scout', 'job', 1024), /GiB/);
  assert.equal(budget(dir).remaining(), 6);
  for (let i = 1; i <= phaseLimit; i++) {
    const slot = budget(dir).reserve(i === 1 ? 'scout' : 'tirion', 'job', free);
    assert.equal(slot.attempt, i);
    assert.equal(budget(dir).remaining(), 6 - i);
  }
  assert.throws(() => budget(dir).reserve('scout', 'another-job', free), /exhausted/);
});

test('unexpected ledger files fail closed', t => {
  const dir = temp(t);
  writeFileSync(join(dir, 'request-2.json'), '');
  assert.throws(() => budget(dir).remaining(), /Invalid inference ledger/);
});

const answer = { changedBehavior: 'became inclusive', missingCase: 'exact threshold', input: 1000,
  before: false, after: true, evidenceRefs: ['diff', 'tests'], justification: 'The exact threshold is not tested.' };
const entry = { name: model, size: 100, digest: 'a'.repeat(64), details: { format: 'gguf' } };

test('Scout prompt uses real evidence without the answer and rejects wrong or incomplete analyses', () => {
  const prompt = scoutPrompt(inspection);
  assert.ok(prompt.includes(inspection.candidate.sourceDiff));
  assert.ok(prompt.includes('qualifiesForDiscount(999)'));
  assert.ok(!prompt.includes(inspection.candidate.expectedAssertion));
  for (const change of [{ input: 999 }, { before: true }, { after: false }, { evidenceRefs: ['diff'] },
    { missingCase: 'above threshold' }, { justification: '' }, { extra: true }]) {
    assert.equal(analyze(JSON.stringify({ ...answer, ...change }), inspection), undefined);
  }
});

test('unprovisioned worker and mismatched host model block before any Scout reservation', async t => {
  const ledger = budget(temp(t));
  assert.throws(() => readyForScout(ledger, entry.digest), { message: isolationBlock });
  await assert.rejects(regressionScout(inspection, ledger, new AbortController().signal, async () =>
    Response.json({ models: [entry] }), targetDigest), /digest differs/);
  assert.equal(ledger.remaining(), 6);
});

test('missing, remote or unsupported model cannot reach inference', async t => {
  const ledger = budget(temp(t));
  for (const models of [[], [{ ...entry, remote_host: 'cloud' }], [{ ...entry, name: 'qwen3:4b-cloud' }]]) {
    await assert.rejects(regressionScout(inspection, ledger, new AbortController().signal, async url => {
      assert.equal(String(url), 'http://127.0.0.1:11434/api/tags');
      return Response.json({ models });
    }), /local GGUF/);
  }
  assert.equal(ledger.remaining(), 6);
});

test('failed Scout inference consumes exactly one persistent reservation, with no retry', async t => {
  const dir = temp(t);
  const ledger = budget(dir);
  let posts = 0;
  const result = await regressionScout(inspection, { ...ledger, reserve: (purpose, job) => ledger.reserve(purpose, job, free) },
    new AbortController().signal, async (_, init) => {
      if (init?.method !== 'POST') return Response.json({ models: [entry] });
      posts++;
      throw new Error('private diagnostic');
    });
  assert.equal(posts, 1);
  assert.equal(budget(dir).remaining(), 5);
  assert.equal(result.analysis, undefined);
  assert.doesNotMatch(JSON.stringify(result), /private diagnostic/);
});

test('offline transport exercises Omega Scout and Engineer; unapproved worker never gets a request', async t => {
  const ledger = budget(temp(t));
  const signal = new AbortController().signal;
  const calls: string[] = [];
  const scout = await regressionScout(inspection, { ...ledger, reserve: (purpose, job) => ledger.reserve(purpose, job, free) }, signal,
    async (url, init) => {
      calls.push(String(url));
      if (init?.method !== 'POST') return Response.json({ models: [entry] });
      return Response.json({ model, message: { role: 'assistant', content: JSON.stringify(answer) }, done: true, done_reason: 'stop' });
    });
  assert.deepEqual(calls, ['http://127.0.0.1:11434/api/tags', 'http://127.0.0.1:11434/api/chat']);
  assert.equal(scout.analysis?.input, 1000);
  await assert.rejects(engineer(inspection, { ...scout, candidateId: 'other' }, ledger, signal), /does not match/);
  const result = await engineer(inspection, scout, ledger, signal);
  assert.ok(result.runId && result.traceId && result.scoutRunId);
  assert.equal(result.generation, undefined);
  assert.equal(result.reason, isolationBlock);
  assert.equal(ledger.remaining(), 5);
});
