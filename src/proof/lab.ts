import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const sourcePath = 'src/discount.js';
export const existingPath = 'tests/discount.test.js';
export const regressionPath = 'tests/regression.test.js';
export const baselineNames = ['below threshold does not qualify', 'above threshold qualifies'] as const;
export const boundaryName = 'subtotal of 1000 qualifies for the discount';
export const weakName = 'subtotal of 1200 qualifies for the discount';

export type Snapshot = Readonly<Record<string, string>>;

// Reviewed fixture bytes are also the supported repository profile. No target scripts or installs.
export function labFiles(fixed: boolean): Snapshot {
  return {
    'package.json': '{"name":"regression-lab","private":true,"type":"module","scripts":{"test":"node --test"}}\n',
    [sourcePath]: `export function qualifiesForDiscount(subtotal) {
  return subtotal ${fixed ? '>=' : '>'} 1000;
}
`,
    [existingPath]: `import test from 'node:test';
import assert from 'node:assert/strict';
import { qualifiesForDiscount } from '../src/discount.js';

test('${baselineNames[0]}', () => assert.equal(qualifiesForDiscount(999), false));
test('${baselineNames[1]}', () => assert.equal(qualifiesForDiscount(1001), true));
`,
  };
}

export class GitError extends Error {}

// Private environment, explicit Git directory, no shell, ambient overrides, plugins or credentials.
export function git(root: string, args: string[], env: NodeJS.ProcessEnv = {}) {
  try {
    return execFileSync('git', ['--no-pager', '--no-replace-objects', '-c', 'core.autocrlf=false',
      '-c', 'core.hooksPath=disabled-hooks', ...args], {
      cwd: root, shell: false, windowsHide: true, encoding: 'utf8', timeout: 10_000,
      maxBuffer: 128 * 1024, killSignal: 'SIGKILL', stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP, TMP: process.env.TMP,
        GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: join(root, 'no-global-config'), GIT_ATTR_NOSYSTEM: '1',
        GIT_TERMINAL_PROMPT: '0', GIT_ALLOW_PROTOCOL: '', GIT_DIR: join(root, '.git'), GIT_WORK_TREE: root, ...env,
      },
    });
  } catch (error) {
    const status = error instanceof Error && 'status' in error ? error.status : undefined;
    const detail = error instanceof Error && 'stderr' in error ? String(error.stderr) : '';
    const reason = /access is denied|permission denied/i.test(detail) ? 'access denied' :
      /not a git repository/i.test(detail) ? 'repository unavailable' : `status ${Number(status)}`;
    throw new GitError(`Git ${args.find(arg => /^[a-z-]+$/.test(arg)) ?? 'operation'} failed (${reason})`);
  }
}

export function createLab(parent = tmpdir()) {
  const root = mkdtempSync(join(parent, 'regression-lab-'));
  try {
    git(root, ['init', '--template=', '--initial-branch=main', '--object-format=sha1']);
    mkdirSync(join(root, 'src'));
    mkdirSync(join(root, 'tests'));
    for (const [path, text] of Object.entries(labFiles(false))) {
      writeFileSync(join(root, path), text, { flag: 'wx' });
    }
    function commit(message: string, date: string) {
      git(root, ['add', '--', 'package.json', sourcePath, existingPath]);
      git(root, ['-c', 'user.name=Regression Lab', '-c', 'user.email=lab@example.invalid',
        'commit', '--no-gpg-sign', '-m', message], { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date });
      return git(root, ['rev-parse', '--verify', 'HEAD']).trim();
    }
    // Fixed fixture dates make the history reproducible. These are not run timestamps.
    const buggySha = commit('Add discount eligibility and existing tests', '2025-01-01T00:00:00Z');
    writeFileSync(join(root, sourcePath), labFiles(true)[sourcePath]);
    const fixedSha = commit('Fix discount eligibility at the inclusive threshold', '2025-01-02T00:00:00Z');
    return { root, buggySha, fixedSha };
  } catch (error) {
    rmSync(root, { recursive: true });
    throw error;
  }
}
