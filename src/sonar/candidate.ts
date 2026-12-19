import { join, relative } from 'node:path';
import { writeFileSync } from 'node:fs';
import { candidate, fullSha, sha256 } from '../proof/inspect.js';
import { createLab, git, regressionPath } from '../proof/lab.js';
import { recording } from '../omega/checkpoint.js';
import { runRoot } from '../security/probes.js';
import { GateError } from './cloud.js';

export function stageLab() {
  const inspection = candidate();
  const { content, artifact } = recording(inspection);
  const { root, fixedSha } = createLab(runRoot('sonar'));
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
