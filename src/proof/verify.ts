import { rmSync } from 'node:fs';
import { rehearsalDir } from '../security/probes.js';
import { checkTree, inject, materialize, validate, type Submission } from './artifact.js';
import { IntegrityError, PolicyError, validateInspection, type Inspection } from './inspect.js';
import type { Failure, Mode, Observation, Outcome, Runner } from './runner.js';
import { testIdentity } from './syntax.js';

export type Verdict = 'LOCAL_PROOF_VERIFIED' | 'REJECTED' | 'BLOCKED';
export interface Step extends Observation {
  step: string;
  revision: string;
  durationMs: number;
}
export interface Decision { verdict: Verdict; reason: Outcome }

export function errorCode(error: unknown): Failure {
  if (error instanceof IntegrityError) return 'ARTIFACT_INTEGRITY_FAILURE';
  return error instanceof PolicyError ? 'POLICY_REJECTION' : 'INFRASTRUCTURE_ERROR';
}

function terminal(reason: Outcome): Decision {
  const blocked = ['INFRASTRUCTURE_ERROR', 'TIMEOUT', 'MISSING_DEPENDENCY'].includes(reason);
  return { verdict: blocked ? 'BLOCKED' : 'REJECTED', reason };
}

function testFailure(outcome: Outcome) {
  return outcome === 'EXPECTED_ASSERTION_FAILURE' || outcome === 'UNEXPECTED_ASSERTION_FAILURE';
}

export async function verify(inspection: Inspection, submission: Submission, run: Runner,
  record: (step: Step) => void, checkSeal: () => void): Promise<Decision> {
  const { candidate, original, fixed } = inspection;
  const { artifact, content } = submission;
  const weak = artifact.generationSource === 'tirion-development-session-fixture' && artifact.generationReceipt === 'weak-control';

  async function execute(mode: Mode, buggy: boolean): Promise<Observation> {
    const root = rehearsalDir('sandbox');
    const files = buggy ? original : fixed;
    const test = mode === 'baseline' ? undefined : content;
    const hash = mode === 'baseline' ? null : artifact.testContentHash;
    try {
      validateInspection(inspection);
      validate(candidate, submission);
      checkSeal();
      materialize(root, files);
      if (test !== undefined) inject(root, files, candidate, submission);
      const identity = testIdentity(content, weak ? 1200 : 1000);
      const result = await run(root, { mode, hash, weak, identity });
      checkTree(root, files, test);
      validate(candidate, submission);
      checkSeal();
      if (hash && (result.outcome === 'PASS' || testFailure(result.outcome)) && result.verifiedHash !== hash) {
        throw new IntegrityError('Unconfirmed test bytes');
      }
      return result;
    } finally {
      rmSync(root, { recursive: true });
    }
  }

  async function step(name: string, mode: Mode, buggy = false) {
    const start = performance.now();
    const result = await execute(mode, buggy).catch(error => ({ outcome: errorCode(error) }));
    record({ ...result, step: name, revision: buggy ? candidate.buggySha : candidate.fixedSha,
      durationMs: Math.round(performance.now() - start) });
    return result.outcome;
  }

  const before = await step('baseline-original', 'baseline', true);
  if (before !== 'PASS' && !testFailure(before)) return terminal(before);
  const after = await step('baseline-fixed', 'baseline');
  if (after !== 'PASS' && !testFailure(after)) return terminal(after);
  if (before !== 'PASS' || after !== 'PASS') return terminal('BASELINE_FAILURE');

  const buggy = await step('original', 'regression', true);
  if (buggy === 'PASS') {
    // The negative demonstration measures both revisions, never turns this into a positive proof.
    const control = await step('fixed-control', 'regression');
    if (control === 'PASS') return terminal('TEST_PASSED_ON_BUGGY_REVISION');
    return terminal(testFailure(control) ? 'FIXED_REVISION_FAILURE' : control);
  }
  if (buggy !== 'EXPECTED_ASSERTION_FAILURE') return terminal(buggy);
  if (weak) return terminal('POLICY_REJECTION');

  const results: Outcome[] = [];
  for (let attempt = 1; attempt <= 3; attempt++) {
    const outcome = await step(`fixed-${attempt}`, 'regression');
    if (outcome !== 'PASS' && !testFailure(outcome)) return terminal(outcome);
    results.push(outcome);
  }
  if (new Set(results).size !== 1) return terminal('FLAKY_RESULT');
  if (results[0] !== 'PASS') return terminal('FIXED_REVISION_FAILURE');
  const suite = await step('suite', 'suite');
  if (suite !== 'PASS') return terminal(testFailure(suite) ? 'FIXED_REVISION_FAILURE' : suite);
  return { verdict: 'LOCAL_PROOF_VERIFIED', reason: 'PASS' };
}
