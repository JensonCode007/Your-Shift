import { join, relative, resolve } from 'node:path';
import { writeFileSync } from 'node:fs';
import { candidate, fullSha, sha256 } from '../proof/inspect.js';
import { createLab, git, regressionPath } from '../proof/lab.js';
import { recording } from '../omega/checkpoint.js';
import { runRoot } from '../security/probes.js';
import { GateError } from './cloud.js';

export function verifyScanDirectory(directory: string, revision: string) {
  if (!/^runs\/sonar\/regression-lab-[a-zA-Z0-9]{6}$/.test(directory)) throw new GateError('INVALID_DIRECTORY');
  // The Git helper sets both cwd and GIT_DIR, so the latter must be absolute.
  const root = resolve(directory);
  if (git(root,['branch','--show-current']).trim() !== 'master' ||
      git(root,['rev-parse','HEAD']).trim() !== revision || git(root,['diff','HEAD','--name-only']) ||
      git(root,['ls-files','--others','--','src','tests'])) throw new GateError('SOURCE_CHANGED');
}

export function stageLab() {
  const inspection = candidate();
  const { content, artifact } = recording(inspection);
  const { root, fixedSha } = createLab(runRoot('sonar'));
  // The manually created Sonar lab has a different primary branch from Your Shift.
  git(root,['branch','-m','master']);
  if (artifact.fixedSha !== fixedSha) throw new GateError('WRONG_BASE');
  writeFileSync(join(root, regressionPath), content, { flag:'wx' });
  git(root,['add','--',regressionPath]);
  const date = '2025-01-03T00:00:00Z';
  git(root,['-c','user.name=Regression Lab','-c','user.email=lab@example.invalid','commit','--no-gpg-sign',
    '-m','Add recorded Tirion threshold regression'],{ GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date });
  const revision = git(root,['rev-parse','HEAD']).trim();
  const tree = git(root,['rev-parse','HEAD^{tree}']).trim();
  if (!fullSha(revision) || !fullSha(tree) || git(root,['rev-parse','HEAD^']).trim() !== fixedSha ||
      git(root,['diff','--name-status',fixedSha,revision]).trim() !== 'A\t' + regressionPath ||
      sha256(git(root,['show','HEAD:' + regressionPath])) !== artifact.testContentHash ||
      git(root,['status','--porcelain'])) throw new GateError('CANDIDATE_MISMATCH');
  return { directory: relative(process.cwd(),root).replaceAll('\\','/'), revision, tree, fixedSha,
    patchHash: artifact.patchHash, testHash: artifact.testContentHash, candidateId: artifact.candidateId };
}
