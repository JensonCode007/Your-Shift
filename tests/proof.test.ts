import assert from 'node:assert/strict';
import { after, before, test, type TestContext } from 'node:test';
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkTree, developmentFixture, inject, materialize, validate } from '../src/proof/artifact.js';
import { inspectFix, IntegrityError, PolicyError } from '../src/proof/inspect.js';
import { createLab, git, regressionPath, sourcePath } from '../src/proof/lab.js';
import { classify, type Outcome } from '../src/proof/runner.js';
import { verify, type Step } from '../src/proof/verify.js';

let lab: ReturnType<typeof createLab>;
let inspection: ReturnType<typeof inspectFix>;
before(() => {
  lab = createLab();
  inspection = inspectFix(lab.root, lab.fixedSha, 'offline');
});
after(() => { if (lab) rmSync(lab.root, { recursive: true }); });

function workspace(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'proof-test-'));
  t.after(() => rmSync(root, { recursive: true }));
  materialize(root, inspection.fixed);
  return root;
}

test('independent labs reproduce real revisions; inspection ignores dirty files and repository config', t => {
  const second = createLab();
  t.after(() => rmSync(second.root, { recursive: true }));
  assert.notEqual(second.root, lab.root);
  assert.equal(second.fixedSha, lab.fixedSha);
  assert.equal(second.buggySha, lab.buggySha);
  const file = join(second.root, sourcePath);
  writeFileSync(file, 'uncommitted');
  writeFileSync(join(second.root, '.git', 'config'), 'malformed config [');
  const { candidate } = inspectFix(second.root, second.fixedSha, 'other-job');
  assert.equal(candidate.candidateId, inspection.candidate.candidateId);
  assert.equal(candidate.buggySha, lab.buggySha);
  assert.match(candidate.sourceDiff, /-  return subtotal > 1000;\n\+  return subtotal >= 1000;/);
  assert.deepEqual(candidate.existingTests, ['tests/discount.test.js']);
  assert.equal(readFileSync(file, 'utf8'), 'uncommitted');
});

test('no revision expressions, abbreviations, root commits or merges', () => {
  for (const ref of ['HEAD', '--help', 'a'.repeat(39), `${lab.fixedSha}^`, lab.buggySha]) {
    assert.throws(() => inspectFix(lab.root, ref, 'offline'), PolicyError);
  }
  const merge = git(lab.root, ['-c', 'user.name=Lab', '-c', 'user.email=lab@example.invalid', 'commit-tree',
    `${lab.fixedSha}^{tree}`, '-p', lab.buggySha, '-p', lab.fixedSha, '-m', 'fix']).trim();
  assert.throws(() => inspectFix(lab.root, merge, 'offline'), /one parent/);
});

test('artifact rejects unsafe paths, changed bytes, extra fields, oversized tests and incomplete identities', () => {
  const { candidate } = inspection;
  const sealed = developmentFixture(candidate, false);
  validate(candidate, sealed);
  const check = (changes: object) => validate(candidate, { ...sealed, artifact: { ...sealed.artifact, ...changes } });
  for (const testFile of ['../x.js', 'tests/../src/discount.js', '/absolute.js', 'C:\\a.js', 'tests\\a.js',
    'tests/regression.ts', 'tests/regression.test.js:stream', sourcePath]) assert.throws(() => check({ testFile }), PolicyError);
  for (const field of ['fixedSha', 'buggySha', 'jobId', 'candidateId', 'repositoryId', 'createdAt']) {
    assert.throws(() => check({ [field]: '' }), PolicyError);
  }
  assert.throws(() => check({ unexpected: true }), PolicyError);
  assert.throws(() => check({ testContentHash: 'a'.repeat(64) }), IntegrityError);
  assert.throws(() => validate(candidate, { ...sealed, content: 'é'.repeat(17000) }), PolicyError);
  assert.throws(() => validate(candidate, { ...sealed, content: sealed.content + ' ' }), IntegrityError);
});

test('full manifest rejects extra files, changed production and pre-existing regression files without overwrite', t => {
  const { fixed, candidate } = inspection;
  const submit = (root: string) => inject(root, fixed, candidate, developmentFixture(candidate, false));
  for (const file of ['.env', 'tests/extra.js', regressionPath, sourcePath]) {
    const root = workspace(t);
    writeFileSync(join(root, file), 'preserved');
    assert.throws(() => submit(root), file === sourcePath ? IntegrityError : PolicyError);
    assert.equal(readFileSync(join(root, file), 'utf8'), 'preserved');
  }
});

test('linked test directory (junction on Windows) cannot redirect injection', t => {
  const root = workspace(t);
  const other = workspace(t);
  rmSync(join(root, 'tests'), { recursive: true });
  symlinkSync(join(other, 'tests'), join(root, 'tests'), process.platform === 'win32' ? 'junction' : 'dir');
  assert.throws(() => inject(root, inspection.fixed, inspection.candidate, developmentFixture(inspection.candidate, false)), PolicyError);
  checkTree(other, inspection.fixed);
});

