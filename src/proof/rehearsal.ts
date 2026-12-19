import { appendFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join, relative } from 'node:path';
import type { RegressionCandidate, TestArtifact } from '../agents/contracts.js';
import { rehearsalDir } from '../security/probes.js';
import { dockerReadiness, nodeImage } from '../security/sandbox.js';
import { checkFile, developmentFixture, validate } from './artifact.js';
import { inspectFix, IntegrityError } from './inspect.js';
import { createLab, regressionPath } from './lab.js';
import { dockerRunner, type Outcome } from './runner.js';
import { errorCode, verify, type Decision, type Step } from './verify.js';

const explanations: Record<Outcome, string> = {
  PASS: 'All required tests ran and passed.',
  EXPECTED_ASSERTION_FAILURE: 'Subtotal 1000: strictEqual failed at line 6 (actual false, expected true).',
  UNEXPECTED_ASSERTION_FAILURE: 'Failure did not match the predicted boundary assertion.',
  BASELINE_FAILURE: 'An existing suite failed before injection.',
  TEST_PASSED_ON_BUGGY_REVISION: 'The test passed on both revisions. It cannot detect the original defect.',
  FIXED_REVISION_FAILURE: 'The fixed revision did not pass all required tests.',
  FLAKY_RESULT: 'Independent fixed runs disagreed.',
  SYNTAX_ERROR: 'Test code could not be parsed.',
  MISSING_DEPENDENCY: 'A required module could not be loaded.',
  TIMEOUT: 'The sandbox exceeded its deadline.',
  INFRASTRUCTURE_ERROR: 'Unable to establish complete trusted execution evidence.',
  ARTIFACT_INTEGRITY_FAILURE: 'Sealed evidence or workspace bytes changed.',
  POLICY_REJECTION: 'The history, artifact, workspace or execution violated the lab profile.',
};

const json = (value: unknown) => JSON.stringify(value, null, 2) + '\n';
export async function rehearse(weak: boolean, progress: (line: string) => void) {
  const dir = rehearsalDir('proof');
  const jobId = basename(dir);
  const evidence = relative(process.cwd(), dir);
  const start = performance.now();
  const steps: Step[] = [];
  const log: string[] = [];
  let candidate: RegressionCandidate | undefined;
  let artifact: TestArtifact | undefined;
  let decision: Decision = { verdict: 'BLOCKED', reason: 'INFRASTRUCTURE_ERROR' };
  let environment;
  let sequence = 0;
  const save = (file: string, text: string) => writeFileSync(join(dir, file), text, { flag: 'wx', mode: 0o600, flush: true });
  save('events.jsonl', '');
  function event(component: string, step: string, status: string, explanation: string, revision?: string, durationMs?: number) {
    const row = { timestamp: new Date().toISOString(), sequence: ++sequence, jobId, component, step, status,
      durationMs, revision, artifactHash: artifact?.testContentHash, explanation };
    appendFileSync(join(dir, 'events.jsonl'), JSON.stringify(row) + '\n', { flush: true });
    const line = `${step.padEnd(19)} ${status}  ${explanation}`;
    progress(line);
    log.push(line);
  }
  function record(step: Step) {
    steps.push(step);
    save(`${step.step}.json`, json(step));
    const detail = step.outcome === 'PASS' ? `${step.tests?.length} passed: ${step.tests?.join('; ')}.` : explanations[step.outcome];
    event('verifier', step.step, step.outcome, detail, step.revision, step.durationMs);
  }
  try {
    const lab = createLab();
    const inspection = (() => {
      try { return inspectFix(lab.root, lab.fixedSha, jobId); }
      finally { rmSync(lab.root, { recursive: true }); }
    })();
    candidate = inspection.candidate;
    save('candidate.json', json(candidate));
    event('git', 'Regression Lab', 'INSPECTED', `original ${candidate.buggySha}  fixed ${candidate.fixedSha}`,
      candidate.fixedSha, Math.round(performance.now() - start));
    const submission = developmentFixture(candidate, weak);
    validate(candidate, submission);
    artifact = submission.artifact;
    // Retain the exact bytes as inert evidence, outside host test discovery.
    const seal = [['candidate.json', json(candidate)], ['artifact.json', json(artifact)], ['regression.test.js.txt', submission.content]];
    for (const [file, text] of seal.slice(1)) save(file, text);
    const checkSeal = () => {
      try { for (const [file, text] of seal) checkFile(join(dir, file), text); }
      catch { throw new IntegrityError('Sealed evidence mismatch'); }
    };
    event('fixture', 'development fixture', 'SEALED', `${regressionPath} (${weak ? 'weak control: 1200' : 'boundary: 1000'}) SHA-256 ${artifact.testContentHash}`, candidate.fixedSha);
    const preflight = performance.now();
    const { imageId, linux } = dockerReadiness();
    environment = { image: nodeImage, imageId, linux, runner: 'node:test', sandbox: 'Omega DockerSandbox',
      network: 'none', inheritEnv: false, memory: '512m', cpus: 1, timeoutMs: 30000, maxOutputBytes: 65536 };
    event('docker', 'sandbox preflight', imageId ? 'READY' : 'BLOCKED', imageId ? `Local ${nodeImage}, network disabled.` :
      'Linux engine or cached pinned image unavailable. No host fallback.', candidate.fixedSha, Math.round(performance.now() - preflight));
    if (imageId) {
      decision = await verify(inspection, submission, dockerRunner(imageId), record, checkSeal);
      checkSeal();
    }
  } catch (error) {
    const reason = errorCode(error);
    decision = { verdict: reason === 'INFRASTRUCTURE_ERROR' ? 'BLOCKED' : 'REJECTED', reason };
  }
  const durationMs = Math.round(performance.now() - start);
  const explanation = decision.verdict === 'LOCAL_PROOF_VERIFIED' ? 'Local regression proof only. Not merge approval.' : explanations[decision.reason];
  event('verifier', 'verdict', decision.verdict, `${decision.reason}: ${explanation}`, steps.at(-1)?.revision ?? candidate?.fixedSha, durationMs);
  const report = { kind: 'rehearsal', jobId, evidence, candidate, artifact, environment, steps, durationMs,
    ...decision, explanation, sonarQube: 'PENDING', humanApproval: 'REQUIRED' };
  const gates = `SonarQube: ${report.sonarQube}   Human approval: ${report.humanApproval}`;
  save('report.json', json(report));
  save('report.md', `# Regression Lab — rehearsal ${jobId}\n\nTirion development fixture, not autonomous generation.\n\n` +
    log.map(line => `- ${line}`).join('\n') + `\n\n${gates}\n`);
  progress(`${gates}\nEvidence: ${evidence}`);
  return report;
}
