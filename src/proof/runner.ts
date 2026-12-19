import { readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkFile, fixtureContent } from './artifact.js';
import { testIdentity, type TestIdentity } from './syntax.js';
import { nodeSandbox } from '../security/sandbox.js';
import { baselineNames, existingPath, regressionPath } from './lab.js';

export type Mode = 'baseline' | 'regression' | 'suite';
export type Failure = 'EXPECTED_ASSERTION_FAILURE' | 'UNEXPECTED_ASSERTION_FAILURE' | 'BASELINE_FAILURE' |
  'TEST_PASSED_ON_BUGGY_REVISION' | 'FIXED_REVISION_FAILURE' | 'FLAKY_RESULT' | 'SYNTAX_ERROR' |
  'MISSING_DEPENDENCY' | 'TIMEOUT' | 'INFRASTRUCTURE_ERROR' | 'ARTIFACT_INTEGRITY_FAILURE' | 'POLICY_REJECTION';
export type Outcome = 'PASS' | Failure;
export interface Observation {
  outcome: Outcome;
  exitCode?: number;
  tests?: string[];
  assertion?: { code: 'ERR_ASSERTION'; operator: 'strictEqual'; actual: false; expected: true; line: number };
  verifiedHash?: string;
}

export interface Request {
  mode: Mode;
  hash: string | null;
  weak: boolean;
  identity?: TestIdentity;
}
export type Runner = (root: string, request: Request) => Promise<Observation>;
type CommandResult = { exitCode: number; stdout: string; stderr: string; timedOut: boolean; cancelled?: boolean; truncated?: boolean };

// Older isolated reporter tests supply only the control selector. Real verification
// passes the independently parsed identity of the sealed submission.
function identity(request: Request) {
  return request.identity ?? testIdentity(fixtureContent(request.weak), request.weak ? 1200 : 1000);
}

function expectedCases({ mode }: Request, target: TestIdentity) {
  const tests = baselineNames.map((name, i) => ({ name: String(name), file: existingPath, line: 5 + i }));
  const regression = { name: target.name, file: regressionPath, line: target.testLine };
  if (mode === 'regression') return [regression];
  return mode === 'suite' ? [...tests, regression] : tests;
}

// Match the exact set, locations, result counts and exit status. Never retain arbitrary
// event fields, names, thrown messages, stacks or console output in host evidence.
export function classify(result: CommandResult, request: Request): Observation {
  const { exitCode, stdout, stderr } = result;
  const fail = (outcome: Failure): Observation => ({ outcome, exitCode });
  if (result.timedOut) return fail('TIMEOUT');
  if (result.cancelled || result.truncated || stderr || ![0, 1].includes(exitCode)) return fail('INFRASTRUCTURE_ERROR');
  let receipt;
  try { receipt = JSON.parse(stdout); } catch { return fail('INFRASTRUCTURE_ERROR'); }
  if (receipt?.node !== 'v22.22.2' || !Array.isArray(receipt.cases) || !receipt.counts) return fail('INFRASTRUCTURE_ERROR');
  if (receipt.before !== request.hash || receipt.after !== request.hash) return fail('ARTIFACT_INTEGRITY_FAILURE');
  const { cases, counts, problem, success } = receipt;
  if (exitCode === 1 && (problem === 'SYNTAX_ERROR' || problem === 'MISSING_DEPENDENCY')) return fail(problem);
  const target = identity(request);
  const expected = expectedCases(request, target);
  const complete = expected.every(({ name, file, line }, i) => cases[i]?.name === name && cases[i].file === file &&
    cases[i].line === line && cases[i].ran === true && typeof cases[i].passed === 'boolean');
  if (problem !== null || !complete || cases.length !== expected.length || counts.tests !== expected.length ||
      counts.cancelled !== 0 || counts.skipped !== 0 || counts.todo !== 0 || counts.suites !== 0) return fail('POLICY_REJECTION');
  const evidence = { exitCode, tests: expected.map(test => test.name), verifiedHash: request.hash ?? undefined };
  if (success === true && exitCode === 0 && counts.passed === expected.length && counts.failed === 0 &&
      cases.every((item: { passed: boolean }) => item.passed)) return { ...evidence, outcome: 'PASS' };
  if (success !== false || exitCode !== 1 || !counts.failed) return fail('INFRASTRUCTURE_ERROR');
  const [item] = cases;
  if (request.mode === 'regression' && !request.weak && !item.passed && counts.passed === 0 && counts.failed === 1 &&
      item.code === 'ERR_ASSERTION' && item.operator === 'strictEqual' && item.actual === false &&
      item.expected === true && item.atBoundary === true && (!request.identity || item.assertionLine === target.assertionLine)) {
    return { ...evidence, outcome: 'EXPECTED_ASSERTION_FAILURE',
      assertion: { code: 'ERR_ASSERTION', operator: 'strictEqual', actual: false, expected: true, line: target.assertionLine } };
  }
  return { ...evidence, outcome: 'UNEXPECTED_ASSERTION_FAILURE' };
}

export function dockerRunner(imageId: string, signal?: AbortSignal): Runner {
  const harness = readFileSync(new URL('./harness.cjs', import.meta.url), 'utf8');
  return async (root, request) => {
    const path = join(root, 'harness.cjs');
    writeFileSync(path, harness, { flag: 'wx', mode: 0o644 });
    checkFile(path, harness);
    const sandbox = await nodeSandbox(root, imageId, 64 * 1024);
    const result = await sandbox.run({ command: 'node', args: ['harness.cjs', request.mode, String(identity(request).assertionLine)], signal });
    checkFile(path, harness);
    unlinkSync(path);
    return classify(result, request);
  };
}
