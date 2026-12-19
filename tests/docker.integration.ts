// Explicit Docker-only integration checks; not included in npm test.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import test from 'node:test';
import { fixtureContent, materialize } from '../src/proof/artifact.js';
import { sha256 } from '../src/proof/inspect.js';
import { labFiles, regressionPath } from '../src/proof/lab.js';
import { dockerRunner } from '../src/proof/runner.js';
import { testIdentity } from '../src/proof/syntax.js';
import { dockerReadiness } from '../src/security/sandbox.js';

const { imageId } = dockerReadiness();
const boundary = fixtureContent(false);
const reformatted = '\n\n' + boundary.replace('subtotal of 1000 qualifies for the discount', 'includes the exact minimum')
  .replace('  assert.', '\n    assert.');
// Exercise reporter rejection below the development fixture allowlist.
for (const [name, content, outcome] of [
  ['real boundary', boundary, 'EXPECTED_ASSERTION_FAILURE'],
  ['different name and assertion line', reformatted, 'EXPECTED_ASSERTION_FAILURE'],
  ['syntax error', 'import {', 'SYNTAX_ERROR'],
  ['missing module', "import './not-installed.js';", 'MISSING_DEPENDENCY'],
  ['other assertion', boundary.replace('qualifiesForDiscount(1000)', '42'), 'UNEXPECTED_ASSERTION_FAILURE'],
  ['skip', boundary.replace('test(', 'test.skip('), 'POLICY_REJECTION'],
  ['console spoof', `console.log('ERR_ASSERTION false !== true');`, 'POLICY_REJECTION'],
] as const) {
  test(`Docker / node:test: ${name}`, { timeout: 90_000 }, async () => {
    assert.ok(imageId, 'Local pinned image and Linux Docker engine required');
    const root = mkdtempSync(join(tmpdir(), 'shift-docker-'));
    try {
      materialize(root, labFiles(false));
      writeFileSync(join(root, regressionPath), content, { flag: 'wx' });
      const identity = testIdentity(content === reformatted ? reformatted : boundary);
      const result = await dockerRunner(imageId)(root, { mode: 'regression', hash: sha256(content), weak: false, identity });
      if (content === reformatted) assert.equal(result.assertion?.line, 9);
      assert.equal(result.outcome, outcome, JSON.stringify(result));
    } finally {
      rmSync(root, { recursive: true });
    }
  });
}
