import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { RegressionCandidate } from '../agents/contracts.js';
import { createLab, existingPath, git, labFiles, sourcePath, type Snapshot } from './lab.js';

export class PolicyError extends Error {}
export class IntegrityError extends Error {}
export const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');
export const fullSha = (sha: string) => typeof sha === 'string' && /^[0-9a-f]{40}$/.test(sha);

type ReadGit = (...args: string[]) => string;
const repositoryId = 'regression-lab';
const candidateId = (buggy: string, fixed: string) => sha256(`${repositoryId}:${buggy}:${fixed}`);

export function validateInspection({ candidate, original, fixed }: Inspection) {
  if (candidate.repositoryId !== repositoryId || candidate.schemaVersion !== 1 ||
      candidate.candidateId !== candidateId(candidate.buggySha, candidate.fixedSha) ||
      !isDeepStrictEqual(original, labFiles(false)) || !isDeepStrictEqual(fixed, labFiles(true))) {
    throw new PolicyError('Unapproved repository or snapshot');
  }
}

function commitParents(read: ReadGit, sha: string) {
  if (!fullSha(sha) || read('cat-file', '-t', sha).trim() !== 'commit') throw new PolicyError('Expected a full commit ID');
  const raw = read('cat-file', 'commit', sha);
  const digest = createHash('sha1').update(`commit ${Buffer.byteLength(raw)}\0${raw}`).digest('hex');
  if (digest !== sha) throw new IntegrityError('Commit mismatch');
  // Ignore the subject and body, including fake headers, options and terminal escape sequences.
  return raw.split('\n\n', 1)[0].split('\n').filter(line => line.startsWith('parent ')).map(line => line.slice(7));
}

function snapshot(read: ReadGit, sha: string, expected: Snapshot): Snapshot {
  const entries = read('ls-tree', '-rz', '--full-tree', sha).split('\0');
  if (entries.pop() !== '' || entries.length !== Object.keys(expected).length) throw new PolicyError('Unexpected tree');
  const files: Record<string, string> = {};
  for (const entry of entries) {
    const match = /^100644 blob ([a-f0-9]{40})\t([^\n]+)$/.exec(entry);
    if (!match || !Object.hasOwn(expected, match[2]) || Object.hasOwn(files, match[2])) throw new PolicyError('Unsupported path or mode');
    const [, oid, path] = match;
    const text = read('cat-file', 'blob', oid);
    if (text !== expected[path]) throw new PolicyError('Outside the reviewed Regression Lab profile');
    files[path] = text;
  }
  return Object.freeze(files);
}

export function inspectFix(root: string, fixedSha: string, jobId: string) {
  if (!fullSha(fixedSha)) throw new PolicyError('Select a full SHA-1 commit');
  const metadata = join(root, '.git');
  const objects = join(metadata, 'objects');
  if (![root, metadata, objects].every(path => lstatSync(path).isDirectory()) ||
      existsSync(join(metadata, 'shallow')) || existsSync(join(objects, 'info', 'alternates'))) {
    throw new PolicyError('Unsupported repository layout');
  }
  // Only expose the object store to a fresh private Git directory. Never load the target's
  // config, index, refs, grafts, hooks, filters, worktree files or diff commands.
  const scratch = mkdtempSync(join(tmpdir(), 'shift-inspect-'));
  try {
    git(scratch, ['init', '--template=', '--object-format=sha1', '--initial-branch=main']);
    const read: ReadGit = (...args) => git(scratch, args, { GIT_OBJECT_DIRECTORY: objects, GIT_OPTIONAL_LOCKS: '0' });
    const parents = commitParents(read, fixedSha);
    if (parents.length !== 1 || !fullSha(parents[0])) throw new PolicyError('Expected one parent');
    const [buggySha] = parents;
    if (commitParents(read, buggySha).length !== 0) throw new PolicyError('Expected the two-commit lab history');
    const original = snapshot(read, buggySha, labFiles(false));
    const fixed = snapshot(read, fixedSha, labFiles(true));
    const sourceDiff = read('diff', '--no-ext-diff', '--no-textconv', '--no-renames', '--no-color',
      '--full-index', buggySha, fixedSha, '--', sourcePath);
    if (!sourceDiff.includes('-  return subtotal > 1000;\n+  return subtotal >= 1000;')) throw new PolicyError('Unexpected diff');
    const candidate: RegressionCandidate = Object.freeze({
      schemaVersion: 1, jobId, repositoryId, candidateId: candidateId(buggySha, fixedSha),
      buggySha, fixedSha, sourceDiff, existingTests: [existingPath], expectedAssertion: 'qualifiesForDiscount(1000) === true (original: false)',
      evidenceRefs: ['candidate.json#sourceDiff', 'candidate.json#existingTests'],
    });
    return { candidate, original, fixed };
  } finally {
    rmSync(scratch, { recursive: true });
  }
}

export type Inspection = ReturnType<typeof inspectFix>;

export function candidate() {
  const lab = createLab();
  try {
    const jobId = sha256(`2b2:regression-lab:${lab.buggySha}:${lab.fixedSha}:discount`);
    return inspectFix(lab.root, lab.fixedSha, jobId);
  } finally { rmSync(lab.root, { recursive: true }); }
}
