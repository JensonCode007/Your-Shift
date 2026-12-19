import { lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { RegressionCandidate, TestArtifact } from '../agents/contracts.js';
import { authentic, type Generation } from '../tirion/runner.js';
import { testIdentity } from './syntax.js';
import { fullSha, IntegrityError, PolicyError, sha256 } from './inspect.js';
import { boundaryName, existingPath, regressionPath, sourcePath, weakName, type Snapshot } from './lab.js';

export interface Submission {
  readonly artifact: TestArtifact;
  readonly content: string;
  readonly generation?: Generation;
}

// Authored in this Tirion development session. Neither example is unattended Engineer output.
export function fixtureContent(weak: boolean) {
  return `import test from 'node:test';
import assert from 'node:assert/strict';
import { qualifiesForDiscount } from '../src/discount.js';

test('${weak ? weakName : boundaryName}', () => {
  assert.strictEqual(qualifiesForDiscount(${weak ? 1200 : 1000}), true);
});
`;
}

export function developmentFixture(candidate: RegressionCandidate, weak: boolean, createdAt = new Date().toISOString()): Submission {
  const content = fixtureContent(weak);
  const { jobId, candidateId, repositoryId, buggySha, fixedSha } = candidate;
  const artifact: TestArtifact = Object.freeze({
    schemaVersion: 1, jobId, candidateId, repositoryId, buggySha, fixedSha,
    testFile: regressionPath, testContentHash: sha256(content), patchHash: sha256(`add\0${regressionPath}\0${content}`),
    generationSource: 'tirion-development-session-fixture', generationReceipt: weak ? 'weak-control' : 'boundary',
    createdAt, evidenceRefs: ['candidate.json', 'regression.test.js.txt'],
  });
  return Object.freeze({ artifact, content });
}

export function fromGeneration(candidate: RegressionCandidate, generation: Generation, createdAt = new Date().toISOString()): Submission {
  if (!authentic(generation)) throw new PolicyError('Unissued generation receipt');
  return assemble(candidate, generation, createdAt);
}

// A recorded handoff may be verified again, but never becomes a live issued receipt.
const recorded = new WeakSet<Submission>();
export const recordingHash = '2009deb62312bda61ac96f4124d79975ba57c1f28bb222a7404e49f4f80e77fb';
export function recordedSubmission(candidate: RegressionCandidate, raw: string) {
  const data = JSON.parse(raw);
  if (sha256(JSON.stringify(data)) !== recordingHash) throw new IntegrityError('Unknown recording');
  const { artifact, content, receipt } = data;
  Object.freeze(receipt.slot);
  const submission = assemble(candidate, Object.freeze({ content, receipt: Object.freeze(receipt) }), artifact.createdAt);
  if (!isDeepStrictEqual(artifact, submission.artifact)) throw new IntegrityError('Recording mismatch');
  recorded.add(submission);
  return submission;
}

function assemble(candidate: RegressionCandidate, generation: Generation, createdAt: string): Submission {
  const { receipt, content } = generation;
  const { jobId, candidateId, repositoryId, buggySha, fixedSha } = candidate;
  if (receipt.jobId !== jobId || receipt.candidateId !== candidateId || receipt.repositoryId !== repositoryId ||
      receipt.buggySha !== buggySha || receipt.fixedSha !== fixedSha || receipt.testContentHash !== sha256(content)) {
    throw new IntegrityError('Receipt does not match candidate or bytes');
  }
  testIdentity(content);
  const artifact: TestArtifact = Object.freeze({
    schemaVersion: 1, jobId, candidateId, repositoryId, buggySha, fixedSha, testFile: regressionPath,
    testContentHash: receipt.testContentHash, patchHash: sha256(`add\0${regressionPath}\0${content}`),
    generationSource: 'isolated-tirion', generationReceipt: receipt.invocationId, createdAt,
    evidenceRefs: ['candidate.json', 'generation.json', 'regression.test.js.txt'],
  });
  return Object.freeze({ artifact, content, generation });
}

export function validate(candidate: RegressionCandidate, submission: Submission) {
  const { artifact, content } = submission;
  if (!fullSha(candidate.buggySha) || !fullSha(candidate.fixedSha) || candidate.fixedSha === candidate.buggySha ||
      !candidate.jobId || !candidate.repositoryId || !candidate.candidateId || typeof content !== 'string' ||
      !content.length || Buffer.byteLength(content) > 32 * 1024 || artifact.testFile !== regressionPath ||
      !Number.isFinite(Date.parse(artifact.createdAt)) || new Date(artifact.createdAt).toISOString() !== artifact.createdAt) {
    throw new PolicyError('Invalid artifact identity, path, date or size');
  }
  if (artifact.testContentHash !== sha256(content) || artifact.patchHash !== sha256(`add\0${regressionPath}\0${content}`)) {
    throw new IntegrityError('Changed artifact');
  }
  const approved = artifact.generationSource === 'isolated-tirion' && submission.generation ?
    (recorded.has(submission) ? assemble : fromGeneration)(candidate, submission.generation, artifact.createdAt) :
    developmentFixture(candidate, artifact.generationReceipt === 'weak-control', artifact.createdAt);
  if (!isDeepStrictEqual(submission, approved)) {
    throw new PolicyError('Unapproved fixture or mismatched handoff');
  }
}

function directory(path: string) {
  if (!lstatSync(path).isDirectory() || realpathSync.native(path) !== resolve(path)) throw new PolicyError('Unsafe directory');
}

function sameEntries(path: string, names: string[]) {
  directory(path);
  if (!isDeepStrictEqual(readdirSync(path).sort(), names.sort())) throw new PolicyError('Unexpected workspace entries');
}

export function checkFile(path: string, text: string) {
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.nlink !== 1 || (process.platform !== 'win32' && (stat.mode & 0o111))) {
    throw new PolicyError('Unsafe file');
  }
  if (stat.size !== Buffer.byteLength(text) || !readFileSync(path).equals(Buffer.from(text))) {
    throw new IntegrityError('Snapshot content changed');
  }
}

// Compare the entire bounded tree, including ignored files. No user-supplied paths are joined.
export function checkTree(root: string, files: Snapshot, test?: string) {
  sameEntries(root, ['package.json', 'src', 'tests']);
  sameEntries(join(root, 'src'), ['discount.js']);
  sameEntries(join(root, 'tests'), test === undefined ? ['discount.test.js'] : ['discount.test.js', 'regression.test.js']);
  for (const path of ['package.json', sourcePath, existingPath]) checkFile(join(root, path), files[path]);
  if (test !== undefined) checkFile(join(root, regressionPath), test);
}

export function materialize(root: string, files: Snapshot) {
  sameEntries(root, []);
  mkdirSync(join(root, 'src'));
  mkdirSync(join(root, 'tests'));
  for (const path of ['package.json', sourcePath, existingPath]) {
    writeFileSync(join(root, path), files[path], { flag: 'wx', mode: 0o644 });
  }
  checkTree(root, files);
}

export function inject(root: string, files: Snapshot, candidate: RegressionCandidate, submission: Submission) {
  validate(candidate, submission);
  checkTree(root, files);
  writeFileSync(join(root, regressionPath), submission.content, { flag: 'wx', mode: 0o644 });
  checkTree(root, files, submission.content);
}