test('mutated snapshots and extra submitted files are rejected before a runner receives any code', async () => {
  const sealed = developmentFixture(inspection.candidate, false);
  const extra = { ...sealed, extraFile: 'other.test.js' };
  assert.throws(() => validate(inspection.candidate, extra), PolicyError);
  const original = { ...inspection.original, [sourcePath]: 'changed' };
  let calls = 0;
  const result = await verify({ ...inspection, original }, sealed, async () => {
    calls++;
    return { outcome: 'PASS' };
  }, () => {}, () => {});
  assert.equal(result.reason, 'POLICY_REJECTION');
  assert.equal(calls, 0);
});

test('runner refuses nonzero exits, forged text, missing cases, wrong assertion, skips and incomplete receipts', () => {
  const request = { mode: 'regression', hash: 'a'.repeat(64), weak: false } as const;
  const receipt = {
    node: 'v22.22.2', before: request.hash, after: request.hash, success: false, problem: null,
    counts: { passed: 0, failed: 1, tests: 1, cancelled: 0, skipped: 0, suites: 0, todo: 0 },
    cases: [{ name: 'subtotal of 1000 qualifies for the discount', file: regressionPath, line: 5, ran: true,
      passed: false, code: 'ERR_ASSERTION', operator: 'strictEqual', actual: false, expected: true, atBoundary: true }],
  };
  function run(changes: object, command = {}) {
    return classify({ exitCode: 1, timedOut: false, stderr: '', stdout: JSON.stringify({ ...receipt, ...changes }), ...command }, request).outcome;
  }
  assert.equal(run({}), 'EXPECTED_ASSERTION_FAILURE');
  for (const stdout of ['', 'not ok: false !== true', 'null', '{}']) assert.equal(run({}, { stdout }), 'INFRASTRUCTURE_ERROR');
  assert.equal(run({}, { truncated: true }), 'INFRASTRUCTURE_ERROR');
  assert.equal(run({}, { timedOut: true }), 'TIMEOUT');
  assert.equal(run({}, { exitCode: 0 }), 'INFRASTRUCTURE_ERROR');
  assert.equal(run({ cases: [] }), 'POLICY_REJECTION');
  assert.equal(run({ after: 'other' }), 'ARTIFACT_INTEGRITY_FAILURE');
  for (const change of [{ ran: false }, { name: 'other' }, { file: sourcePath }, { expected: 1 }, { atBoundary: false }]) {
    assert.notEqual(run({ cases: [{ ...receipt.cases[0], ...change }] }), 'EXPECTED_ASSERTION_FAILURE');
  }
});

// Offline verifier double: never load or execute a target file on the host.
async function experiment(outcomes: Outcome[], weak = false, tamper = false) {
  const submission = developmentFixture(inspection.candidate, weak);
  const steps: Step[] = [];
  const roots = new Set<string>();
  const decision = await verify(inspection, submission, async (root, { hash }) => {
    roots.add(root);
    if (tamper && hash) writeFileSync(join(root, regressionPath), 'changed');
    const outcome = outcomes[steps.length] ?? 'INFRASTRUCTURE_ERROR';
    return { outcome, verifiedHash: hash ?? undefined };
  }, step => steps.push(step), () => {});
  assert.equal(roots.size, steps.length);
  return { ...decision, steps: steps.map(step => step.step) };
}

const pass = 'PASS';
const failure = 'UNEXPECTED_ASSERTION_FAILURE';
const start: Outcome[] = [pass, pass, 'EXPECTED_ASSERTION_FAILURE'];

test('mocked verifier requires seven clean runs in order, with the full suite last', async () => {
  const result = await experiment([...start, pass, pass, pass, pass]);
  assert.equal(result.verdict, 'LOCAL_PROOF_VERIFIED');
  assert.deepEqual(result.steps, ['baseline-original', 'baseline-fixed', 'original', 'fixed-1', 'fixed-2', 'fixed-3', 'suite']);
  assert.equal((await experiment([...start, pass, pass, pass, failure])).reason, 'FIXED_REVISION_FAILURE');
  assert.equal((await experiment([...start, pass, failure, pass])).reason, 'FLAKY_RESULT');
  assert.equal((await experiment([...start, failure, failure, failure])).reason, 'FIXED_REVISION_FAILURE');
});

test('mocked verifier rejects weak tests, baseline failures, unrelated assertions and content tampering', async () => {
  assert.equal((await experiment([pass, pass, pass, pass], true)).reason, 'TEST_PASSED_ON_BUGGY_REVISION');
  assert.equal((await experiment([failure, pass])).reason, 'BASELINE_FAILURE');
  assert.equal((await experiment([pass, pass, failure])).reason, failure);
  assert.equal((await experiment(start, false, true)).reason, 'ARTIFACT_INTEGRITY_FAILURE');
});

test('mocked verifier blocks missing dependencies, timeouts and infrastructure errors', async () => {
  for (const outcome of ['MISSING_DEPENDENCY', 'TIMEOUT', 'INFRASTRUCTURE_ERROR'] as const) {
    const result = await experiment([pass, pass, outcome]);
    assert.equal(result.verdict, 'BLOCKED');
    assert.equal(result.reason, outcome);
  }
  assert.equal((await experiment([pass, pass, 'SYNTAX_ERROR'])).verdict, 'REJECTED');
});
